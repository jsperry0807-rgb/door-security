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

/**
 * Every permission key, in canonical display and diff order.
 *
 * The order is stable so admin checkboxes, audit diffs, and tests do not churn
 * when a capability is added; append new keys rather than re-sorting.
 */
export const ALL_PERMISSIONS: PermissionKey[] = [
  "inspections:create",
  "reports:read",
  "reports:export",
  "users:manage",
  "doors:manage",
];

/**
 * Machine-readable reason an administrative user operation was refused.
 *
 * Values are safe to map to user copy through `ADMIN_ERROR_MESSAGES`; they never
 * carry SQL or internal detail.
 *
 * - `not-found` — the target user is missing or soft-deleted.
 * - `duplicate-email` — another account already owns the address.
 * - `invalid-email` — the address failed the basic shape check.
 * - `last-admin` — the operation would leave zero active administrators.
 * - `self-lockout` — an admin tried to disable, remove, or demote themself.
 * - `no-permissions-selected` — a create request carried an empty grant set.
 */
export type AdminFailure =
  | "not-found"
  | "duplicate-email"
  | "invalid-email"
  | "last-admin"
  | "self-lockout"
  | "no-permissions-selected";

/**
 * Discriminated result for user administration calls.
 *
 * Failures are returned, not thrown, so server actions can render a field-level
 * message; only unexpected database errors escape as exceptions.
 */
export type AdminResult<T> = { ok: true; data: T } | { ok: false; error: AdminFailure };

/**
 * User-facing copy for each `AdminFailure`.
 *
 * Kept beside the failure union so adding a new reason is a type error here
 * until a message exists.
 */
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

/**
 * Drops unknown keys, removes duplicates, and re-sorts into canonical order.
 *
 * Storing only recognized keys keeps `user_permissions` free of typos that would
 * silently grant nothing; canonical order also makes audit diffs readable.
 *
 * @param input - Permission keys as submitted by a client.
 * @returns A de-duplicated subset of `ALL_PERMISSIONS`.
 */
function normalizePermissions(input: string[]): PermissionKey[] {
  const unique = new Set(input);
  return ALL_PERMISSIONS.filter((key) => unique.has(key));
}

/**
 * Computes which permission keys a change grants and revokes.
 *
 * Both lists preserve input order so the UI can render "granted: a, b"
 * consistently. Keys present in both snapshots appear in neither list.
 *
 * @param before - Permission keys held before the change.
 * @param after - Permission keys intended after the change.
 * @returns Keys added in `granted`, keys removed in `revoked`.
 */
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
 *
 * `SELECT … FOR UPDATE` serializes competing admin-removal transactions on the
 * same rows. The returned ids describe admin status *before* the caller's
 * mutation, which is exactly what the last-admin checks need.
 *
 * @param tx - Transaction handle that will perform the mutation.
 * @returns Ids of every active, non-deleted user holding `users:manage`.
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

/**
 * Counts distinct active, non-deleted users holding `users:manage`.
 *
 * Intended for display and cheap pre-checks; the authoritative last-admin guard
 * still runs inside a transaction via `lockActiveAdminIds`.
 *
 * @returns Number of active administrators, possibly zero.
 */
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

/**
 * A user as rendered by the admin table: profile fields plus granted keys.
 *
 * `permissions` is normalized to `ALL_PERMISSIONS` order and never contains
 * unknown keys, so the UI can render a fixed checkbox set.
 */
export type UserListItem = {
  id: string;
  email: string;
  displayName: string;
  /** False when an administrator has disabled the account. */
  isActive: boolean;
  /** Set once the account is soft-deleted; the row is retained for history. */
  deletedAt: Date | null;
  /** Most recent successful sign-in, or null when the user never signed in. */
  lastSignInAt: Date | null;
  /** Entra object id once linked; null for local dev identities and new users. */
  externalIdentityId: string | null;
  /** Granted capability keys, in canonical order. */
  permissions: string[];
};

/**
 * Lists users for the admin table, optionally including soft-deleted rows.
 *
 * The search term is matched case-insensitively against email and display name
 * using `lower(...) LIKE`, so "Ada" finds "ada@…". Permissions are aggregated in
 * SQL and re-ordered in JS to `ALL_PERMISSIONS`.
 *
 * @param query - Free-text filter; whitespace-only is treated as no filter.
 * @param options.includeRemoved - When true, soft-deleted users are included.
 * @returns Users ordered by display name.
 */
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

/**
 * Loads one user by id, including soft-deleted accounts.
 *
 * Built on `listUsers` so permission shaping stays identical to the table view;
 * the dataset is small enough that a filtered scan is acceptable.
 *
 * @param id - User id to find.
 * @returns The user, or null when no row matches.
 */
export async function getUser(id: string): Promise<UserListItem | null> {
  const rows = await listUsers();
  return rows.find((row) => row.id === id) ?? null;
}

/**
 * Provisions a local account and its initial permission grants.
 *
 * The email is trimmed and lowercased before the uniqueness check, matching the
 * `lower(email)` unique index, so casing cannot create a second account. At
 * least one permission is required — an account with no capability is useless
 * and confuses the admin UI. The user, grants, and audit row share one
 * transaction, so a partial create is impossible.
 *
 * @param input.actorUserId - Administrator performing the create, for audit.
 * @param input.email - Address to normalize, validate, and store.
 * @param input.displayName - Display name; falls back to the email when blank.
 * @param input.permissions - Requested keys; unknown keys are dropped.
 * @returns The new user's id, or a typed `AdminFailure`.
 * @throws Rethrows unexpected database errors (e.g. connection loss).
 */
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

/**
 * Replaces a user's entire permission set with the requested one.
 *
 * The before/after diff is written to the audit log. Demoting the last active
 * administrator is refused: `lockActiveAdminIds` takes row locks first so two
 * concurrent demotions cannot both observe "someone else is still admin".
 *
 * @param input.actorUserId - Administrator performing the change, for audit.
 * @param input.userId - Account whose grants are replaced.
 * @param input.permissions - Desired keys; unknown keys are dropped.
 * @returns The granted/revoked diff, or `not-found`/`last-admin`.
 * @throws Rethrows unexpected database errors.
 */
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

/**
 * Enables or disables an account.
 *
 * Disabling deletes the user's sessions in the same transaction so an active
 * cookie stops working immediately rather than at the next session refresh.
 * Administrators cannot disable themselves, and the last active admin cannot be
 * disabled.
 *
 * @param input.actorUserId - Administrator performing the change, for audit.
 * @param input.userId - Account to toggle.
 * @param input.isActive - Desired state.
 * @returns The applied state, or `not-found`/`self-lockout`/`last-admin`.
 * @throws Rethrows unexpected database errors.
 */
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
 * Soft-deletes an account.
 *
 * Removal is soft: the row stays because inspections reference it, and the
 * audit trail needs a stable identity. Sessions are destroyed and the account
 * can no longer sign in. Self-removal and removing the last administrator are
 * refused.
 *
 * @param input.actorUserId - Administrator performing the removal, for audit.
 * @param input.userId - Account to remove.
 * @returns `{ removed: true }`, or `not-found`/`self-lockout`/`last-admin`.
 * @throws Rethrows unexpected database errors.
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

/**
 * One audit event joined to the acting user's display fields.
 *
 * `before`/`after` are raw `jsonb` snapshots whose shape depends on `action`.
 * Actor fields are null when the event was system-initiated or the actor is
 * otherwise unknown to the join.
 */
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

/**
 * Returns the newest audit events first, limited for admin display.
 *
 * Ordering falls back to `id` so events sharing a timestamp stay deterministic.
 *
 * @param limit - Maximum rows to return; defaults to 100.
 * @returns Audit rows newest-first.
 */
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

/**
 * Lists every permission definition, ordered by key.
 *
 * Backs the permission picker; human-readable labels live in
 * `permissions.description`.
 */
export async function listPermissionCatalogue() {
  return getDb().select().from(permissions).orderBy(permissions.key);
}
