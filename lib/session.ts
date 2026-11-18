import { randomBytes } from "node:crypto";

import { cookies } from "next/headers";
import { and, eq, sql } from "drizzle-orm";

import { getDb } from "./db";
import { sessions, userPermissions, users } from "../db/schema";
import type { PermissionKey } from "../db/schema";

import { SESSION_COOKIE, SESSION_TTL_MS } from "./session-constants";

export { SESSION_COOKIE, SESSION_TTL_MS };

export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  permissions: PermissionKey[];
};

export async function createSession(
  userId: string,
): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + SESSION_TTL_MS);

  await getDb().insert(sessions).values({ sessionToken: token, userId, expires });

  return { token, expires };
}

export async function destroySession(token: string): Promise<void> {
  await getDb().delete(sessions).where(eq(sessions.sessionToken, token));
}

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
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;

  return loadSessionUser(token);
}

/** Same as getSessionUser, but for an explicit token (tests, tooling). */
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
