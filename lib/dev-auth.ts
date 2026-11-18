import { sql } from "drizzle-orm";

import { getDb } from "./db";
import { loginAttempts, users } from "../db/schema";

export type DevAuthResult =
  | { ok: true; userId: string; displayName: string }
  | {
      ok: false;
      error:
        | "dev-auth-disabled"
        | "invalid"
        | "unknown"
        | "inactive"
        | "rate-limited";
    };

/** More than this many attempts for one email inside the window is refused. */
export const LOGIN_WINDOW_SECONDS = 300;
export const LOGIN_MAX_ATTEMPTS = 10;

/**
 * Local development credential check, kept separate from the server action so
 * it can be exercised directly (see `pnpm tsx tools/check-dev-auth.ts`).
 *
 * This is a development convenience only. Production identity comes from Entra
 * ID; no password hashes exist in this database.
 */
export async function verifyDevCredentials(
  email: string,
  password: string,
): Promise<DevAuthResult> {
  if (process.env.DEV_AUTH !== "1") {
    return { ok: false, error: "dev-auth-disabled" };
  }

  const normalized = email.trim().toLowerCase();
  const db = getDb();

  const [recent] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(loginAttempts)
    .where(
      sql`${loginAttempts.email} = ${normalized}
          and ${loginAttempts.succeeded} = false
          and ${loginAttempts.attemptedAt} > now() - make_interval(secs => ${LOGIN_WINDOW_SECONDS})`,
    );

  if (recent.count >= LOGIN_MAX_ATTEMPTS) {
    return { ok: false, error: "rate-limited" };
  }

  async function record(succeeded: boolean) {
    await db.insert(loginAttempts).values({ email: normalized, succeeded });
  }

  const expected = process.env.DEV_AUTH_PASSWORD ?? "";
  if (!expected || password !== expected) {
    await record(false);
    return { ok: false, error: "invalid" };
  }

  const [user] = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      isActive: users.isActive,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${normalized}`)
    .limit(1);

  if (!user) {
    await record(false);
    return { ok: false, error: "unknown" };
  }

  if (!user.isActive || user.deletedAt) {
    await record(false);
    return { ok: false, error: "inactive" };
  }

  await record(true);
  return { ok: true, userId: user.id, displayName: user.displayName };
}
