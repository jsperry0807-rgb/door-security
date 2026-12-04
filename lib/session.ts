import { randomBytes } from "node:crypto";

import { cookies } from "next/headers";
import { and, eq, sql } from "drizzle-orm";

import { getDb } from "./db";
import { sessions, userPermissions, users } from "../db/schema";
import type { PermissionKey } from "../db/schema";

import { SESSION_COOKIE, SESSION_TTL_MS } from "./session-constants";

export { SESSION_COOKIE, SESSION_TTL_MS };

/**
 * The authenticated principal attached to a request.
 *
 * `permissions` is re-read from the database on every lookup; nothing here is
 * trusted from the cookie, which only carries an opaque token.
 */
export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  /** Granted capability keys, refreshed per request. */
  permissions: PermissionKey[];
};

/**
 * Creates a new opaque session row for a user.
 *
 * The token is 32 random bytes rendered as hex — unguessable and unrelated to
 * the user id. The expiry is computed once and stored so the database, not the
 * app server's clock, decides whether the session is still valid.
 *
 * @param userId - Account that will own the session.
 * @returns The raw token (safe to put in the cookie) and its expiry.
 */
export async function createSession(
  userId: string,
): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_TTL_MS);

  await getDb().insert(sessions).values({ sessionToken: token, userId, expires });

  return { token, expires };
}

/**
 * Deletes a session row, making the token unusable immediately.
 *
 * Deletion is by primary key, so a replayed sign-out is harmless.
 *
 * @param token - Raw session token from the cookie.
 */
export async function destroySession(token: string): Promise<void> {
  await getDb().delete(sessions).where(eq(sessions.sessionToken, token));
}

/**
 * Cookie attributes for the session token.
 *
 * `httpOnly` blocks script access, `sameSite: "lax"` limits cross-site sends,
 * and `secure` is enabled only in production so local HTTP development still
 * works. The path is `/` so every route sees the cookie.
 *
 * @param expires - Absolute expiry matching the stored session row.
 * @returns Options accepted by `cookies().set`.
 */
export function sessionCookieOptions(expires: Date) {
  return {
    name: SESSION_COOKIE,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  };
}

/**
 * Resolve the current session. Returns null for:
 * - no cookie, unknown token, or expired token
 * - a user that has been deactivated or removed
 *
 * Always re-reads user state: never trust permissions carried in a cookie.
 *
 * @returns The active session user, or null when unauthenticated.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  return loadSessionUser(token);
}

/**
 * Same as `getSessionUser`, but for an explicit token (tests, tooling).
 *
 * Expiry is compared with the database clock (`now()`) rather than JS time, so
 * serverless instances with skewed clocks cannot extend or truncate a session.
 * A user disabled or soft-deleted after sign-in resolves to null.
 *
 * @param token - Raw session token, typically read from the cookie.
 * @returns The authenticated user with fresh permissions, or null.
 */
export async function loadSessionUser(
  token: string,
): Promise<SessionUser | null> {
  const db = getDb();

  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      isActive: users.isActive,
      deletedAt: users.deletedAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.sessionToken, token),
        // Compare against the database clock: reading JS time during render is an
        // "unstable value" under Cache Components.
        sql`${sessions.expires} > now()`,
      ),
    )
    .limit(1);

  if (!row) return null;
  if (!row.isActive || row.deletedAt) return null;

  const grants = await db
    .select({ key: userPermissions.permissionKey })
    .from(userPermissions)
    .where(eq(userPermissions.userId, row.id));

  return {
    id: row.id,
    email: row.email,
    displayName: row.displayName,
    permissions: grants.map((grant) => grant.key as PermissionKey),
  };
}
