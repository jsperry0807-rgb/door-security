import { sql } from "drizzle-orm";

import { getDb } from "./db";
import { SCHOOL_TIMEZONE } from "./format";
import type { InspectionStatus } from "../db/schema";

export const DATE_PRESETS = [7, 30, 90] as const;
export const STALE_AFTER_HOURS = Number(process.env.STALE_AFTER_HOURS ?? 24);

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

/** YYYY-MM-DD for an instant, in the school's timezone. */
export function localDateString(instant: Date, timeZone = SCHOOL_TIMEZONE): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(instant);
}

/** Offset of `timeZone` at `instant`, in milliseconds east of UTC. */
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

export function addDays(dateString: string, days: number): string {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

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
 * Boundaries: `start` is inclusive, `end` is exclusive (local midnight after the
 * last day), so a report for "today" includes today and nothing of tomorrow.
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

export type DoorSummary = {
  id: string;
  code: string;
  label: string;
  room: string | null;
  markerX: number | null;
  markerY: number | null;
  /** Inspections inside the selected range. */
  total: number;
  unsecured: number;
  /** Newest inspection overall, independent of the range. */
  latestStatus: InspectionStatus | null;
  latestAt: Date | null;
  /** Latest inspection is older than STALE_AFTER_HOURS (database clock). */
  stale: boolean;
};

export type Kpis = {
  totalInspections: number;
  unsecuredInspections: number;
  unsecuredPct: number;
  doorsUnsecuredNow: number;
  doorsNeverInspected: number;
  doorsStale: number;
  doorsWithRangeData: number;
};

export type ReportSummary = {
  range: DateRange;
  doors: DoorSummary[];
  kpis: Kpis;
};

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

export type DoorReport = {
  door: DoorSummary;
  history: Array<{
    id: string;
    status: InspectionStatus;
    inspectedAt: Date;
    inspector: string;
  }>;
  totalInspectionsAllTime: number;
  page: number;
  pageCount: number;
};

const HISTORY_PAGE_SIZE = 50;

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
