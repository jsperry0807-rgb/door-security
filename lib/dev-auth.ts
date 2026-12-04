import { sql } from "drizzle-orm";

import { getDb } from "./db";
import { loginAttempts, users } from "../db/schema";

/**
 * Outcome of a local development credential check.
 *
 * `rate-limited` is returned before the password comparison, so repeated guesses
 * are throttled cheaply. The other failures distinguish disabled dev auth,
 * wrong credentials, and unknown or inactive accounts for clearer local logs.
 */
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

/**
 * Rolling window, in seconds, over which failed attempts are counted.
 *
 * Only failures count toward the limit, so a legitimate user who mistypes once
 * is not penalized for the rest of the window.
 */
export const LOGIN_WINDOW_SECONDS = 300;

/**
 * More than this many attempts for one email inside the window is refused.
 *
 * Compared against the database clock, not the app server's.
 */
export const LOGIN_MAX_ATTEMPTS = 10;

/**
 * Local development credential check, kept separate from the server action so
 * it can be exercised directly (see `pnpm tsx tools/check-dev-auth.ts`).
 *
 * This is a development convenience only. Production identity comes from Entra
 * ID; no password hashes exist in this database. It refuses to run unless
 * `DEV_AUTH=1`, and it compares against `DEV_AUTH_PASSWORD` in plain text.
 * Failed attempts are recorded in `login_attempts` before the outcome is
 * returned, so rate limiting survives process restarts.
 *
 * @param email - Address as typed; trimmed and lowercased before lookup.
 * @param password - Candidate password compared to `DEV_AUTH_PASSWORD`.
 * @returns The matching active user, or a typed failure reason.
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

  /**
   * Appends one attempt row for the normalized email.
   *
   * Recorded for every outcome except a successful check, so the rate-limit
   * counter reflects real failures even when the account is unknown.
   */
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
