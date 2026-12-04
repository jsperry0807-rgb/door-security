import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ShieldAlert, ShieldCheck } from "lucide-react";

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
import { formatAge, formatInSchoolZone } from "@/lib/format";
import { getDoorReport, resolveDateRange } from "@/lib/reports";
import { getSessionUser } from "@/lib/session";

/** Browser title for a door's `/reports/doors/[id]` detail page. */
export const metadata = { title: "Door detail" };

/**
 * Unsecured share of the door's in-range inspections, one decimal place.
 *
 * @param unsecured - Count of `not_secured` inspections in the range.
 * @param total - Total inspections in the range.
 * @returns The percentage, or `0` when `total` is zero.
 */
function percent(unsecured: number, total: number): number {
  return total === 0 ? 0 : Math.round((unsecured / total) * 1000) / 10;
}

/**
 * Authorized body of the per-door report.
 *
 * Redirects anonymous visitors to `/login?next=/reports/doors/<id>` and shows a
 * denial card without `reports:read`. Resolves `from`/`to` (default range via
 * `resolveDateRange`) and a `page` number, then loads `getDoorReport`; a door
 * id that does not exist triggers `notFound()`. The four stat tiles separate
 * range counts from the all-time latest status, and the history table is
 * paginated only when `pageCount > 1`.
 *
 * **Props:**
 * - `doorId` — Door UUID taken from the dynamic route segment.
 * - `searchParams` — Promise of `from`, `to`, and `page` params.
 * @returns The door summary, history table, or a denial card.
 */
async function DoorDetail({
  doorId,
  searchParams,
}: {
  doorId: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) {
    redirect(`/login?next=/reports/doors/${doorId}`);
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
            Door history requires <code>reports:read</code>.
          </CardDescription>
        </CardHeader>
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
  const page = Number(first(params.page) ?? "1") || 1;

  const report = await getDoorReport(doorId, range, page);
  if (!report) notFound();

  const { door, history } = report;
  const rate = percent(door.unsecured, door.total);
  const latest = door.latestAt;
  const outside = latest !== null && (latest < range.start || latest >= range.end);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Link
          href={`/reports?from=${range.from}&to=${range.to}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-3" aria-hidden />
          Back to reports
        </Link>
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="font-mono text-2xl font-semibold">{door.code}</h1>
          <span className="text-muted-foreground">
            {door.room ? `${door.room} · ` : ""}
            {door.label}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Inspections in range" value={String(door.total)} />
        <Stat
          label="Unsecured in range"
          value={`${door.unsecured} (${rate}%)`}
          alert={door.unsecured > 0}
        />
        <Stat
          label="Latest status"
          value={
            door.latestStatus === "not_secured"
              ? "Not Secured"
              : door.latestStatus === "secured"
                ? "Secured"
                : "Never inspected"
          }
          alert={door.latestStatus === "not_secured"}
        />
        <Stat
          label="Latest inspection"
          value={latest ? formatAge(latest) : "—"}
          hint={
            latest
              ? `${formatInSchoolZone(latest)}${door.stale ? " · stale" : ""}${outside ? " · outside range" : ""}`
              : undefined
          }
        />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Inspection history</CardTitle>
          <CardDescription>
            {report.totalInspectionsAllTime} recorded inspection
            {report.totalInspectionsAllTime === 1 ? "" : "s"} for this door.
            History is append-only and cannot be edited.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Recorded (school time)</TableHead>
                  <TableHead scope="col">Status</TableHead>
                  <TableHead scope="col">Reported by</TableHead>
                  <TableHead scope="col">In range</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-muted-foreground">
                      No inspections recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  history.map((entry) => {
                    const inRange =
                      entry.inspectedAt >= range.start &&
                      entry.inspectedAt < range.end;
                    return (
                      <TableRow key={entry.id}>
                        <TableCell className="whitespace-nowrap text-sm">
                          {formatInSchoolZone(entry.inspectedAt)}
                        </TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              entry.status === "not_secured"
                                ? "destructive"
                                : "secondary"
                            }
                          >
                            {entry.status === "not_secured"
                              ? "Not Secured"
                              : "Secured"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-sm">
                          {entry.inspector}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {inRange ? "yes" : "no"}
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {report.pageCount > 1 ? (
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">
                Page {report.page} of {report.pageCount}
              </span>
              <div className="flex gap-2">
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  aria-disabled={report.page <= 1}
                >
                  <Link
                    href={`/reports/doors/${door.id}?from=${range.from}&to=${range.to}&page=${Math.max(1, report.page - 1)}`}
                  >
                    Previous
                  </Link>
                </Button>
                <Button
                  asChild
                  size="sm"
                  variant="outline"
                  aria-disabled={report.page >= report.pageCount}
                >
                  <Link
                    href={`/reports/doors/${door.id}?from=${range.from}&to=${range.to}&page=${Math.min(report.pageCount, report.page + 1)}`}
                  >
                    Next
                  </Link>
                </Button>
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="size-3" aria-hidden />
        Range counts and latest status are separate: changing the dates never
        changes the latest-status card.
      </p>
    </div>
  );
}

/**
 * Compact statistic tile used in the door detail header grid.
 *
 * **Props:**
 * - `label` — Metric name.
 * - `value` — Pre-formatted figure.
 * - `hint` — Optional secondary line (timestamps, flags).
 * - `alert` — Adds the destructive border/tint when true.
 * @returns The stat tile.
 */
function Stat({
  label,
  value,
  hint,
  alert,
}: {
  label: string;
  value: string;
  hint?: string;
  alert?: boolean;
}) {
  return (
    <div
      className={[
        "rounded-xl border p-4",
        alert ? "border-destructive/40 bg-destructive/5" : "",
      ].join(" ")}
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      {hint ? (
        <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

/**
 * Route `/reports/doors/[id]` — one door's status and inspection history.
 *
 * Renders a `Suspense` shell around `DoorDetailLoader`. Access requires a
 * session with `reports:read`; unknown ids return a 404 via `notFound()`.
 *
 * **Props:**
 * - `params` — Promise of the dynamic `id` (door UUID) segment.
 * - `searchParams` — Promise of `from`, `to`, and `page` params.
 * @returns The door detail page shell.
 */
export default function DoorReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main id="main" className="mx-auto w-full max-w-5xl px-4 py-8">
      <Suspense
        fallback={
          <div className="flex flex-col gap-4" aria-busy="true">
            <div className="h-10 w-56 animate-pulse rounded bg-muted" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((key) => (
                <div key={key} className="h-24 animate-pulse rounded-xl border" />
              ))}
            </div>
            <div className="h-80 animate-pulse rounded-xl border" />
          </div>
        }
      >
        <DoorDetailLoader params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/**
 * Resolve the awaited dynamic segment and hand off to `DoorDetail`.
 *
 * Exists so the `params` promise can be awaited inside the `Suspense` boundary,
 * keeping the unwrapping out of the synchronous page component.
 *
 * **Props:**
 * - `params` — Promise of the `id` route segment.
 * - `searchParams` — Promise of the `from`, `to`, and `page` params.
 * @returns The rendered `DoorDetail`.
 */
async function DoorDetailLoader({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  return <DoorDetail doorId={id} searchParams={searchParams} />;
}
