/**
 * Next.js configuration for the Door Security app.
 *
 * This file is intentionally small: the interesting behavior lives in the
 * `headers()` hook, which returns per-route response headers.
 *
 * Notable settings:
 * - `cacheComponents` turns on component/function-level caching via the
 *   `"use cache"` directive, so a route can mix a static shell with dynamic,
 *   streamed content.
 * - `partialPrefetching` makes `<Link>` prefetch a per-route App Shell instead
 *   of the full page; it only applies when `cacheComponents` is enabled.
 * - `headers()` applies a site-wide security bundle (see `securityHeaders`) and
 *   marks operational screens (`/admin`, `/inspect`, `/reports`, `/api`) as
 *   `noindex` so they never land in search results.
 *
 * Headers are applied here rather than in `middleware`/`proxy.ts` so that
 * statically rendered responses get them too.
 */
import type { NextConfig } from "next";

/** True unless the app is built/served in production mode. */
const isDev = process.env.NODE_ENV !== "production";

/**
 * Security headers.
 *
 * The CSP uses 'unsafe-inline' for scripts because Next injects inline bootstrap
 * scripts. Moving to a nonce-based policy requires threading a nonce through
 * `proxy.ts` and every script tag — a worthwhile upgrade, but not one to bolt on
 * without browser tests proving nothing breaks.
 *
 * `frame-ancestors 'none'` plus X-Frame-Options blocks clickjacking of the
 * admin screens; `form-action 'self'` keeps form posts same-origin.
 *
 * `'unsafe-eval'` is added only in development, where React Refresh needs it.
 * `object-src 'none'` disables plugin content (Flash/PDF embeds) entirely, and
 * `base-uri 'self'` stops injected `<base>` tags from rewriting relative URLs.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

/**
 * Response headers applied to every route.
 *
 * The array is spread into `headers()` below. HSTS is only emitted in
 * production: sending it from a plain-HTTP dev server would pin browsers to
 * HTTPS for localhost and break subsequent development sessions.
 */
const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  // Stops browsers from guessing a different MIME type than the one served.
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Camera is allowed for QR scanning; mic and geolocation are not needed.
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(), geolocation=()",
  },
  ...(isDev
    ? []
    : [
        {
          key: "Strict-Transport-Security",
          value: "max-age=31536000; includeSubDomains",
        },
      ]),
];

/**
 * The Next.js config object itself.
 *
 * `headers()` returns four kinds of entries:
 * 1. Every route gets the shared security bundle.
 * 2. Admin, inspection, report, and API routes get `X-Robots-Tag: noindex`.
 * 3. API routes additionally get `Cache-Control: no-store` so responses with
 *    per-user data are never cached by a browser or CDN.
 */
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,

  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        // Admin, inspection, and report screens are operational data, not content.
        source: "/admin/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/inspect/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        source: "/reports/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      {
        // API responses can carry per-user data, so they must not be cached.
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
};

/**
 * Default export consumed by the Next.js CLI (`next dev`, `next build`).
 *
 * Kept as a named `const` above so the object is easy to reference from tests
 * or tooling without duplicating the configuration.
 */
export default nextConfig;
