import { NextResponse } from "next/server";

import { getSessionUser, type SessionUser } from "./session";
import type { PermissionKey } from "../db/schema";

/**
 * Authorization is enforced here, not in the UI and not in `proxy.ts`.
 * `proxy.ts` only redirects early; every protected handler and page re-checks.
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

export type Permission = PermissionKey;

/** Throws HttpError(401) when unauthenticated, HttpError(403) when not permitted. */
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

/** Requires an authenticated, active user without demanding a capability. */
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

/** For pages: returns the user, or null when they should be sent to sign-in. */
export async function currentUser(): Promise<SessionUser | null> {
  return getSessionUser();
}
