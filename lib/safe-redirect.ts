import { appBaseUrl } from "./base-url";

/**
 * Accept only paths that stay on this site.
 *
 * The obvious check — `value.startsWith("/") && !value.startsWith("//")` — is
 * not enough: the URL parser treats a backslash as a slash, so `/\evil.com`
 * resolves to `https://evil.com/`. Resolving against the public origin and
 * comparing origins is the only reliable test.
 *
 * Used for `?next=` on sign-in, which is a textbook phishing vector: an attacker
 * sends a link to the real login page and the user lands on their site after
 * authenticating.
 *
 * @param value - Untrusted candidate, usually a `?next=` query parameter.
 * @param fallback - Path returned when `value` is missing or unsafe.
 * @returns A same-origin path including query and hash, or `fallback`.
 */
export function safeInternalPath(
  value: unknown,
  fallback = "/",
): string {
  if (typeof value !== "string" || value.length === 0 || !value.startsWith("/")) {
    return fallback;
  }

  try {
    const base = appBaseUrl();
    const resolved = new URL(value, base);
    const baseOrigin = new URL(base).origin;

    if (resolved.origin !== baseOrigin) return fallback;

    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return fallback;
  }
}
