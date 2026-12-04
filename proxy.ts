import { NextResponse, type NextRequest } from "next/server";

import { appBaseUrl } from "@/lib/base-url";
import { SESSION_COOKIE } from "@/lib/session-constants";

/**
 * Request proxy for the session-gated routes; issues an early redirect or `401`
 * only.
 *
 * Next.js 16 renamed `middleware.ts` to `proxy.ts`, and it runs on the Node.js
 * runtime.
 *
 * This is a UX layer only: it redirects people who clearly have no session so
 * they don't stare at a protected page. It is NOT the authorization boundary —
 * the cookie is opaque here, permissions are not consulted, and every handler
 * and page re-checks with `requirePermission()` in `lib/authz.ts`.
 *
 * It matches `/admin/*`, `/api/*`, `/inspect/*`, and `/reports/*` (see
 * `config.matcher`). `/api/auth/*` and `/demo/*` are always allowed through:
 * sign-in must work without a session and the demo reads only the demo
 * database. For matched paths without a session cookie, API requests get a
 * `401` JSON response and page requests are redirected to `/login` with a
 * `next` parameter preserving the original path and query.
 *
 * @param request Incoming request, used for the path, cookies, and query.
 * @returns `NextResponse.next()`, a `401` JSON response, or a login redirect.
 */
export function proxy(request: NextRequest) {
  // Entra sign-in has to be reachable without a session.
  if (request.nextUrl.pathname.startsWith("/api/auth/")) {
    return NextResponse.next();
  }

  // The demo reads only the demo database, so it needs no account.
  if (
    request.nextUrl.pathname === "/demo" ||
    request.nextUrl.pathname.startsWith("/demo/")
  ) {
    return NextResponse.next();
  }

  const hasSessionCookie = request.cookies.has(SESSION_COOKIE);
  if (hasSessionCookie) return NextResponse.next();

  const { pathname, search } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    // API clients get a status code, not an HTML redirect.
    return NextResponse.json(
      { error: "Sign in to continue." },
      { status: 401 },
    );
  }

  const loginUrl = new URL("/login", appBaseUrl());
  loginUrl.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(loginUrl);
}

/**
 * Routes the proxy runs on. Both listings and their subpaths are included so a
 * nested route cannot slip past the early redirect.
 */
export const config = {
  matcher: [
    "/admin/:path*",
    "/api/:path*",
    "/inspect",
    "/inspect/:path*",
    "/reports",
    "/reports/:path*",
  ],
};
