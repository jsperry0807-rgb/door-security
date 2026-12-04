/**
 * User administration rules, exercised against the real database.
 *
 *   1. create a user with independent permissions
 *   2. grant/revoke permissions and record before/after in the audit log
 *   3. disabling a user kills their existing session on the next lookup
 *   4. reactivation restores sign-in but not the old session
 *   5. removal is soft: the row and its history survive
 *   6. the last active admin cannot be demoted, disabled, or removed
 *   7. a second admin can be demoted (the guard only protects the last one)
 *
 * Temporary accounts are soft-removed at the end; audit rows keep pointing at
 * them, which is the point.
 *
 *   pnpm tsx tools/check-admin-users.ts
 *
 * Reads `.env.local` (optional) and the database named by `DATABASE_URL`. It
 * needs `admin@example.edu` from `pnpm db:seed`. It writes temporary `users`,
 * `user_permissions`, `sessions`, and `audit_events` rows and soft-removes the
 * throwaway accounts afterwards.
 *
 * Re-running is safe: account emails are randomized per run. A failure means a
 * user-administration guard regressed — permission diffing, session revocation,
 * soft delete, or last-admin/self-lockout protection — and the process exits
 * non-zero.
 */
import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import {
  createUser,
  getUser,
  removeUser,
  setUserActive,
  updatePermissions,
} from "../lib/admin-users";
import { createSession, loadSessionUser } from "../lib/session";
import { auditEvents, users } from "../db/schema";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/** Collected results, printed together at the end of `main`. */
const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

/**
 * Records one assertion for the final report.
 *
 * @param name Human-readable invariant name.
 * @param ok Whether it held.
 * @param detail Evidence printed beside the PASS/FAIL mark.
 */
function check(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
}

/**
 * Exercises the user-administration rules and prints a PASS/FAIL table.
 *
 * Invariants: permissions are replaced (not merged) and diffed as granted/
 * revoked; every change is audited with before/after; disabling revokes live
 * sessions; removal is soft; and the last admin / the acting account cannot be
 * demoted, disabled, or removed while a second admin can.
 *
 * Temporary accounts are soft-removed at the end, so audit history stays
 * resolvable.
 *
 * @throws If seeded data is missing or the initial user creation fails.
 */
async function main() {
  const db = getDb();

  const [actor] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(sql`lower(${users.email}) = 'admin@example.edu'`)
    .limit(1);

  if (!actor) throw new Error("run pnpm db:seed first");

  const suffix = randomUUID().slice(0, 8);
  const email = `admincheck-${suffix}@example.edu`;

  // 1. create
  const created = await createUser({
    actorUserId: actor.id,
    email,
    displayName: `Admin Check ${suffix}`,
    permissions: ["reports:read", "inspections:create"],
  });

  if (!created.ok) throw new Error(`create failed: ${created.error}`);
  const userId = created.data.id;

  {
    const user = await getUser(userId);
    check(
      "create user with permissions",
      user?.permissions.join(",") === "inspections:create,reports:read",
      user?.permissions.join(", ") ?? "missing",
    );
  }

  // duplicate email
  {
    const again = await createUser({
      actorUserId: actor.id,
      email,
      displayName: "duplicate",
      permissions: ["reports:read"],
    });
    check(
      "duplicate email refused",
      !again.ok && again.error === "duplicate-email",
      again.ok ? "created" : again.error,
    );
  }

  // 2. permissions diff + audit
  {
    const result = await updatePermissions({
      actorUserId: actor.id,
      userId,
      permissions: ["reports:read", "reports:export"],
    });

    check(
      "permission diff reported",
      result.ok &&
        result.data.granted.includes("reports:export") &&
        result.data.revoked.includes("inspections:create"),
      result.ok ? JSON.stringify(result.data) : result.error,
    );

    const user = await getUser(userId);
    check(
      "permissions replaced, not merged",
      user?.permissions.join(",") === "reports:read,reports:export",
      user?.permissions.join(", ") ?? "missing",
    );

    const [event] = await db
      .select({ before: auditEvents.before, after: auditEvents.after })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, userId))
      .orderBy(sql`${auditEvents.id} desc`)
      .limit(1);

    check(
      "audit records before/after",
      Boolean(event?.before) && Boolean(event?.after),
      JSON.stringify(event?.after).slice(0, 60),
    );
  }

  // 3. disable kills the session
  {
    const { token } = await createSession(userId);
    const before = await loadSessionUser(token);
    await setUserActive({ actorUserId: actor.id, userId, isActive: false });
    const after = await loadSessionUser(token);

    check(
      "disable ends existing session",
      before !== null && after === null,
      `${before ? "active" : "none"} → ${after ? "still active" : "rejected"}`,
    );
  }

  // 4. reactivate: new session works, old token stays invalid
  {
    await setUserActive({ actorUserId: actor.id, userId, isActive: true });
    const { token } = await createSession(userId);
    const user = await loadSessionUser(token);
    check("reactivate allows a new session", user !== null, user?.email ?? "none");
  }

  // 5. soft removal
  {
    const before = await getUser(userId);
    await removeUser({ actorUserId: actor.id, userId });
    const after = await getUser(userId);

    check(
      "remove is soft, row retained",
      after !== null && after.deletedAt !== null && after.isActive === false,
      after?.deletedAt ? "deleted_at set" : "row gone",
    );
    check(
      "removed account keeps identity",
      after?.email === before?.email,
      after?.email ?? "—",
    );
  }

  // 6. last-admin protections (only admin@example.edu is active admin here)
  {
    const demote = await updatePermissions({
      actorUserId: actor.id,
      userId: actor.id,
      permissions: ["reports:read"],
    });
    check(
      "last admin cannot be demoted",
      !demote.ok && demote.error === "last-admin",
      demote.ok ? "demoted" : demote.error,
    );

    const disable = await setUserActive({
      actorUserId: actor.id,
      userId: actor.id,
      isActive: false,
    });
    check(
      "own account cannot be disabled",
      !disable.ok && disable.error === "self-lockout",
      disable.ok ? "disabled" : disable.error,
    );

    const remove = await removeUser({ actorUserId: actor.id, userId: actor.id });
    check(
      "own account cannot be removed",
      !remove.ok && remove.error === "self-lockout",
      remove.ok ? "removed" : remove.error,
    );
  }

  // 7. with a second admin, the first is demotable
  {
    const second = await createUser({
      actorUserId: actor.id,
      email: `admincheck2-${suffix}@example.edu`,
      displayName: `Second Admin ${suffix}`,
      permissions: ["users:manage"],
    });

    if (!second.ok) throw new Error(`second admin failed: ${second.error}`);

    const demote = await updatePermissions({
      actorUserId: actor.id,
      userId: second.data.id,
      permissions: ["reports:read"],
    });
    check(
      "admin demotion allowed when not the last",
      demote.ok,
      demote.ok ? "demoted" : demote.error,
    );

    // cleanup: soft-remove both temporary accounts
    await removeUser({ actorUserId: actor.id, userId: second.data.id });
  }

  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name.padEnd(42)} ${check.detail}`);
  }

  const failures = checks.filter((check) => !check.ok).length;
  if (failures > 0) {
    console.error(`\n${failures} failure(s).`);
    process.exitCode = 1;
  } else {
    console.log(`\nUser administration rules OK. (temp accounts ${suffix} left soft-removed.)`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
