import { NextResponse, connection } from "next/server";

import { appBaseUrl } from "@/lib/base-url";
import { safeInternalPath } from "@/lib/safe-redirect";
import {
  ENTRA_COOKIE_MAX_AGE,
  ENTRA_NEXT_COOKIE,
  ENTRA_NONCE_COOKIE,
  ENTRA_STATE_COOKIE,
  ENTRA_VERIFIER_COOKIE,
  beginEntraSignIn,
  entraConfig,
} from "@/lib/entra";

/**
 * `GET /api/auth/entra/start` — begins the Entra ID authorization-code flow.
 *
 * Public by design: the caller has no session yet. State, PKCE verifier, and
 * nonce live in short lived httpOnly cookies so they survive the redirect
 * without a database write.
 *
 * Query parameter `next` is the post-sign-in destination. It passes through
 * `safeInternalPath`, so an absolute or protocol-relative URL cannot turn this
 * into an open redirect.
 *
 * @param request - Supplies the optional `next` query parameter.
 * @returns A `302` to Microsoft's authorize endpoint with the flow cookies set,
 *   or a `302` to `/login?error=entra-unavailable` when configuration is
 *   missing.
 */
export async function GET(request: Request): Promise<Response> {
  // Without this, Next caches the handler's result at build time (Cache
  // Components), where none of the ENTRA_* or origin variables exist — every
  // request then replays `entra-unavailable` and a localhost redirect.
  await connection();

  const config = entraConfig();
  if (!config.configured) {
    // Say exactly what is missing; `entra-unavailable` alone does not
    // distinguish "variables absent" from "variables wrong".
    console.error(
      "[entra] sign-in unavailable; missing:",
      ["ENTRA_CLIENT_ID", "ENTRA_CLIENT_SECRET", "ENTRA_TENANT_ID"]
        .filter((name) => !process.env[name])
        .join(", ") || "(none missing — configured is false for another reason)",
      "| publicOrigin:",
      appBaseUrl(),
    );

    return NextResponse.redirect(
      new URL("/login?error=entra-unavailable", appBaseUrl()),
    );
  }

  const nextParam = new URL(request.url).searchParams.get("next") ?? "/";
  const next = safeInternalPath(nextParam);

  // The redirect_uri must be the public origin. If this line shows a different
  // host than the address bar, the request reached an unexpected instance and
  // Microsoft will send the browser back there.
  console.info(
    `[entra] authorize request origin=${new URL(request.url).origin} redirect_uri=${config.redirectUri}`,
  );

  const { url, state, verifier, nonce } = beginEntraSignIn(config);
  const response = NextResponse.redirect(url);

  const cookieBase = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ENTRA_COOKIE_MAX_AGE,
  };

  response.cookies.set({ ...cookieBase, name: ENTRA_STATE_COOKIE, value: state });
  response.cookies.set({
    ...cookieBase,
    name: ENTRA_VERIFIER_COOKIE,
    value: verifier,
  });
  response.cookies.set({ ...cookieBase, name: ENTRA_NONCE_COOKIE, value: nonce });
  response.cookies.set({ ...cookieBase, name: ENTRA_NEXT_COOKIE, value: next });

  return response;
}
