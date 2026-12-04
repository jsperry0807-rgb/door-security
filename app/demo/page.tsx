import { Suspense } from "react";
import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import {
  ArrowRight,
  BarChart3,
  DoorOpen,
  FlaskConical,
  ShieldAlert,
  Terminal,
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
import { ReportMap } from "@/components/reports/report-map";
import { getDemoDb } from "@/lib/db";
import { formatInSchoolZone } from "@/lib/format";
import { getReportSummary, resolveDateRange } from "@/lib/reports";
import { doors, floors, inspections, users } from "@/db/schema";

/** Shape of the demo overview payload returned by `loadDemoData`. */
type DemoData = {
  floor: typeof floors.$inferSelect | null;
  summary: Awaited<ReturnType<typeof getReportSummary>>;
  recent: Array<{
    id: string;
    status: "secured" | "not_secured";
    inspectedAt: Date;
    doorCode: string;
    doorLabel: string;
    inspector: string;
  }>;
};

/**
 * Load the demo floor, report summary, and eight newest inspections.
 *
 * Uses `getDemoDb()` (the `DEMO_DATABASE_URL` connection from `lib/db`), never
 * the production connection, so demo traffic cannot touch real records. The
 * summary is computed for the default date range. Returns `null` when the demo
 * database is not configured, letting the page show setup instructions.
 *
 * @returns The demo data, or `null` if `DEMO_DATABASE_URL` is unset.
 */
async function loadDemoData(): Promise<DemoData | null> {
  const db = getDemoDb();
  if (!db) return null;

  const [floor] = await db.select().from(floors).limit(1);
  const summary = await getReportSummary(resolveDateRange({}), db);

  const recent = await db
    .select({
      id: inspections.id,
      status: inspections.status,
      inspectedAt: inspections.inspectedAt,
      doorCode: doors.code,
      doorLabel: doors.label,
      inspector: users.displayName,
    })
    .from(inspections)
    .innerJoin(doors, eq(doors.id, inspections.doorId))
    .innerJoin(users, eq(users.id, inspections.userId))
    .orderBy(desc(inspections.inspectedAt))
    .limit(8);

  return { floor, summary, recent };
}

/**
 * Empty state shown when `DEMO_DATABASE_URL` is missing or the demo database
 * has not been created yet.
 *
 * Explains the separate-database design and shows the one-time
 * `pnpm db:demo:setup` command (which creates `door_security_demo`, migrates it,
 * and seeds sample doors and inspections).
 *
 * @returns The setup-instructions card.
 */
function NotConfigured() {
  return (
    <Card className="mx-auto mt-12 max-w-xl">
      <CardHeader>
        <div className="flex items-center gap-2 text-amber-700">
          <FlaskConical className="size-5" aria-hidden />
          <span className="text-sm font-medium">Demo mode</span>
        </div>
        <CardTitle>The demo database is not configured</CardTitle>
        <CardDescription>
          The demo runs against its own database so real inspection history is
          never touched. Create and seed it once, then reload this page.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 font-mono text-xs">
          <Terminal className="size-3.5" aria-hidden />
          pnpm db:demo:setup
        </p>
        <p className="text-xs text-muted-foreground">
          This creates <code className="font-mono">door_security_demo</code>,
          applies migrations, and seeds sample doors and inspections. Set{" "}
          <code className="font-mono">DEMO_DATABASE_URL</code> in{" "}
          <code className="font-mono">.env.local</code> first.
        </p>
      </CardContent>
    </Card>
  );
}

/**
 * Demo overview: a read-only paste of what staff would see, plus links into the
 * sandbox inspection form.
 *
 * No auth is involved — the demo is public by design. Shows KPI tiles from the
 * summary, the hallway map (`ReportMap`) whose markers link to
 * `/demo?door=<id>`, a twelve-door status table, and the eight most recent
 * inspections. A `?door=` param (set after a demo submission) renders a status
 * banner confirming which door was recorded. Returns `NotConfigured` when the
 * demo database is unavailable.
 *
 * **Props:**
 * - `searchParams` — Promise of the optional `door` param.
 * @returns The demo dashboard or the setup card.
 */
async function DemoOverview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const data = await loadDemoData();
  if (!data) return <NotConfigured />;

  const params = await searchParams;
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;
  const recordedDoor = first(params.door);

  const { floor, summary, recent } = data;
  const kpis = summary.kpis;

  return (
    <div className="flex flex-col gap-5">
      {recordedDoor ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-600/30 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100"
        >
          <ShieldAlert className="size-4" aria-hidden />
          Recorded against <span className="font-mono font-semibold">{recordedDoor}</span>{" "}
          in the demo database.
          <Link href="/demo" className="underline underline-offset-4">
            Refresh
          </Link>
        </div>
      ) : null}

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">
            What staff would see
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            A live copy of the reporting view, running on its own database with
            sample doors and a month of inspections. Try the inspection form to
            see the flow end to end.
          </p>
        </div>
        <Button asChild>
          <Link href="/demo/inspect">
            Try an inspection
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </Button>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            label: "Inspections this week",
            value: kpis.totalInspections.toLocaleString(),
            hint: `${kpis.doorsWithRangeData} doors reported`,
          },
          {
            label: "Unsecured reports",
            value: kpis.unsecuredInspections.toLocaleString(),
            hint: `${kpis.unsecuredPct}% of inspections`,
            alert: true,
          },
          {
            label: "Doors unsecured now",
            value: String(kpis.doorsUnsecuredNow),
            hint: "Newest status per door",
            alert: kpis.doorsUnsecuredNow > 0,
          },
          {
            label: "Needs attention",
            value: `${kpis.doorsNeverInspected} never · ${kpis.doorsStale} stale`,
            hint: "No report in over 24 hours",
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className={[
              "rounded-xl border p-4",
              kpi.alert ? "border-destructive/40 bg-destructive/5" : "bg-card",
            ].join(" ")}
          >
            <p className="text-xs text-muted-foreground">{kpi.label}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{kpi.value}</p>
            <p className="mt-1 text-xs text-muted-foreground">{kpi.hint}</p>
          </div>
        ))}
      </div>

      {floor ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <DoorOpen className="size-4" aria-hidden />
              Hallway map
            </CardTitle>
            <CardDescription>
              Numbers are unsecured reports in the last week. Select a marker to
              jump to that door.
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
              hrefFor={(id) => `/demo?door=${id}`}
            />
          </CardContent>
        </Card>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="size-4" aria-hidden />
              Doors
            </CardTitle>
            <CardDescription>
              Latest status is always the newest report, independent of the date
              range.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Door</TableHead>
                  <TableHead scope="col">Range</TableHead>
                  <TableHead scope="col">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.doors.slice(0, 12).map((door) => (
                  <TableRow key={door.id}>
                    <TableCell>
                      <span className="font-mono font-semibold">{door.code}</span>
                      <div className="text-xs text-muted-foreground">
                        {door.label}
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums text-sm">
                      {door.unsecured} / {door.total}
                    </TableCell>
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
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Recent inspections</CardTitle>
            <CardDescription>
              Each row is append-only, with a server timestamp.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2 text-sm">
              {recent.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-start justify-between gap-3 border-b border-border/60 pb-2 last:border-0"
                >
                  <span className="flex flex-col">
                    <span className="font-mono text-xs font-semibold">
                      {entry.doorCode}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {entry.inspector} · {formatInSchoolZone(entry.inspectedAt)}
                    </span>
                  </span>
                  <Badge
                    variant={
                      entry.status === "not_secured" ? "destructive" : "secondary"
                    }
                  >
                    {entry.status === "not_secured" ? "Not Secured" : "Secured"}
                  </Badge>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <p className="text-xs text-muted-foreground">
        Demo totals: {summary.doors.length} doors,{" "}
        {kpis.totalInspections.toLocaleString()} inspections in the last seven
        days. Reset with <code className="font-mono">pnpm db:demo:setup</code>.
      </p>
    </div>
  );
}

/**
 * Route `/demo` — public sandbox overview.
 *
 * Requires no account and performs no authorization check; it reads only the
 * demo database, and the whole area is `noindex` via `app/demo/layout.tsx`.
 * The body streams from `DemoOverview` inside a `Suspense` skeleton.
 *
 * **Props:**
 * - `searchParams` — Promise of the optional `door` param.
 * @returns The demo overview page shell.
 */
export default function DemoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main id="main" className="app-container py-6 sm:py-8">
      <Suspense
        fallback={
          <div className="flex flex-col gap-4" aria-busy="true">
            <div className="h-10 w-64 animate-pulse rounded bg-muted" />
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[0, 1, 2, 3].map((key) => (
                <div key={key} className="h-24 animate-pulse rounded-xl border" />
              ))}
            </div>
            <div className="h-80 animate-pulse rounded-xl border" />
          </div>
        }
      >
        <DemoOverview searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
