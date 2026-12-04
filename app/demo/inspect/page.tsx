import { Suspense } from "react";
import Link from "next/link";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  InspectionForm,
  type FormDoor,
} from "@/components/inspect/inspection-form";
import { demoSubmitInspection } from "@/app/demo/actions";
import { getDemoDb } from "@/lib/db";
import { doors, floors } from "@/db/schema";

/**
 * Load the demo floor plan and active doors for the sandbox inspection form.
 *
 * Returns `null` when the demo database is unconfigured; otherwise mirrors the
 * production `loadContext` in `app/inspect/page.tsx` but against `getDemoDb()`.
 *
 * @returns The floor (may be `undefined`) and ordered active demo doors.
 */
async function loadDemoContext() {
  const db = getDemoDb();
  if (!db) return null;

  const [floor] = await db.select().from(floors).limit(1);
  const rows: FormDoor[] = await db
    .select({
      code: doors.code,
      label: doors.label,
      room: doors.room,
      markerX: doors.markerX,
      markerY: doors.markerY,
    })
    .from(doors)
    .where(eq(doors.isActive, true))
    .orderBy(doors.code);

  return { floor, doors: rows };
}

/**
 * Body of the sandbox inspection form.
 *
 * No session or permission check: the demo is intentionally open to any
 * visitor. Three states are handled — demo database missing (`null` context),
 * database present but no floor or no active doors, and the ready state. When
 * ready it renders the real `InspectionForm` pointed at `demoSubmitInspection`,
 * so submissions land in the demo database only and update `/demo` counts.
 *
 * @returns The inspection form or an explanatory card.
 */
async function DemoInspect() {
  const context = await loadDemoContext();

  if (!context) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Demo database not configured</CardTitle>
          <CardDescription>
            Run <code className="font-mono">pnpm db:demo:setup</code> to create it.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  if (!context.floor || context.doors.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>No demo doors</CardTitle>
          <CardDescription>
            The demo database exists but has no doors. Re-run{" "}
            <code className="font-mono">pnpm db:demo:setup</code>.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Link
          href="/demo"
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-3" aria-hidden />
          Back to demo overview
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">
          Try an inspection
        </h1>
        <p className="max-w-2xl text-sm text-muted-foreground">
          This is the same form staff use, writing to the demo database. Pick a
          status and submit — the overview updates.
        </p>
      </div>

      <InspectionForm
        doors={context.doors}
        initialDoorCode={context.doors[0].code}
        submissionId={randomUUID()}
        plan={{
          imageSrc: context.floor.floorplanAssetPath,
          width: context.floor.planWidth,
          height: context.floor.planHeight,
        }}
        action={demoSubmitInspection}
      />

      <p className="text-xs text-muted-foreground">
        Demo submissions are rate limited like the real thing (20 per minute) so
        nobody can flood the sandbox.
      </p>

      <Button asChild variant="outline" className="w-fit">
        <Link href="/demo">Back to overview</Link>
      </Button>
    </div>
  );
}

/**
 * Route `/demo/inspect` — try the inspection flow against sample data.
 *
 * Public and unauthenticated; it enforces no permissions and reads only the
 * demo database. `DemoInspect` streams behind a `Suspense` skeleton.
 *
 * @returns The demo inspection page shell.
 */
export default function DemoInspectPage() {
  return (
    <main id="main" className="app-container max-w-2xl py-6 sm:py-8">
      <Suspense
        fallback={
          <div className="flex flex-col gap-4" aria-busy="true">
            <div className="h-9 w-56 animate-pulse rounded bg-muted" />
            <div className="h-40 animate-pulse rounded-xl border" />
            <div className="h-40 animate-pulse rounded-xl border" />
          </div>
        }
      >
        <DemoInspect />
      </Suspense>
    </main>
  );
}
