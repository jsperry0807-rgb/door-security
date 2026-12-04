import { sql } from "drizzle-orm";

import { getDb } from "./db";
import { SCHOOL_TIMEZONE } from "./format";
import type { InspectionStatus } from "../db/schema";

/**
 * Selectable look-back windows, in days, offered by the report UI.
 *
 * The first entry (7) is also the default range length in `resolveDateRange`.
 */
export const DATE_PRESETS = [7, 30, 90] as const;

/**
 * Age after which a door's latest inspection is considered stale.
 *
 * Read from `STALE_AFTER_HOURS` at module load; staleness itself is computed
 * against the database clock, never the app server's.
 */
export const STALE_AFTER_HOURS = Number(process.env.STALE_AFTER_HOURS ?? 24);

/**
 * A resolved, canonical date range plus its UTC boundaries.
 *
 * `from`/`to` are inclusive local dates, while `start` is inclusive and `end`
 * exclusive, so half-open comparisons (`>= start and < end`) stay correct even
 * across a DST change.
 */
export type DateRange = {
  /** Inclusive local start date, YYYY-MM-DD. */
  from: string;
  /** Inclusive local end date, YYYY-MM-DD. */
  to: string;
  /** Today's local date, so callers never need `new Date()` during render. */
  today: string;
  /** UTC instant of local midnight on `from`. */
  start: Date;
  /** UTC instant of local midnight the day after `to` (exclusive). */
  end: Date;
  days: number;
};

/**
 * YYYY-MM-DD for an instant, in the school's timezone.
 *
 * Uses the `en-CA` locale, whose numeric date order is already ISO-like.
 *
 * @param instant - Moment to format.
 * @param timeZone - IANA zone; defaults to the school's.
 * @returns Calendar date as `YYYY-MM-DD`.
 */
export function localDateString(instant: Date, timeZone = SCHOOL_TIMEZONE): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/**
 * Offset of `timeZone` at `instant`, in milliseconds east of UTC.
 *
 * Reads the wall-clock fields `Intl` reports for the zone, reinterprets them as
 * UTC, and subtracts the true instant. This respects DST rules without pulling
 * in a timezone library.
 *
 * @param instant - The moment whose offset is needed.
 * @param timeZone - IANA zone name.
 * @returns Offset in ms; negative west of UTC.
 */
function tzOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(instant);

  const lookup = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");

  const asUtc = Date.UTC(
    lookup("year"),
    lookup("month") - 1,
    lookup("day"),
    lookup("hour") % 24,
    lookup("minute"),
    lookup("second"),
  );

  return asUtc - instant.getTime();
}

/**
 * Local midnight → UTC instant. Solved twice so that a DST transition between
 * the guess and the answer still lands on the right wall-clock midnight.
 *
 * @param dateString - Local date, `YYYY-MM-DD`.
 * @param timeZone - IANA zone; defaults to the school's.
 * @returns UTC `Date` for 00:00 local time on that date.
 */
export function startOfLocalDay(
  dateString: string,
  timeZone = SCHOOL_TIMEZONE,
): Date {
  const guess = new Date(`${dateString}T00:00:00.000Z`);
  const first = guess.getTime() - tzOffsetMs(guess, timeZone);
  const second = guess.getTime() - tzOffsetMs(new Date(first), timeZone);
  return new Date(second);
}

/**
 * Adds (or subtracts) whole days to a `YYYY-MM-DD` string.
 *
 * Arithmetic happens in UTC so a DST change cannot drop or repeat a day; the
 * result keeps the same calendar format.
 *
 * @param dateString - Starting local date.
 * @param days - Signed day offset.
 * @returns The shifted date as `YYYY-MM-DD`.
 */
export function addDays(dateString: string, days: number): string {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/** Strict shape check for `YYYY-MM-DD`; calendar validity is checked separately. */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns true when `value` is a real calendar date in `YYYY-MM-DD` form.
 *
 * Impossible dates like `2026-02-30` are rejected by round-tripping through
 * `Date` and comparing the fields back.
 *
 * @param value - Candidate date string.
 */
function isValidDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/**
 * Turns request parameters into one canonical range. Every query and the CSV
 * export go through this, so a date filter can never mean two different things.
 *
 * Invalid or missing inputs fall back to the default window ending today, and
 * reversed input (`from > to`) is swapped rather than rejected. Boundaries:
 * `start` is inclusive, `end` is exclusive (local midnight after the last day),
 * so a report for "today" includes today and nothing of tomorrow.
 *
 * @param params - Raw `from`/`to` strings from the URL; either may be invalid.
 * @param now - Reference instant; injectable so render code stays pure.
 * @returns Canonical dates plus their UTC bounds and inclusive day count.
 */
export function resolveDateRange(
  params: { from?: string; to?: string },
  now: Date = new Date(),
): DateRange {
  const today = localDateString(now);
  const defaultFrom = addDays(today, -(DATE_PRESETS[0] - 1));

  let from =
    params.from && isValidDate(params.from) ? params.from : defaultFrom;
  let to = params.to && isValidDate(params.to) ? params.to : today;

  if (from > to) {
    [from, to] = [to, from];
  }

  const end = startOfLocalDay(addDays(to, 1));
  const start = startOfLocalDay(from);

  const days =
    Math.round((end.getTime() - start.getTime()) / 86_400_000) || 1;

  return { from, to, today, start, end, days };
}

/**
 * Per-door aggregate for the selected range plus its all-time latest status.
 *
 * `total`/`unsecured` are range-scoped; `latestStatus`/`latestAt`/`stale` ignore
 * the range so a door's "current state" does not change when the filter does.
 */
export type DoorSummary = {
  id: string;
  code: string;
  label: string;
  room: string | null;
  markerX: number | null;
  markerY: number | null;
  /** Inspections inside the selected range. */
  total: number;
  /** Range inspections whose status is `not_secured`. */
  unsecured: number;
  /** Newest inspection overall, independent of the range. */
  latestStatus: InspectionStatus | null;
  latestAt: Date | null;
  /** Latest inspection is older than STALE_AFTER_HOURS (database clock). */
  stale: boolean;
};

/**
 * Roll-up metrics shown above the report table.
 *
 * Percentages are rounded to one decimal; counts are plain integers.
 */
export type Kpis = {
  /** All inspections across active doors inside the range. */
  totalInspections: number;
  /** Subset of `totalInspections` with status `not_secured`. */
  unsecuredInspections: number;
  /** `unsecuredInspections / totalInspections` as a percentage, one decimal. */
  unsecuredPct: number;
  /** Doors whose latest inspection (all time) is `not_secured`. */
  doorsUnsecuredNow: number;
  /** Doors with no inspection ever. */
  doorsNeverInspected: number;
  /** Doors whose latest inspection is older than the stale threshold. */
  doorsStale: number;
  /** Doors with at least one inspection inside the range. */
  doorsWithRangeData: number;
};

/**
 * Everything a report page needs: the resolved range, per-door rows, and KPIs.
 */
export type ReportSummary = {
  range: DateRange;
  doors: DoorSummary[];
  kpis: Kpis;
};

/**
 * Raw row shape returned by the aggregate SQL before camel-casing.
 *
 * Aliases stay snake_case to match the query text; `as_of` is the database clock
 * captured in the same statement as the aggregates.
 */
type SummaryRow = {
  id: string;
  code: string;
  label: string;
  room: string | null;
  marker_x: number | null;
  marker_y: number | null;
  total: number;
  unsecured: number;
  latest_status: InspectionStatus | null;
  latest_at: Date | null;
  /** Database clock, so staleness never depends on the app server's clock. */
  as_of: Date;
};

/**
 * Maps a raw aggregate row to `DoorSummary` and evaluates staleness.
 *
 * Staleness uses `as_of` from the database so a skewed app clock cannot mark
 * every door stale (or none). A door with no inspections is never stale; it is
 * reported through `doorsNeverInspected` instead.
 *
 * @param row - Raw row from `getReportSummary` or `getDoorReport`.
 */
function toDoorSummary(row: SummaryRow): DoorSummary {
  const latestAt = row.latest_at ? new Date(row.latest_at) : null;
  const asOf = new Date(row.as_of).getTime();

  return {
    id: row.id,
    code: row.code,
    label: row.label,
    room: row.room,
    markerX: row.marker_x,
    markerY: row.marker_y,
    total: row.total,
    unsecured: row.unsecured,
    latestStatus: row.latest_status,
    latestAt,
    stale:
      latestAt !== null &&
      asOf - latestAt.getTime() > STALE_AFTER_HOURS * 3_600_000,
  };
}

/**
 * Per-door aggregates for the range plus the newest inspection overall.
 *
 * The two are deliberately different joins: `range_counts` is filtered by the
 * dates, `latest` is not. That is what keeps "latest status" from silently
 * changing when someone picks a different date range.
 *
 * Only active doors are returned. KPIs are derived from the same rows, so the
 * table and the headline numbers can never disagree.
 *
 * @param range - Canonical range from `resolveDateRange`.
 * @param executor - Database or transaction handle; injectable for tests.
 * @returns Per-door summaries (ordered by code) and aggregated KPIs.
 */
export async function getReportSummary(
  range: DateRange,
  executor: { execute: ReturnType<typeof getDb>["execute"] } = getDb(),
): Promise<ReportSummary> {
  const result = await executor.execute<SummaryRow>(sql`
    select
      d.id,
      d.code,
      d.label,
      d.room,
      d.marker_x,
      d.marker_y,
      coalesce(rc.total, 0)::int as total,
      coalesce(rc.unsecured, 0)::int as unsecured,
      l.status as latest_status,
      l.inspected_at as latest_at,
      now() as as_of
    from doors d
    left join (
      select door_id,
             count(*)::int as total,
             count(*) filter (where status = 'not_secured')::int as unsecured
      from inspections
      where inspected_at >= ${range.start} and inspected_at < ${range.end}
      group by door_id
    ) rc on rc.door_id = d.id
    left join lateral (
      select i.status, i.inspected_at
      from inspections i
      where i.door_id = d.id
      order by i.inspected_at desc
      limit 1
    ) l on true
    where d.is_active
    order by d.code
  `);

  const doors: DoorSummary[] = result.rows.map(toDoorSummary);

  const totalInspections = doors.reduce((sum, door) => sum + door.total, 0);
  const unsecuredInspections = doors.reduce((sum, door) => sum + door.unsecured, 0);

  const kpis: Kpis = {
    totalInspections,
    unsecuredInspections,
    unsecuredPct:
      totalInspections === 0
        ? 0
        : Math.round((unsecuredInspections / totalInspections) * 1000) / 10,
    doorsUnsecuredNow: doors.filter((door) => door.latestStatus === "not_secured")
      .length,
    doorsNeverInspected: doors.filter((door) => door.latestAt === null).length,
    doorsStale: doors.filter((door) => door.stale).length,
    doorsWithRangeData: doors.filter((door) => door.total > 0).length,
  };

  return { range, doors, kpis };
}

/**
 * One door's detail report: summary, paged history, and all-time count.
 */
export type DoorReport = {
  door: DoorSummary;
  history: Array<{
    id: string;
    status: InspectionStatus;
    inspectedAt: Date;
    inspector: string;
  }>;
  /** Every inspection for the door, regardless of the selected range. */
  totalInspectionsAllTime: number;
  /** Clamped 1-based page number that was actually served. */
  page: number;
  pageCount: number;
};

/** Inspections shown per page in a door's history table. */
const HISTORY_PAGE_SIZE = 50;

/**
 * Builds the per-door report page, including paged inspection history.
 *
 * A door with no inspections still returns a summary with zero counts. The
 * requested `page` is clamped into `[1, pageCount]`, so a stale link cannot
 * produce an empty table. History is ordered newest-first and is not restricted
 * to the report range, matching the all-time latest status.
 *
 * @param doorId - Door to report on.
 * @param range - Canonical range for the summary counts.
 * @param page - 1-based history page; clamped to valid bounds.
 * @returns The report, or null when the door does not exist.
 */
export async function getDoorReport(
  doorId: string,
  range: DateRange,
  page = 1,
): Promise<DoorReport | null> {
  const db = getDb();

  const summary = await db.execute<SummaryRow>(sql`
    select
      d.id, d.code, d.label, d.room, d.marker_x, d.marker_y,
      coalesce(rc.total, 0)::int as total,
      coalesce(rc.unsecured, 0)::int as unsecured,
      l.status as latest_status,
      l.inspected_at as latest_at,
      now() as as_of
    from doors d
    left join (
      select door_id,
             count(*)::int as total,
             count(*) filter (where status = 'not_secured')::int as unsecured
      from inspections
      where inspected_at >= ${range.start} and inspected_at < ${range.end}
      group by door_id
    ) rc on rc.door_id = d.id
    left join lateral (
      select i.status, i.inspected_at
      from inspections i
      where i.door_id = d.id
      order by i.inspected_at desc
      limit 1
    ) l on true
    where d.id = ${doorId}
  `);

  const row = summary.rows[0];
  if (!row) return null;

  const [counts] = (
    await db.execute<{ count: number }>(
      sql`select count(*)::int as count from inspections where door_id = ${doorId}`,
    )
  ).rows;

  const totalPages = Math.max(1, Math.ceil(counts.count / HISTORY_PAGE_SIZE));
  const safePage = Math.min(Math.max(1, page), totalPages);

  const history = (
    await db.execute<{
      id: string;
      status: InspectionStatus;
      inspected_at: Date;
      inspector: string;
    }>(sql`
      select i.id, i.status, i.inspected_at, u.display_name as inspector
      from inspections i
      join users u on u.id = i.user_id
      where i.door_id = ${doorId}
      order by i.inspected_at desc
      limit ${HISTORY_PAGE_SIZE}
      offset ${(safePage - 1) * HISTORY_PAGE_SIZE}
    `)
  ).rows;

  return {
    door: toDoorSummary(row),
    history: history.map((entry) => ({
      id: entry.id,
      status: entry.status,
      inspectedAt: new Date(entry.inspected_at),
      inspector: entry.inspector,
    })),
    totalInspectionsAllTime: counts.count,
    page: safePage,
    pageCount: totalPages,
  };
}
