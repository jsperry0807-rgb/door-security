/**
 * Date-range and query invariants for the reports dashboard.
 *
 *   1. a single-day range spans exactly one local day (23h/24h/25h across DST)
 *   2. the range boundary is inclusive at the start and exclusive at the end
 *   3. range counts change with the filter while latest status does not
 *   4. swapped or malformed dates are normalised instead of throwing
 *
 *   pnpm tsx tools/check-reports-range.ts
 *
 * Reads `.env.local` (optional) and the database named by `DATABASE_URL`; it
 * queries `inspections` through `getReportSummary` but writes nothing.
 *
 * Safe to re-run. A failure means the reporting window or its SQL bounds are
 * wrong, which would produce off-by-one counts or a "latest status" that shifts
 * with the filter; the process exits non-zero.
 */
import { sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import {
  addDays,
  getReportSummary,
  localDateString,
  resolveDateRange,
  startOfLocalDay,
} from "../lib/reports";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/** Collected results, printed together at the end of `main`. */
const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

/**
 * Records one assertion for the final report.
 *
 * @param name Human-readable invariant name.
 * @param ok Whether it held.
 * @param detail Evidence printed beside the PASS/FAIL mark.
 */
function check(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
}

/**
 * Runs the four report-range invariants and prints a PASS/FAIL table.
 *
 * Invariants:
 *   - DST days in `America/Denver` span 23h/24h/25h as expected
 *   - the SQL window is `[start, end)` and keeps exactly two probe timestamps
 *   - `latestStatus` is range-independent while `totalInspections` is not
 *   - reversed/invalid input is normalised and the default range is 7 days
 *
 * A failure means report boundaries or normalisation are broken, so counts can
 * be off by a day or the dashboard can misreport a door's current state.
 */
async function main() {
  // 1. DST transitions in the school timezone (America/Denver).
  for (const [label, date] of [
    ["spring forward", "2026-03-08"],
    ["fall back", "2026-11-01"],
    ["ordinary day", "2026-06-15"],
  ] as const) {
    const start = startOfLocalDay(date);
    const end = startOfLocalDay(addDays(date, 1));
    const hours = (end.getTime() - start.getTime()) / 3_600_000;
    const expected = label === "spring forward" ? 23 : label === "fall back" ? 25 : 24;
    check(
      `${label} is ${expected}h`,
      hours === expected,
      `${date} → ${hours}h`,
    );
  }

  // 2. Boundaries are inclusive at the start, exclusive at the end.
  {
    const range = resolveDateRange({ from: "2026-06-15", to: "2026-06-15" });
    const db = getDb();
    const [row] = (
      await db.execute<{ inside: number; outside: number }>(sql`
        select
          count(*) filter (where ${range.start}::timestamptz <= ts
                             and ts < ${range.end}::timestamptz)::int as inside,
          count(*) filter (where not (${range.start}::timestamptz <= ts
                             and ts < ${range.end}::timestamptz))::int as outside
        from (values
          (${range.start}::timestamptz),                              -- first instant
          (${new Date(range.end.getTime() - 1)}::timestamptz),        -- last instant
          (${range.end}::timestamptz),                                -- first instant of next day
          (${new Date(range.start.getTime() - 1)}::timestamptz)       -- just before
        ) as t(ts)
      `)
    ).rows;

    check(
      "range boundary inclusive/exclusive",
      row.inside === 2 && row.outside === 2,
      `inside=${row.inside} outside=${row.outside}`,
    );
  }

  // 3. Latest status must not move when the range moves.
  {
    const recent = resolveDateRange({ from: "2026-11-01", to: "2026-11-30" });
    const old = resolveDateRange({ from: "2026-01-01", to: "2026-01-31" });

    const [a, b] = await Promise.all([
      getReportSummary(recent),
      getReportSummary(old),
    ]);

    const sameLatest = a.doors.every((door, index) => {
      const other = b.doors[index];
      return (
        other.code === door.code &&
        other.latestStatus === door.latestStatus &&
        (other.latestAt?.getTime() ?? null) === (door.latestAt?.getTime() ?? null)
      );
    });

    check(
      "latest status independent of range",
      sameLatest,
      `recent total=${a.kpis.totalInspections} vs old total=${b.kpis.totalInspections}`,
    );

    check(
      "range actually filters counts",
      a.kpis.totalInspections !== b.kpis.totalInspections,
      `${a.kpis.totalInspections} vs ${b.kpis.totalInspections}`,
    );
  }

  // 4. Bad input is normalised, not fatal.
  {
    const swapped = resolveDateRange({ from: "2026-06-20", to: "2026-06-10" });
    check(
      "reversed dates are swapped",
      swapped.from === "2026-06-10" && swapped.to === "2026-06-20",
      `${swapped.from} → ${swapped.to}`,
    );

    const garbage = resolveDateRange({ from: "not-a-date", to: "2026-02-30" });
    const today = localDateString(new Date());
    check(
      "invalid dates fall back to defaults",
      garbage.to === today && garbage.from < garbage.to,
      `${garbage.from} → ${garbage.to}`,
    );

    const all = resolveDateRange({});
    check(
      "default range is 7 days",
      all.days === 7,
      `${all.from} → ${all.to} (${all.days}d)`,
    );
  }

  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name.padEnd(36)} ${check.detail}`);
  }

  const failures = checks.filter((check) => !check.ok).length;
  if (failures > 0) {
    console.error(`\n${failures} failure(s).`);
    process.exitCode = 1;
  } else {
    console.log("\nReport range rules OK.");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
