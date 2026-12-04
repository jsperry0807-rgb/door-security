/**
 * `?next=` must never leave the site.
 *
 *   pnpm tsx tools/check-safe-redirect.ts
 *
 * The attacks below all start with "/", which is why a prefix check is not
 * enough: the URL parser treats a backslash as a slash, so `/\evil.com`
 * becomes `https://evil.com/` once resolved.
 *
 * No database or server is needed. Reads `APP_BASE_URL` (via `appBaseUrl()`) to
 * learn this site's origin; writes nothing.
 *
 * Safe to re-run. A failure means `safeInternalPath` let an off-site redirect
 * through, which would turn `?next=` into an open-redirect vulnerability; the
 * process exits non-zero so CI catches it.
 */
import { appBaseUrl } from "../lib/base-url";
import { safeInternalPath } from "../lib/safe-redirect";

/** This site's absolute base URL and origin, used to resolve `?next=` targets. */
const base = appBaseUrl();
const baseOrigin = new URL(base).origin;

/**
 * Redirect payloads that must all be normalised to `/`.
 *
 * Each entry is an attempt to escape the origin through parser quirks
 * (backslashes, leading double slashes, absolute URLs, `javascript:`).
 */
const attacks = [
  "//evil.com",
  "/\\evil.com",
  "/\\\\evil.com",
  "/\\/evil.com",
  "///evil.com",
  "https://evil.com",
  "javascript:alert(1)",
  "//evil.com/%2e%2e",
];

/**
 * Same-origin paths that must be returned unchanged (not collapsed to `/`).
 *
 * Verifies the sanitiser does not over-reject legitimate in-app destinations.
 */
const legit = [
  "/",
  "/inspect?door=D114",
  "/admin/users",
  "/reports/doors/abc?from=2026-11-01&to=2026-11-18",
];

/** Running count of failed assertions; sets the exit code at the end. */
let failures = 0;

/**
 * Prints one PASS/FAIL line and tallies failures.
 *
 * @param label Short description or the input being tested.
 * @param ok Whether the invariant held.
 * @param detail Rendered result, shown after the label.
 */
function check(label: string, ok: boolean, detail: string) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label.padEnd(34)} ${detail}`);
  if (!ok) failures += 1;
}

for (const attack of attacks) {
  const result = safeInternalPath(attack);
  check(
    JSON.stringify(attack),
    result === "/",
    `-> ${JSON.stringify(result)}`,
  );
}

for (const path of legit) {
  const result = safeInternalPath(path);
  const resolved = new URL(result, base);
  check(
    JSON.stringify(path),
    resolved.origin === baseOrigin && result === path,
    `-> ${JSON.stringify(result)}`,
  );
}

// Anything accepted must resolve to this origin, whatever the input.
for (const input of [...attacks, ...legit, "", "relative", "/%2f%2fevil.com"]) {
  const result = safeInternalPath(input);
  const resolved = new URL(result, base);
  check(
    `origin guard ${JSON.stringify(input)}`,
    resolved.origin === baseOrigin && result.startsWith("/"),
    `-> ${resolved.origin}`,
  );
}

console.log(failures === 0 ? "\nAll redirect checks passed." : `\n${failures} failure(s).`);
process.exitCode = failures === 0 ? 0 : 1;
