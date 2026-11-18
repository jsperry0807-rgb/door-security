import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { getDb } from "./db";
import { logAudit } from "./audit";
import {
  auditEvents,
  permissions,
  sessions,
  userPermissions,
  users,
} from "../db/schema";
import type { PermissionKey } from "../db/schema";

/** Canonical order for display and diffs. */
export const ALL_PERMISSIONS: PermissionKey[] = [
  "inspections:create",
  "reports:read",
  "reports:export",
  "users:manage",
  "doors:manage",
];

export type AdminFailure =
  | "not-found"
  | "duplicate-email"
  | "invalid-email"
  | "last-admin"
  | "self-lockout"
  | "no-permissions-selected";

export type AdminResult<T> = { ok: true; data: T } | { ok: false; error: AdminFailure };

export const ADMIN_ERROR_MESSAGES: Record<AdminFailure, string> = {
  "not-found": "That user no longer exists.",
  "duplicate-email": "An account with that email already exists.",
  "invalid-email": "Enter a valid email address.",
  "last-admin":
    "This is the last active administrator. Grant users:manage to someone else first.",
  "self-lockout":
    "You cannot disable, remove, or demote your own account here.",
  "no-permissions-selected": "Select at least one permission.",
};

function normalizePermissions(input: string[]): PermissionKey[] {
  const unique = new Set(input);
  return ALL_PERMISSIONS.filter((key) => unique.has(key));
}

export function permissionDiff(
  before: string[],
  after: string[],
): { granted: string[]; revoked: string[] } {
  const beforeSet = new Set(before);
  const afterSet = new Set(after);
  return {
    granted: after.filter((key) => !beforeSet.has(key)),
    revoked: before.filter((key) => !afterSet.has(key)),
  };
}

/**
 * Locks the active administrator rows for the duration of the transaction, so
 * two administrators cannot demote each other simultaneously and leave zero.
 */
async function lockActiveAdminIds(
  tx: Pick<ReturnType<typeof getDb>, "execute">,
): Promise<string[]> {
  const rows = await tx.execute<{ id: string }>(sql`
    select u.id
    from users u
    join user_permissions p
      on p.user_id = u.id and p.permission_key = 'users:manage'
    where u.is_active and u.deleted_at is null
    for update
  `);
  return rows.rows.map((row) => row.id);
}

export async function countActiveAdmins(): Promise<number> {
  const [row] = await getDb()
    .select({ count: sql<number>`count(distinct ${users.id})::int` })
    .from(users)
    .innerJoin(userPermissions, eq(userPermissions.userId, users.id))
    .where(
      and(
        eq(userPermissions.permissionKey, "users:manage"),
        eq(users.isActive, true),
        isNull(users.deletedAt),
      ),
    );

  return row.count;
}

export type UserListItem = {
  id: string;
  email: string;
  displayName: string;
  isActive: boolean;
  deletedAt: Date | null;
  lastSignInAt: Date | null;
  externalIdentityId: string | null;
  permissions: string[];
};

export async function listUsers(
  query = "",
  options: { includeRemoved?: boolean } = {},
): Promise<UserListItem[]> {
  const db = getDb();
  const term = `%${query.trim().toLowerCase()}%`;

  const conditions = [sql`true`];

  if (!options.includeRemoved) {
    conditions.push(sql`${users.deletedAt} is null`);
  }
  if (query.trim() !== "") {
    conditions.push(
      sql`(lower(${users.email}) like ${term} or lower(${users.displayName}) like ${term})`,
    );
  }

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      isActive: users.isActive,
      deletedAt: users.deletedAt,
      lastSignInAt: users.lastSignInAt,
      externalIdentityId: users.externalIdentityId,
      permissions: sql<
        string[]
      >`coalesce(array_agg(${userPermissions.permissionKey}) filter (where ${userPermissions.permissionKey} is not null), '{}')`,
    })
    .from(users)
    .leftJoin(userPermissions, eq(userPermissions.userId, users.id))
    .where(sql.join(conditions, sql` and `))
    .groupBy(users.id)
    .orderBy(users.displayName);

  return rows.map((row) => ({
    ...row,
    permissions: ALL_PERMISSIONS.filter((key) => row.permissions.includes(key)),
  }));
}

export async function getUser(id: string): Promise<UserListItem | null> {
  const rows = await listUsers();
  return rows.find((row) => row.id === id) ?? null;
}

export async function createUser(input: {
  actorUserId: string;
  email: string;
  displayName: string;
  permissions: string[];
}): Promise<AdminResult<{ id: string }>> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "invalid-email" };
  }

  const grants = normalizePermissions(input.permissions);
  if (grants.length === 0) return { ok: false, error: "no-permissions-selected" };

  const db = getDb();

  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);

    if (existing[0]) return { ok: false as const, error: "duplicate-email" as const };

    const [created] = await tx
      .insert(users)
      .values({
        email,
        displayName: input.displayName.trim() || email,
        isActive: true,
        externalIdentityId: null,
      })
      .returning({ id: users.id });

    await tx.insert(userPermissions).values(
      grants.map((permissionKey) => ({
        userId: created.id,
        permissionKey,
        grantedBy: input.actorUserId,
      })),
    );

    await logAudit(
      {
        actorUserId: input.actorUserId,
        action: "user.create",
        entityType: "user",
        entityId: created.id,
        before: null,
        after: { email, displayName: input.displayName, permissions: grants },
      },
      tx,
    );

    return { ok: true as const, data: { id: created.id } };
  });
}

export async function updatePermissions(input: {
  actorUserId: string;
  userId: string;
  permissions: string[];
}): Promise<AdminResult<{ granted: string[]; revoked: string[] }>> {
  const grants = normalizePermissions(input.permissions);
  const db = getDb();

  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ id: users.id, isActive: users.isActive, deletedAt: users.deletedAt })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);

    if (!target || target.deletedAt) {
      return { ok: false as const, error: "not-found" as const };
    }

    const currentRows = await tx
      .select({ key: userPermissions.permissionKey })
      .from(userPermissions)
      .where(eq(userPermissions.userId, input.userId));
    const before = ALL_PERMISSIONS.filter((key) =>
      currentRows.some((row) => row.key === key),
    );

    const diff = permissionDiff(before, grants);
    const losingAdmin =
      before.includes("users:manage") && !grants.includes("users:manage");

    if (losingAdmin) {
      const admins = await lockActiveAdminIds(tx);
      const targetIsActiveAdmin = target.isActive && admins.includes(input.userId);
      const others = admins.filter((id) => id !== input.userId);
      if (targetIsActiveAdmin && others.length === 0) {
        return { ok: false as const, error: "last-admin" as const };
      }
    }

    await tx.delete(userPermissions).where(eq(userPermissions.userId, input.userId));
    if (grants.length > 0) {
      await tx.insert(userPermissions).values(
        grants.map((permissionKey) => ({
          userId: input.userId,
          permissionKey,
          grantedBy: input.actorUserId,
        })),
      );
    }

    await logAudit(
      {
        actorUserId: input.actorUserId,
        action: "user.permissions.update",
        entityType: "user",
        entityId: input.userId,
        before: { permissions: before },
        after: { permissions: grants, granted: diff.granted, revoked: diff.revoked },
      },
      tx,
    );

    return { ok: true as const, data: diff };
  });
}

export async function setUserActive(input: {
  actorUserId: string;
  userId: string;
  isActive: boolean;
}): Promise<AdminResult<{ isActive: boolean }>> {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: users.id,
        isActive: users.isActive,
        deletedAt: users.deletedAt,
      })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);

    if (!target || target.deletedAt) {
      return { ok: false as const, error: "not-found" as const };
    }

    if (target.id === input.actorUserId && !input.isActive) {
      return { ok: false as const, error: "self-lockout" as const };
    }

    if (!input.isActive) {
      const admins = await lockActiveAdminIds(tx);
      if (admins.length === 1 && admins[0] === input.userId) {
        return { ok: false as const, error: "last-admin" as const };
      }
    }

    await tx
      .update(users)
      .set({ isActive: input.isActive })
      .where(eq(users.id, input.userId));

    // Existing sessions must stop working immediately, not at the next refresh.
    if (!input.isActive) {
      await tx.delete(sessions).where(eq(sessions.userId, input.userId));
    }

    await logAudit(
      {
        actorUserId: input.actorUserId,
        action: input.isActive ? "user.reactivate" : "user.disable",
        entityType: "user",
        entityId: input.userId,
        before: { isActive: target.isActive },
        after: { isActive: input.isActive },
      },
      tx,
    );

    return { ok: true as const, data: { isActive: input.isActive } };
  });
}

/**
 * Removal is soft: the row stays because inspections reference it, and the
 * audit trail needs a stable identity. Sessions are destroyed and the account
 * can no longer sign in.
 */
export async function removeUser(input: {
  actorUserId: string;
  userId: string;
}): Promise<AdminResult<{ removed: true }>> {
  const db = getDb();

  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({
        id: users.id,
        isActive: users.isActive,
        deletedAt: users.deletedAt,
        email: users.email,
      })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1);

    if (!target || target.deletedAt) {
      return { ok: false as const, error: "not-found" as const };
    }

    if (target.id === input.actorUserId) {
      return { ok: false as const, error: "self-lockout" as const };
    }

    const admins = await lockActiveAdminIds(tx);
    if (admins.length === 1 && admins[0] === input.userId) {
      return { ok: false as const, error: "last-admin" as const };
    }

    await tx
      .update(users)
      .set({ isActive: false, deletedAt: new Date() })
      .where(eq(users.id, input.userId));

    await tx.delete(sessions).where(eq(sessions.userId, input.userId));

    await logAudit(
      {
        actorUserId: input.actorUserId,
        action: "user.remove",
        entityType: "user",
        entityId: input.userId,
        before: { email: target.email, isActive: target.isActive },
        after: { isActive: false, removed: true },
      },
      tx,
    );

    return { ok: true as const, data: { removed: true as const } };
  });
}

export type AuditRow = {
  id: number;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  occurredAt: Date;
  actorName: string | null;
  actorEmail: string | null;
};

export async function listAuditEvents(limit = 100): Promise<AuditRow[]> {
  const rows = await getDb()
    .select({
      id: auditEvents.id,
      action: auditEvents.action,
      entityType: auditEvents.entityType,
      entityId: auditEvents.entityId,
      before: auditEvents.before,
      after: auditEvents.after,
      occurredAt: auditEvents.occurredAt,
      actorName: users.displayName,
      actorEmail: users.email,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .orderBy(desc(auditEvents.occurredAt), desc(auditEvents.id))
    .limit(limit);

  return rows;
}

export async function listPermissionCatalogue() {
  return getDb().select().from(permissions).orderBy(permissions.key);
}
