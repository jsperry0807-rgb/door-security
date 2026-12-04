/**
 * The public origin used for links and QR codes.
 *
 * Resolution order:
 *
 * 1. `APP_BASE_URL` — explicit, wins everywhere. Set it when the app is served
 *    from a custom domain, because QR labels encode this value and a Railway
 *    generated hostname would be wrong for a school's vanity domain.
 * 2. `RAILWAY_PUBLIC_DOMAIN` — injected by Railway when the service has a
 *    public domain. This makes a fresh deployment work without hand-copying the
 *    generated hostname into a variable.
 * 3. `http://localhost:3000` — local development.
 *
 * Resolved per call rather than at module load so the value comes from the
 * running process (and `next build` never needs it).
 *
 * @returns The public origin with no trailing slash.
 */
export function appBaseUrl(): string {
  const explicit = process.env.APP_BASE_URL?.trim();
  if (explicit) return stripTrailingSlash(explicit);

  const railwayDomain = process.env.RAILWAY_PUBLIC_DOMAIN?.trim();
  if (railwayDomain) {
    const withScheme = /^https?:\/\//i.test(railwayDomain)
      ? railwayDomain
      : `https://${railwayDomain}`;
    return stripTrailingSlash(withScheme);
  }

  // localhost is right in development and wrong in production. The container
  // entrypoint refuses to start a web server without an origin, so reaching
  // this in production means the environment was bypassed (SKIP_PREFLIGHT) or a
  // service is running without its variables.
  if (process.env.NODE_ENV === "production" && !warnedAboutMissingOrigin) {
    warnedAboutMissingOrigin = true;
    console.error(
      "[base-url] neither APP_BASE_URL nor RAILWAY_PUBLIC_DOMAIN is set; links and redirects will use http://localhost:3000",
    );
  }

  return "http://localhost:3000";
}

/**
 * Ensures the missing-origin warning is logged at most once per process, so a
 * misconfigured deployment does not flood the logs on every request.
 */
let warnedAboutMissingOrigin = false;

/**
 * Removes trailing slashes so joining paths never produces `//`.
 *
 * @param value - Origin or URL.
 */
function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
