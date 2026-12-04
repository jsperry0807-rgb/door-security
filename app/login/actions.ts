"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { verifyDevCredentials } from "@/lib/dev-auth";
import { safeInternalPath } from "@/lib/safe-redirect";
import {
  SESSION_COOKIE,
  createSession,
  destroySession,
  sessionCookieOptions,
} from "@/lib/session";
import { users } from "@/db/schema";

/**
 * Sanitises the post-sign-in destination read from the form.
 *
 * `safeInternalPath` rejects absolute URLs and protocol-relative paths, so a
 * crafted `next` value cannot turn the local sign-in into an open redirect.
 *
 * @param value - Raw `next` form entry, possibly `null` or a `File`.
 * @returns A safe internal path, falling back to `/`.
 */
function safeNext(value: FormDataEntryValue | null): string {
  return safeInternalPath(typeof value === "string" ? value : "");
}

/**
 * Local development sign-in with email and password.
 *
 * Reads `email`, `password`, and `next` from the form. `verifyDevCredentials`
 * checks the credentials and that the account is active; failures redirect to
 * `/login?error=…` with the sanitised `next` preserved. On success it creates a
 * database session, stamps `lastSignInAt`, sets the httpOnly session cookie,
 * and redirects to the safe `next` path.
 *
 * Deliberately not Auth.js "Credentials": that provider cannot use database
 * sessions, and database sessions are what make deactivation and permission
 * revocation take effect on the very next request.
 *
 * @param formData - The submitted sign-in form.
 * @returns Never returns; every path ends in `redirect()`.
 */
export async function devSignIn(formData: FormData): Promise<never> {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const next = safeNext(formData.get("next"));

  const result = await verifyDevCredentials(email, password);

  if (!result.ok) {
    redirect(`/login?error=${result.error}&next=${encodeURIComponent(next)}`);
  }

  const { token, expires } = await createSession(result.userId);

  await getDb()
    .update(users)
    .set({ lastSignInAt: new Date() })
    .where(eq(users.id, result.userId));

  const cookieStore = await cookies();
  const options = sessionCookieOptions(expires);
  cookieStore.set({
    name: options.name,
    value: token,
    httpOnly: options.httpOnly,
    sameSite: options.sameSite,
    secure: options.secure,
    path: options.path,
    expires: options.expires,
  });

  redirect(next);
}

/**
 * Ends the current session.
 *
 * Reads the session token from the cookie, deletes the database row so the
 * token cannot be replayed, removes the cookie, and redirects to `/login`. A
 * missing cookie is treated as already signed out.
 *
 * @returns Never returns; always redirects to `/login`.
 */
export async function signOut(): Promise<never> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;

  if (token) {
    await destroySession(token);
  }

  cookieStore.delete(SESSION_COOKIE);
  redirect("/login");
}
