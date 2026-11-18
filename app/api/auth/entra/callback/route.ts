import { cookies } from "next/headers";
import { NextResponse, connection } from "next/server";

import {
  ENTRA_NEXT_COOKIE,
  ENTRA_NONCE_COOKIE,
  ENTRA_STATE_COOKIE,
  ENTRA_VERIFIER_COOKIE,
  completeEntraSignIn,
  entraConfig,
  resolveEntraUser,
} from "@/lib/entra";
import { appBaseUrl } from "@/lib/base-url";
import { safeInternalPath } from "@/lib/safe-redirect";
import {
  createSession,
  sessionCookieOptions,
} from "@/lib/session";

const FAILURE_REDIRECTS: Record<string, string> = {
  "invalid-state": "entra-state",
  "token-exchange-failed": "entra-token",
  "invalid-token": "entra-token",
  unknown: "entra-unknown",
  inactive: "entra-inactive",
  "identity-mismatch": "entra-mismatch",
};

export async function GET(request: Request): Promise<Response> {
  // Defensive: `cookies()` already makes this dynamic, but the route must never
  // be evaluated at build time — it reads the client secret and exchanges codes.
  await connection();

  const config = entraConfig();
  const url = new URL(request.url);

  // Redirects are built from the configured public origin, never from
  // `request.url`: behind Railway's proxy the request host can be the
  // container's internal address (localhost:PORT), which would send the
  // browser somewhere that is not the app.
  const origin = appBaseUrl();

  if (!config.configured) {
    return NextResponse.redirect(
      new URL("/login?error=entra-unavailable", origin),
    );
  }

  if (url.searchParams.get("error")) {
    return NextResponse.redirect(new URL("/login?error=entra-cancelled", origin));
  }

  const cookieStore = await cookies();
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const expectedState = cookieStore.get(ENTRA_STATE_COOKIE)?.value ?? "";
  const verifier = cookieStore.get(ENTRA_VERIFIER_COOKIE)?.value ?? "";
  const nonce = cookieStore.get(ENTRA_NONCE_COOKIE)?.value ?? "";
  const nextCookie = cookieStore.get(ENTRA_NEXT_COOKIE)?.value ?? "/";
  const next = safeInternalPath(nextCookie);

  function fail(reason: keyof typeof FAILURE_REDIRECTS): NextResponse {
    const response = NextResponse.redirect(
      new URL(`/login?error=${FAILURE_REDIRECTS[reason]}`, origin),
    );
    for (const name of [
      ENTRA_STATE_COOKIE,
      ENTRA_VERIFIER_COOKIE,
      ENTRA_NONCE_COOKIE,
      ENTRA_NEXT_COOKIE,
    ]) {
      response.cookies.delete(name);
    }
    return response;
  }

  if (!code || !state || !expectedState || !verifier || !nonce) {
    return fail("invalid-state");
  }

  const result = await completeEntraSignIn(config, {
    code,
    state,
    expectedState,
    verifier,
    expectedNonce: nonce,
  });

  if (!result.ok) return fail(result.error);

  const resolution = await resolveEntraUser(result.claims);
  if (!resolution.ok) return fail(resolution.error);

  const { token, expires } = await createSession(resolution.userId);
  const options = sessionCookieOptions(expires);

  const response = NextResponse.redirect(new URL(next, origin));
  response.cookies.set({
    name: options.name,
    value: token,
    httpOnly: options.httpOnly,
    sameSite: options.sameSite,
    secure: options.secure,
    path: options.path,
    expires: options.expires,
  });

  for (const name of [
    ENTRA_STATE_COOKIE,
    ENTRA_VERIFIER_COOKIE,
    ENTRA_NONCE_COOKIE,
    ENTRA_NEXT_COOKIE,
  ]) {
    response.cookies.delete(name);
  }

  return response;
}
