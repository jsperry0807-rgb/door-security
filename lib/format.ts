export const SCHOOL_TIMEZONE = process.env.SCHOOL_TIMEZONE ?? "America/Denver";

const formatter = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: SCHOOL_TIMEZONE,
});

/**
 * Renders a server timestamp in the school's timezone. Always call this on the
 * server and pass the string down, so client and server never disagree.
 */
export function formatInSchoolZone(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  return formatter.format(date);
}

/** "ECTS Main Hallway" already names the building; avoid "ECTS · ECTS …". */
export function floorLabel(building: string, name: string): string {
  return name.toLowerCase().startsWith(building.toLowerCase())
    ? name
    : `${building} · ${name}`;
}

/** "3 days ago" style age, for stale/last-seen labels. */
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
