import { NextResponse } from "next/server";

import { appBaseUrl } from "@/lib/base-url";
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
 * Starts the Entra ID sign-in. State, PKCE verifier, and nonce live in short
 * lived httpOnly cookies so they survive the redirect without a database write.
 */
export async function GET(request: Request): Promise<Response> {
  const config = entraConfig();
  if (!config.configured) {
    return NextResponse.redirect(
      new URL("/login?error=entra-unavailable", appBaseUrl()),
    );
  }

  const nextParam = new URL(request.url).searchParams.get("next") ?? "/";
  const next = nextParam.startsWith("/") && !nextParam.startsWith("//")
    ? nextParam
    : "/";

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
