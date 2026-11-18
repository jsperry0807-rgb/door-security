"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { verifyDevCredentials } from "@/lib/dev-auth";
import {
  SESSION_COOKIE,
  createSession,
  destroySession,
  sessionCookieOptions,
} from "@/lib/session";
import { users } from "@/db/schema";

function safeNext(value: FormDataEntryValue | null): string {
  const next = typeof value === "string" ? value : "";
  // Only same-origin relative paths; never an absolute or protocol-relative URL.
  if (!next.startsWith("/") || next.startsWith("//")) return "/";
  return next;
}

/**
 * Local development sign-in.
 *
 * Deliberately not Auth.js "Credentials": that provider cannot use database
 * sessions, and database sessions are what make deactivation and permission
 * revocation take effect on the very next request.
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

export async function signOut(): Promise<never> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;

  if (token) {
    await destroySession(token);
  }

  cookieStore.delete(SESSION_COOKIE);
  redirect("/login");
}
