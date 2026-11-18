/**
 * Validate the time configuration before the container serves traffic.
 *
 * Both values fail badly and quietly at runtime:
 *   SCHOOL_TIMEZONE    an invalid IANA name makes `Intl.DateTimeFormat` throw,
 *                      so every report page 500s on first render.
 *   STALE_AFTER_HOURS  a non-numeric value becomes NaN, so no door is ever
 *                      marked stale (`age > NaN` is always false).
 *
 * Run from docker-entrypoint.sh:
 *
 *   node scripts/check-env.mjs
 *
 * Exits 0 when the configuration is usable (defaults are applied for unset
 * variables, matching lib/format.ts and lib/reports.ts), 1 with a FATAL message
 * otherwise. Node built-ins only: this runs in the production image.
 */

const DEFAULT_TIMEZONE = "America/Denver";
const DEFAULT_STALE_AFTER_HOURS = "24";

/**
 * `Intl` accepts these as valid zones, but they are fixed offsets with no
 * daylight saving: a school on `EST` would be an hour off from March to
 * November. Region/city names (`America/New_York`) carry the DST rules.
 */
const FIXED_OFFSET_ABBREVIATIONS = new Set([
  "EST",
  "EDT",
  "CST",
  "CDT",
  "MST",
  "MDT",
  "PST",
  "PDT",
  "AKST",
  "AKDT",
  "HST",
  "HAST",
  "HADT",
  "AST",
  "ADT",
  "NST",
  "NDT",
]);

// Set-but-empty is not the same as unset: `process.env.X ?? fallback` keeps "",
// which is exactly the broken value we want to refuse. Only `undefined` is
// treated as "use the default".
const rawTimeZone = process.env.SCHOOL_TIMEZONE;
const rawStaleAfterHours = process.env.STALE_AFTER_HOURS;

const timeZone = rawTimeZone === undefined ? DEFAULT_TIMEZONE : rawTimeZone;
const staleAfterHours =
  rawStaleAfterHours === undefined ? DEFAULT_STALE_AFTER_HOURS : rawStaleAfterHours;

let ok = true;

if (rawTimeZone === undefined) {
  console.log(
    `preflight: SCHOOL_TIMEZONE is not set; using ${DEFAULT_TIMEZONE}.`,
  );
} else if (rawTimeZone !== rawTimeZone.trim()) {
  console.error(
    `FATAL: SCHOOL_TIMEZONE="${rawTimeZone}" has leading or trailing whitespace (it would be a different zone name).`,
  );
  ok = false;
} else if (FIXED_OFFSET_ABBREVIATIONS.has(rawTimeZone.toUpperCase())) {
  console.error(
    `FATAL: SCHOOL_TIMEZONE="${rawTimeZone}" is a fixed-offset abbreviation and ignores daylight saving; use a region/city zone such as America/New_York.`,
  );
  ok = false;
} else {
  try {
    // Resolving the formatter is the validation: the runtime rejects unknown
    // zones with a RangeError, which is the same failure the app would hit.
    new Intl.DateTimeFormat("en-US", { timeZone: rawTimeZone });
  } catch {
    console.error(
      `FATAL: SCHOOL_TIMEZONE="${rawTimeZone}" is not a valid IANA timezone (for example America/New_York).`,
    );
    ok = false;
  }
}

if (rawStaleAfterHours === undefined) {
  // Defaulted in lib/reports.ts; nothing to validate.
} else if (!/^\d+(\.\d+)?$/.test(rawStaleAfterHours) || Number(rawStaleAfterHours) <= 0) {
  console.error(
    `FATAL: STALE_AFTER_HOURS="${rawStaleAfterHours}" is not a positive number of hours (for example 24).`,
  );
  ok = false;
}

/**
 * Azure client secrets are ~40 characters containing `~` and `.`. A GUID in
 * this variable is the *Secret ID*, shown next to the Value in the portal; it
 * authenticates nothing and produces AADSTS7000215.
 */
const GUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const entraSecret = process.env.ENTRA_CLIENT_SECRET;

if (entraSecret) {
  if (GUID.test(entraSecret.trim())) {
    console.warn(
      "WARN: ENTRA_CLIENT_SECRET looks like a client-secret ID (GUID), not the secret Value. Sign-in will fail with AADSTS7000215 until it is replaced.",
    );
  }

  if (entraSecret !== entraSecret.trim()) {
    console.warn(
      "WARN: ENTRA_CLIENT_SECRET has leading or trailing whitespace; Microsoft will reject it.",
    );
  }
}

if (!ok) {
  process.exit(1);
}

console.log(
  `preflight: time configuration ok (SCHOOL_TIMEZONE=${timeZone}, STALE_AFTER_HOURS=${staleAfterHours})`,
);
