import { Suspense } from "react";
import Link from "next/link";
import { sql } from "drizzle-orm";
import {
  ArrowRight,
  BarChart3,
  CircleCheck,
  DoorOpen,
  ScanLine,
  ShieldAlert,
  Users,
} from "lucide-react";

import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { floorLabel } from "@/lib/format";
import { getReportSummary, resolveDateRange } from "@/lib/reports";
import { getSessionUser } from "@/lib/session";
import { doors, floors, inspections, users } from "@/db/schema";

/** Metadata for the public home route (`/`). */
export const metadata = {
  title: "Door Security — ECTS",
  description:
    "Scan a door QR code to report whether it is secured, and see the latest reported status for the hallway.",
};

/** Row counts used by the status strip, or `null` when the database is down. */
type Health = {
  reachable: boolean;
  doors: number;
  inspections: number;
  activeUsers: number;
};

/**
 * Probe the database and collect the counts shown in the home status strip.
 *
 * Reads door count, total inspection count, and active (non-deleted) user
 * count in one round trip per table. A failure is logged with `console.error`
 * and converted to `null` so the home page can keep rendering for visitors.
 *
 * @returns The health summary, or `null` if the database cannot be reached.
 */
async function readHealth(): Promise<Health | null> {
  try {
    const db = getDb();
    const [doorRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(doors);
    const [inspectionRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(inspections);
    const [userRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users)
      .where(sql`${users.isActive} and ${users.deletedAt} is null`);

    return {
      reachable: true,
      doors: doorRow.count,
      inspections: inspectionRow.count,
      activeUsers: userRow.count,
    };
  } catch (error) {
    // The page degrades quietly for visitors; operators get the reason in the
    // server log (and from GET /health).
    console.error("[home] database unreachable:", error);
    return null;
  }
}

/**
 * Suspense placeholder matching the height of the status strip so the hero copy
 * does not shift when the async `SystemStrip` resolves.
 *
 * @returns A pulsing rounded bar.
 */
function SystemStripSkeleton() {
  return (
    <div className="h-9 w-full animate-pulse rounded-full bg-muted" aria-hidden />
  );
}

/**
 * Small health/status pill under the hero copy.
 *
 * Combines `readHealth` and `getSessionUser` in parallel. When the database is
 * unreachable it renders an error line whose hint differs between production
 * (`DATABASE_URL`) and development (`pnpm db:up`); otherwise it shows door and
 * inspection counts and, when signed in, the current display name.
 *
 * @returns The status pill, or the unreachable-database alert.
 */
async function SystemStrip() {
  const [health, user] = await Promise.all([readHealth(), getSessionUser()]);

  if (!health) {
    return (
      <p className="flex flex-wrap items-center gap-2 rounded-full border border-destructive/30 bg-destructive/5 px-3 py-1.5 text-xs text-destructive">
        <ShieldAlert className="size-3.5" aria-hidden />
        {process.env.NODE_ENV === "production" ? (
          <span>
            Database unreachable — check <code className="font-mono">DATABASE_URL</code> and the
            Postgres service.
          </span>
        ) : (
          <span>
            Database unreachable — start Postgres with{" "}
            <code className="font-mono">pnpm db:up</code>
          </span>
        )}
      </p>
    );
  }

  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-full border bg-card px-3 py-1.5 text-xs text-muted-foreground">
      <span className="flex items-center gap-1.5">
        <span className="size-2 rounded-full bg-emerald-500" aria-hidden />
        System ready
      </span>
      <span aria-hidden>·</span>
      <span>{health.doors} doors</span>
      <span aria-hidden>·</span>
      <span>{health.inspections.toLocaleString()} inspections recorded</span>
      {user ? (
        <>
          <span aria-hidden>·</span>
          <span>Signed in as {user.displayName}</span>
        </>
      ) : null}
    </p>
  );
}

/**
 * The three landing-page entry cards: report a door, open reports, and admin.
 *
 * The admin card points at `/admin/users` when the account holds
 * `users:manage`, otherwise `/admin/doors`. The local `allowed` helper decides
 * whether each card is a live link or a dimmed, non-interactive div: anonymous
 * visitors may reach `/inspect` and `/reports` (both then send them to sign in),
 * while signed-in visitors must hold `inspections:create`, `reports:read`, or
 * one of `users:manage` / `doors:manage` respectively.
 *
 * @returns A responsive three-column grid of capability-aware cards.
 */
async function EntryPoints() {
  const user = await getSessionUser();

  const cards = [
    {
      href: "/inspect",
      title: "Report a door",
      description:
        "Scan the QR code on the door, choose Secured or Not Secured, and submit. Takes about five seconds.",
      icon: ScanLine,
      cta: "Start reporting",
    },
    {
      href: "/reports",
      title: "See the hallway",
      description:
        "Latest status per door, unsecured reports on the floor plan, and history you can export.",
      icon: BarChart3,
      cta: "Open reports",
    },
    {
      href: user?.permissions.includes("users:manage")
        ? "/admin/users"
        : "/admin/doors",
      title: "Administration",
      description:
        "Manage accounts and permissions, place doors on the plan, and reprint QR labels.",
      icon: Users,
      cta: "Open admin",
    },
  ];

  const allowed = (href: string) => {
    if (!user) return href === "/inspect" || href === "/reports";
    if (href === "/inspect") return user.permissions.includes("inspections:create");
    if (href === "/reports") return user.permissions.includes("reports:read");
    return (
      user.permissions.includes("users:manage") ||
      user.permissions.includes("doors:manage")
    );
  };

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {cards.map((card) => {
        const enabled = allowed(card.href);
        const body = (
          <>
            <span className="flex size-9 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
              <card.icon className="size-4.5" aria-hidden />
            </span>
            <h2 className="text-base font-semibold tracking-tight">{card.title}</h2>
            <p className="text-sm text-muted-foreground">{card.description}</p>
            <span className="mt-1 flex items-center gap-1 text-sm font-medium text-primary">
              {enabled ? card.cta : "Not available on this account"}
              {enabled ? (
                <ArrowRight
                  className="size-3.5 transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
              ) : null}
            </span>
          </>
        );

        const base =
          "group relative flex flex-col gap-2 rounded-xl border bg-card p-5 transition-all";

        return enabled ? (
          <Link
            key={card.title}
            href={card.href}
            className={`${base} hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg`}
          >
            {body}
          </Link>
        ) : (
          <div key={card.title} className={`${base} opacity-55`} aria-disabled>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/** Floor plan plus the door placements and headline counts for the preview. */
type PreviewData = {
  floor: { building: string; name: string; floorplanAssetPath: string; planWidth: number; planHeight: number };
  placed: Array<{ id: string; markerX: number | null; markerY: number | null; latestStatus: string | null }>;
  unsecured: number;
  inspectionsThisWeek: number;
};

/**
 * Load the first floor and the current report summary for the home preview.
 *
 * Uses `getReportSummary(resolveDateRange({}))` (the default range) and keeps
 * only doors that have both marker coordinates. Any failure, including a
 * missing floor or an unreachable database, resolves to `null` so the section
 * can be omitted without breaking the page.
 *
 * @returns The preview data, or `null` when it cannot be assembled.
 */
async function loadPreview(): Promise<PreviewData | null> {
  try {
    const db = getDb();
    const [floor] = await db.select().from(floors).limit(1);
    if (!floor) return null;

    const summary = await getReportSummary(resolveDateRange({}));

    return {
      floor,
      placed: summary.doors.filter(
        (door) => door.markerX !== null && door.markerY !== null,
      ),
      unsecured: summary.doors.filter(
        (door) => door.latestStatus === "not_secured",
      ).length,
      inspectionsThisWeek: summary.kpis.totalInspections,
    };
  } catch {
    return null;
  }
}

/**
 * A truthful preview of the hallway: the real plan with each door's newest
 * reported status. Static server-rendered dots — no client JavaScript needed.
 *
 * Dots are absolutely positioned from the normalized `markerX`/`markerY`
 * values; doors whose latest status is `not_secured` render in the destructive
 * color. The footer repeats the placed-door count, this week's inspection
 * count, and how many doors are currently unsecured. Renders nothing when
 * `loadPreview` returns `null`.
 *
 * @returns The floor-plan card, or `null` when no preview data is available.
 */
async function HallwayPreview() {
  const data = await loadPreview();
  if (!data) return null;

  const { floor, placed, unsecured, inspectionsThisWeek } = data;

  return (
    <div className="relative">
      <div className="overflow-hidden rounded-2xl border bg-card shadow-xl">
        <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
          <span className="text-xs font-medium">
            {floorLabel(floor.building, floor.name)}
          </span>
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden />
            live from reports
          </span>
        </div>

        <div
          className="relative bg-white"
          style={{ aspectRatio: `${floor.planWidth} / ${floor.planHeight}` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={floor.floorplanAssetPath}
            alt="ECTS hallway floor plan with door markers"
            className="absolute inset-0 size-full object-contain"
            draggable={false}
          />

          {placed.map((door) => {
            const alert = door.latestStatus === "not_secured";
            return (
              <span
                key={door.id}
                aria-hidden
                className={[
                  "absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border",
                  alert
                    ? "border-white bg-destructive shadow-[0_0_0_3px_rgba(220,38,38,0.18)]"
                    : "border-white bg-primary/60",
                ].join(" ")}
                style={{
                  left: `${(door.markerX ?? 0) * 100}%`,
                  top: `${(door.markerY ?? 0) * 100}%`,
                }}
              />
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-[11px] text-muted-foreground">
          <span>
            {placed.length} doors placed · {inspectionsThisWeek} inspections this
            week
          </span>
          <span className="flex items-center gap-1">
            <span className="size-2 rounded-full bg-destructive" aria-hidden />
            {unsecured} not secured now
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Route `/` — the public landing page.
 *
 * Renders inside `AppShell` and requires no permission: anyone can read it.
 * It shows the hero pitch, the "Report a door" / "View reports" calls to
 * action, and three `Suspense`-wrapped data sections — `SystemStrip`,
 * `HallwayPreview`, and `EntryPoints` — each of which performs its own auth and
 * database reads on the server. The closing panel states the product rules
 * (no default status, server timestamps, append-only history).
 *
 * @returns The marketing/status home page.
 */
export default function Home() {
  return (
    <AppShell>
      <main id="main" className="hero-glow">
        <div className="app-container flex flex-col gap-8 py-10 sm:py-16">
          <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
            <div className="flex flex-col gap-4">
              <Badge variant="outline" className="w-fit gap-1.5 bg-card">
                <DoorOpen className="size-3" aria-hidden />
                ECTS hallway
              </Badge>

              <h1 className="text-balance text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl">
                Know every door&apos;s status in one scan.
              </h1>

              <p className="text-pretty text-base text-muted-foreground sm:text-lg">
                Scan the code on a door, tap <strong>Secured</strong> or{" "}
                <strong>Not Secured</strong>, and it&apos;s recorded with a server
                timestamp. Staff with report access see the whole hallway at a
                glance.
              </p>

              <div className="mt-1 flex flex-wrap gap-2">
                <Button asChild size="lg">
                  <Link href="/inspect">
                    <ScanLine className="size-4" aria-hidden />
                    Report a door
                  </Link>
                </Button>
                <Button asChild size="lg" variant="outline">
                  <Link href="/reports">
                    <BarChart3 className="size-4" aria-hidden />
                    View reports
                  </Link>
                </Button>
              </div>

              <Suspense fallback={<SystemStripSkeleton />}>
                <SystemStrip />
              </Suspense>
            </div>

            <Suspense
              fallback={
                <div className="aspect-[5/4] animate-pulse rounded-2xl border bg-muted/40" />
              }
            >
              <HallwayPreview />
            </Suspense>
          </div>

          <Suspense
            fallback={
              <div className="grid gap-3 sm:grid-cols-3">
                {[0, 1, 2].map((key) => (
                  <div
                    key={key}
                    className="h-44 animate-pulse rounded-xl border bg-muted/40"
                  />
                ))}
              </div>
            }
          >
            <EntryPoints />
          </Suspense>

          <div className="grid gap-3 rounded-xl border bg-card/60 p-5 sm:grid-cols-3">
            {[
              {
                title: "Two choices, no default",
                body: "You must pick Secured or Not Secured. Nothing is preselected, so no accidental reports.",
              },
              {
                title: "Timestamped by the server",
                body: "The time comes from the database, not the phone. Every status shows when it was observed.",
              },
              {
                title: "History can't be edited",
                body: "Inspections are append-only. Nobody can quietly change last week's record.",
              },
            ].map((item) => (
              <div key={item.title} className="flex gap-2.5">
                <CircleCheck
                  className="mt-0.5 size-4 shrink-0 text-emerald-600"
                  aria-hidden
                />
                <div className="flex flex-col gap-0.5">
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="text-xs text-muted-foreground">{item.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
    </AppShell>
  );
}
