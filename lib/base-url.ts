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

  return "http://localhost:3000";
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}
