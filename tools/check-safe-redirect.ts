/**
 * `?next=` must never leave the site.
 *
 *   pnpm tsx tools/check-safe-redirect.ts
 *
 * The attacks below all start with "/", which is why a prefix check is not
 * enough: the URL parser treats a backslash as a slash, so `/\evil.com`
 * becomes `https://evil.com/` once resolved.
 */
import { appBaseUrl } from "../lib/base-url";
import { safeInternalPath } from "../lib/safe-redirect";

const base = appBaseUrl();
const baseOrigin = new URL(base).origin;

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

const legit = [
  "/",
  "/inspect?door=D114",
  "/admin/users",
  "/reports/doors/abc?from=2026-11-01&to=2026-11-18",
];

let failures = 0;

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
