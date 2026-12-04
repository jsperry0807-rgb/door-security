/**
 * Bootstrap or repair an administrator account by email.
 *
 *   pnpm tsx tools/grant-admin.ts principal@school.edu "Pat Principal"
 *
 * Needed because Entra ID sign-in never auto-provisions: an account has to exist
 * before Microsoft can map onto it. Use this once to create the first real
 * administrator, then add everyone else through /admin/users.
 *
 * Reads `.env.local` (optional) and writes to the database named by
 * `DATABASE_URL`: upserts the `users` row, replaces its grants with
 * `ALL_PERMISSIONS`, and appends a `user.permissions.update` audit event.
 *
 * Idempotent and non-destructive: re-running for the same email reactivates the
 * account, clears a soft-delete, and re-grants every permission. The pre-existing
 * display name is kept when one is not supplied.
 */
import { sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import { logAudit } from "../lib/audit";
import { users, userPermissions } from "../db/schema";
import { ALL_PERMISSIONS } from "../lib/admin-users";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/**
 * Optional operator-supplied note recorded in the audit event.
 *
 * Despite the historical name, it is sourced from `BOOTSTRAP_ACTOR` and stored
 * as the event's `note`, so the audit log can show who ran the bootstrap. Empty
 * when the variable is unset.
 */
const PERMISSION_DESCRIPTIONS = process.env.BOOTSTRAP_ACTOR ?? "";

/**
 * Creates or reactivates a user and grants every permission.
 *
 * Matches existing accounts case-insensitively, replaces their permission rows
 * wholesale, and logs an audit event with the resulting permission set.
 *
 * @throws If the email argument is missing or malformed.
 */
async function main(): Promise<void> {
  const email = (process.argv[2] ?? "").trim().toLowerCase();
  const displayName = (process.argv[3] ?? "").trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error(
      'Usage: pnpm tsx tools/grant-admin.ts <email> ["Display Name"]',
    );
  }

  const db = getDb();

  const [existing] = await db
    .select({ id: users.id, email: users.email, displayName: users.displayName })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);

  let userId: string;
  let created = false;

  if (existing) {
    userId = existing.id;
    await db
      .update(users)
      .set({ isActive: true, deletedAt: null })
      .where(sql`${users.id} = ${userId}`);
  } else {
    const [inserted] = await db
      .insert(users)
      .values({ email, displayName: displayName || email })
      .returning({ id: users.id });
    userId = inserted.id;
    created = true;
  }

  await db.delete(userPermissions).where(sql`${userPermissions.userId} = ${userId}`);
  await db.insert(userPermissions).values(
    ALL_PERMISSIONS.map((permissionKey) => ({ userId, permissionKey })),
  );

  await logAudit({
    actorUserId: null,
    action: "user.permissions.update",
    entityType: "user",
    entityId: userId,
    before: existing ? { source: "grant-admin" } : null,
    after: {
      source: "grant-admin",
      permissions: ALL_PERMISSIONS,
      created,
      note: PERMISSION_DESCRIPTIONS || undefined,
    },
  });

  console.log(
    [
      created ? `Created ${email}` : `Updated ${email}`,
      `  display name: ${displayName || existing?.displayName || email}`,
      `  permissions:  ${ALL_PERMISSIONS.join(", ")}`,
      "",
      "They can now sign in with Microsoft; the Entra object id is linked on first sign-in.",
    ].join("\n"),
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(closeDb);
