import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  Download,
  ShieldAlert,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DateRangeForm } from "@/components/reports/date-range-form";
import { ReportMap } from "@/components/reports/report-map";
import { getDb } from "@/lib/db";
import { formatAge, formatInSchoolZone } from "@/lib/format";
import {
  STALE_AFTER_HOURS,
  getReportSummary,
  resolveDateRange,
  type DateRange,
  type DoorSummary,
} from "@/lib/reports";
import { getSessionUser } from "@/lib/session";
import { floors } from "@/db/schema";

/** Browser title for the `/reports` dashboard. */
export const metadata = { title: "Reports" };

/** Columns the reports table can be sorted by. */
type SortKey = "code" | "unsecured" | "pct" | "latest";

/** Human labels for the sortable table headers. */
const SORT_LABELS: Record<SortKey, string> = {
  code: "Door",
  unsecured: "Unsecured",
  pct: "Rate",
  latest: "Status",
};

/**
 * Unsecured share of a door's inspections, rounded to one decimal place.
 *
 * @param unsecured - Count of `not_secured` inspections in the range.
 * @param total - Total inspections for the door in the range.
 * @returns The percentage, or `0` when there are no inspections.
 */
function percent(unsecured: number, total: number): number {
  return total === 0 ? 0 : Math.round((unsecured / total) * 1000) / 10;
}

/**
 * Whether a door's newest inspection falls outside the selected date range.
 *
 * The dashboard always reports the newest status overall, so this flag only
 * annotates that the status predates (or postdates) the range being counted.
 *
 * @param latestAt - Timestamp of the door's newest inspection, if any.
 * @param range - Inclusive-start, exclusive-end range in school time.
 * @returns `true` when a timestamp exists and lies outside `range`.
 */
function outsideRange(latestAt: Date | null, range: DateRange): boolean {
  if (!latestAt) return false;
  return latestAt < range.start || latestAt >= range.end;
}

/**
 * Build a `/reports` URL that keeps the current range and merges overrides.
 *
 * @param range - Active date range; always serialized as `from` and `to`.
 * @param overrides - Optional `sort`, `dir`, and `status` values; falsy values
 *   are omitted so they fall back to the page defaults.
 * @returns A relative URL suitable for `Link href`.
 */
function buildHref(
  range: DateRange,
  overrides: Partial<{ sort: SortKey; dir: "asc" | "desc"; status: string }>,
): string {
  const params = new URLSearchParams({ from: range.from, to: range.to });
  for (const [key, value] of Object.entries(overrides)) {
    if (value) params.set(key, String(value));
  }
  return `/reports?${params.toString()}`;
}

/**
 * Authorized body of the reports dashboard.
 *
 * Redirects anonymous visitors to `/login?next=/reports` and renders an
 * in-page denial card for accounts without `reports:read` (the CSV link is
 * additionally gated on `reports:export`). Reads `from`, `to`, `sort`, `dir`,
 * and `status` from `searchParams`; `resolveDateRange` supplies defaults and
 * validates the dates. Data comes from `getReportSummary` plus the first floor
 * row, fetched in parallel — the summary drives the KPIs, the unsecured map,
 * and the sortable/filterable door table.
 *
 * **Props:**
 * - `searchParams` — Promise of the dashboard query params.
 * @returns The KPI grid, map card, and door table, or a denial card.
 */
async function ReportsContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login?next=/reports");
  }

  if (!user.permissions.includes("reports:read")) {
    return (
      <Card role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            Not permitted to view reports
          </CardTitle>
          <CardDescription>
            {user.displayName}, your account does not include{" "}
            <code>reports:read</code>. Submitting inspections does not grant
            reporting access; an administrator can add the permission.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <Link href="/">Back to status page</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const params = await searchParams;
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;

  const range = resolveDateRange({
    from: first(params.from),
    to: first(params.to),
  });

  const sort = (["code", "unsecured", "pct", "latest"] as const).includes(
    first(params.sort) as SortKey,
  )
    ? ((first(params.sort) as SortKey) ?? "code")
    : "code";
  const dir = first(params.dir) === "desc" ? "desc" : "asc";
  const statusFilter = first(params.status) ?? "all";

  const [summary, floor] = await Promise.all([
    getReportSummary(range),
    getDb()
      .select()
      .from(floors)
      .limit(1)
      .then((rows) => rows[0]),
  ]);

  let rows: DoorSummary[] = summary.doors;

  if (statusFilter === "unsecured") {
    rows = rows.filter((door) => door.latestStatus === "not_secured");
  } else if (statusFilter === "never") {
    rows = rows.filter((door) => door.latestAt === null);
  } else if (statusFilter === "unsecured-in-range") {
    rows = rows.filter((door) => door.unsecured > 0);
  }

  const sorted = [...rows].sort((a, b) => {
    const factor = dir === "asc" ? 1 : -1;
    switch (sort) {
      case "unsecured":
        return (a.unsecured - b.unsecured) * factor;
      case "pct":
        return (percent(a.unsecured, a.total) - percent(b.unsecured, b.total)) * factor;
      case "latest": {
        const aTime = a.latestAt?.getTime() ?? 0;
        const bTime = b.latestAt?.getTime() ?? 0;
        return (aTime - bTime) * factor;
      }
      default:
        return a.code.localeCompare(b.code) * factor;
    }
  });

  const canExport = user.permissions.includes("reports:export");
  const exportHref = `/api/reports/export?from=${range.from}&to=${range.to}`;

  const kpis = summary.kpis;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            Door security reports
          </h1>
          <p className="text-sm text-muted-foreground">
            Counts cover {range.from} → {range.to}. Latest status always reflects
            the newest inspection overall, even when it falls outside this
            range.
          </p>
        </div>
        {canExport ? (
          <Button asChild variant="outline" size="sm">
            <a href={exportHref}>
              <Download className="size-4" aria-hidden />
              Export CSV
            </a>
          </Button>
        ) : null}
      </header>

      <DateRangeForm range={range} basePath="/reports" />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi
          label="Inspections in range"
          value={kpis.totalInspections.toLocaleString()}
          hint={`${kpis.doorsWithRangeData} door${kpis.doorsWithRangeData === 1 ? "" : "s"} reported`}
        />
        <Kpi
          label="Unsecured reports"
          value={kpis.unsecuredInspections.toLocaleString()}
          hint={`${kpis.unsecuredPct}% of inspections in range`}
          tone="alert"
        />
        <Kpi
          label="Doors unsecured now"
          value={String(kpis.doorsUnsecuredNow)}
          hint="Based on each door's newest inspection"
          tone={kpis.doorsUnsecuredNow > 0 ? "alert" : "ok"}
        />
        <Kpi
          label="Needs attention"
          value={`${kpis.doorsNeverInspected} never · ${kpis.doorsStale} stale`}
          hint={`Stale means no report for over ${STALE_AFTER_HOURS}h`}
        />
      </div>

      {floor ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Unsecured reports by door</CardTitle>
            <CardDescription>
              Numbers are unsecured reports inside the selected range. Select a
              marker to open that door&apos;s detail.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ReportMap
              imageSrc={floor.floorplanAssetPath}
              planWidth={floor.planWidth}
              planHeight={floor.planHeight}
              doors={summary.doors.map((door) => ({
                id: door.id,
                code: door.code,
                label: door.label,
                markerX: door.markerX,
                markerY: door.markerY,
                unsecured: door.unsecured,
              }))}
            />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">Doors</CardTitle>
            <CardDescription>
              Raw counts and percentages together, because a heavily inspected
              door can look worse than it is.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-1">
            {[
              { key: "all", label: "All" },
              { key: "unsecured", label: "Unsecured now" },
              { key: "unsecured-in-range", label: "Any unsecured (range)" },
              { key: "never", label: "Never inspected" },
            ].map((option) => (
              <Button
                key={option.key}
                asChild
                size="sm"
                variant={statusFilter === option.key ? "default" : "outline"}
              >
                <Link
                  href={buildHref(range, { sort, dir, status: option.key })}
                >
                  {option.label}
                </Link>
              </Button>
            ))}
          </div>
        </CardHeader>

        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  {(["code", "unsecured", "pct", "latest"] as const).map((key) => {
                    const active = sort === key;
                    const nextDir = active && dir === "asc" ? "desc" : "asc";
                    return (
                      <TableHead key={key} scope="col">
                        <Link
                          href={buildHref(range, {
                            sort: key,
                            dir: nextDir,
                            status: statusFilter,
                          })}
                          className="inline-flex items-center gap-1 hover:underline"
                          aria-sort={
                            active
                              ? dir === "asc"
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                        >
                          {SORT_LABELS[key]}
                          {active ? (
                            dir === "asc" ? (
                              <ArrowUpWideNarrow className="size-3" aria-hidden />
                            ) : (
                              <ArrowDownWideNarrow className="size-3" aria-hidden />
                            )
                          ) : null}
                        </Link>
                      </TableHead>
                    );
                  })}
                  <TableHead scope="col">Last report</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sorted.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-muted-foreground">
                      No doors match this filter.
                    </TableCell>
                  </TableRow>
                ) : (
                  sorted.map((door) => {
                    const rate = percent(door.unsecured, door.total);
                    const latest = door.latestAt;

                    return (
                      <TableRow key={door.id}>
                        <TableCell>
                          <Link
                            href={`/reports/doors/${door.id}?from=${range.from}&to=${range.to}`}
                            className="font-mono font-semibold underline-offset-4 hover:underline"
                          >
                            {door.code}
                          </Link>
                          <div className="text-xs text-muted-foreground">
                            {door.room ? `${door.room} · ` : ""}
                            {door.label}
                          </div>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {door.unsecured}
                          <span className="text-muted-foreground">
                            {" "}
                            / {door.total}
                          </span>
                        </TableCell>
                        <TableCell className="tabular-nums">{rate}%</TableCell>
                        <TableCell>
                          {door.latestStatus ? (
                            <Badge
                              variant={
                                door.latestStatus === "not_secured"
                                  ? "destructive"
                                  : "secondary"
                              }
                            >
                              {door.latestStatus === "not_secured"
                                ? "Not Secured"
                                : "Secured"}
                            </Badge>
                          ) : (
                            <Badge variant="outline">Never inspected</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-xs">
                          {latest ? (
                            <span className="flex flex-col gap-1">
                              <span>{formatInSchoolZone(latest)}</span>
                              <span className="text-muted-foreground">
                                {formatAge(latest)}
                                {door.stale ? " · stale" : ""}
                                {outsideRange(latest, range)
                                  ? " · outside range"
                                  : ""}
                              </span>
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * One KPI tile in the dashboard grid.
 *
 * **Props:**
 * - `label` — Short metric name.
 * - `value` — Already-formatted primary figure.
 * - `hint` — Secondary explanatory line.
 * - `tone` — `alert` adds the destructive border/tint; `ok` and
 *   `neutral` use the default card styling.
 * @returns The stat tile.
 */
function Kpi({
  label,
  value,
  hint,
  tone = "neutral",
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "neutral" | "alert" | "ok";
}) {
  return (
    <div
      className={[
        "rounded-xl border p-4",
        tone === "alert" ? "border-destructive/40 bg-destructive/5" : "",
      ].join(" ")}
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

/**
 * Route `/reports` — hallway security dashboard.
 *
 * The page shell only. All authorization and data loading happen in
 * `ReportsContent`, which is streamed inside a `Suspense` skeleton. Requires a
 * signed-in account with `reports:read` (enforced downstream); CSV export also
 * needs `reports:export`.
 *
 * **Props:**
 * - `searchParams` — Promise of `from`, `to`, `sort`, `dir`, `status`.
 * @returns The reports page shell.
 */
export default function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main id="main" className="mx-auto w-full max-w-6xl px-4 py-8">
      <Suspense
        fallback={
          <div className="flex flex-col gap-4" aria-busy="true">
            <div className="h-10 w-64 animate-pulse rounded bg-muted" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((key) => (
                <div key={key} className="h-24 animate-pulse rounded-xl border" />
              ))}
            </div>
            <div className="h-96 animate-pulse rounded-xl border" />
          </div>
        }
      >
        <ReportsContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
