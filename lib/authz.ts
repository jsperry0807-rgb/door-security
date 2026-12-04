import { NextResponse } from "next/server";

import { getSessionUser, type SessionUser } from "./session";
import type { PermissionKey } from "../db/schema";

/**
 * Authorization is enforced here, not in the UI and not in `proxy.ts`.
 * `proxy.ts` only redirects early; every protected handler and page re-checks.
 */

/**
 * Error representing a resolved authorization decision.
 *
 * Carries the HTTP status (`401` or `403`) so `guarded` can translate it without
 * re-inspecting the reason. Extends `Error` so it can be thrown and logged like
 * any other failure.
 */
export class HttpError extends Error {
  constructor(
    readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/** A capability key accepted by `requirePermission`. */
export type Permission = PermissionKey;

/**
 * Requires an authenticated user holding every listed permission.
 *
 * Throws `HttpError(401)` when unauthenticated, `HttpError(403)` when not
 * permitted. Permissions are checked against the freshly loaded session, never
 * against client-supplied data.
 *
 * @param permission - One key or an array of keys that must all be held.
 * @returns The authenticated session user.
 * @throws {HttpError} 401 or 403 depending on the failure.
 */
export async function requirePermission(
  permission: Permission | Permission[],
): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new HttpError(401, "Sign in to continue.");
  }

  const required = Array.isArray(permission) ? permission : [permission];
  const missing = required.filter(
    (key) => !user.permissions.includes(key as PermissionKey),
  );

  if (missing.length > 0) {
    throw new HttpError(403, `Missing permission: ${missing.join(", ")}`);
  }

  return user;
}

/**
 * Requires an authenticated, active user without demanding a capability.
 *
 * Used by pages and handlers that any signed-in staff member may reach; the
 * session lookup already rejects disabled and soft-deleted accounts.
 *
 * @returns The authenticated session user.
 * @throws {HttpError} 401 when there is no valid session.
 */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new HttpError(401, "Sign in to continue.");
  }
  return user;
}

/**
 * Wrap a route handler so authorization errors become 401/403 JSON instead of
 * a 500. Any other error is re-thrown for the framework to log.
 *
 * @param handler - Route body to execute.
 * @returns The handler's response, or a JSON error for `HttpError`.
 */
export async function guarded(
  handler: () => Promise<Response>,
): Promise<Response> {
  try {
    return await handler();
  } catch (error) {
    if (error instanceof HttpError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status },
      );
    }
    throw error;
  }
}

/**
 * For pages: returns the user, or null when they should be sent to sign-in.
 *
 * Returns null instead of throwing so a page can redirect with its own `next`
 * path rather than producing a 401.
 *
 * @returns The session user, or null when unauthenticated.
 */
export async function currentUser(): Promise<SessionUser | null> {
  return getSessionUser();
}
