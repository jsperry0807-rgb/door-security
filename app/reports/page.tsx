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

export const metadata = { title: "Reports" };

type SortKey = "code" | "unsecured" | "pct" | "latest";

const SORT_LABELS: Record<SortKey, string> = {
  code: "Door",
  unsecured: "Unsecured",
  pct: "Rate",
  latest: "Status",
};

function percent(unsecured: number, total: number): number {
  return total === 0 ? 0 : Math.round((unsecured / total) * 1000) / 10;
}

function outsideRange(latestAt: Date | null, range: DateRange): boolean {
  if (!latestAt) return false;
  return latestAt < range.start || latestAt >= range.end;
}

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
