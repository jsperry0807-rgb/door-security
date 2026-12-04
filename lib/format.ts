/**
 * IANA zone used for every user-visible timestamp.
 *
 * Configurable so a deployment in another district needs no code change; falls
 * back to Mountain Time.
 */
export const SCHOOL_TIMEZONE = process.env.SCHOOL_TIMEZONE ?? "America/Denver";

/**
 * Formatter reused across renders, pinned to `SCHOOL_TIMEZONE`.
 *
 * `Intl.DateTimeFormat` construction is relatively expensive; one module-level
 * instance keeps list rendering fast.
 */
const formatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: SCHOOL_TIMEZONE,
});

/**
 * Renders a server timestamp in the school's timezone. Always call this on the
 * server and pass the string down, so client and server never disagree.
 *
 * The zone is fixed at module load, so a browser in another timezone still sees
 * the same wall-clock time as everyone else.
 *
 * @param value - `Date` or ISO string from the database.
 * @returns Medium date plus short time, e.g. "Mar 4, 2026, 8:15 AM".
 */
export function formatInSchoolZone(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return formatter.format(date);
}

/**
 * Joins a building and floor name unless the name already starts with it.
 *
 * `"ECTS Main Hallway"` already names the building, so this avoids the
 * `"ECTS · ECTS …"` duplication. Comparison is case-insensitive.
 *
 * @param building - Building name, e.g. `"ECTS"`.
 * @param name - Floor or hallway name.
 * @returns `name` alone when it already contains the building, else
 *   `"building · name"`.
 */
export function floorLabel(building: string, name: string): string {
  return name.toLowerCase().startsWith(building.toLowerCase())
    ? name
    : `${building} · ${name}`;
}

/**
 * Formats an age as a short "3d ago"-style label.
 *
 * Future timestamps clamp to zero so clock skew never renders "-2s ago". The
 * output stays coarse on purpose: stale banners only need the magnitude.
 *
 * @param value - Timestamp to describe.
 * @param now - Reference time in milliseconds; injectable for tests/SSR.
 * @returns A compact age such as `"12s ago"`, `"4h ago"`, or `"3d ago"`.
 */
export function formatAge(value: Date | string, now = Date.now()): string {
  const date = value instanceof Date ? value : new Date(value);
  const seconds = Math.max(0, Math.round((now - date.getTime()) / 1000));

  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
