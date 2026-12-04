import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { MapPin, ShieldAlert } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { InspectionForm, type FormDoor } from "@/components/inspect/inspection-form";
import { getDb } from "@/lib/db";
import { getSessionUser } from "@/lib/session";
import { doors, floors } from "@/db/schema";

/** Browser title for the `/inspect` route. */
export const metadata = { title: "Inspect a door" };

/** Minimal door shape handed to `InspectionForm` (active doors only). */
type DoorRow = {
  code: string;
  label: string;
  room: string | null;
  markerX: number | null;
  markerY: number | null;
};

/**
 * Load the first floor plan and the active doors for the inspection form.
 *
 * Querying `doors` with `isActive = true` ordered by code means a disabled door
 * cannot be reported, matching the gate enforced by the submit action.
 *
 * @returns The floor (may be `undefined`) and the ordered active door rows.
 */
async function loadContext() {
  const db = getDb();

  const [floor] = await db.select().from(floors).limit(1);

  const rows: DoorRow[] = await db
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
 * Authenticated body of `/inspect`: resolves the door, then renders the form.
 *
 * Gate order matters: an anonymous visitor is redirected to
 * `/login?next=/inspect?door=…` (preserving the scanned code), a signed-in
 * account without `inspections:create` gets an in-page "not permitted" card,
 * and a missing floor produces a seed hint. `?door=` is matched
 * case-insensitively against active doors; an unknown or disabled code shows
 * `doorError` and falls back to the first active door. With no active doors at
 * all, an informational alert replaces the form.
 *
 * **Props:**
 * - `searchParams` — Promise of the optional `door` code from the QR scan.
 * @returns The inspection form, a permission card, or a configuration hint.
 */
async function InspectScreen({
  searchParams,
}: {
  searchParams: Promise<{ door?: string }>;
}) {
  const params = await searchParams;
  const requestedCode = params.door?.trim() ?? "";

  const user = await getSessionUser();
  if (!user) {
    const next = requestedCode ? `/inspect?door=${encodeURIComponent(requestedCode)}` : "/inspect";
    redirect(`/login?next=${encodeURIComponent(next)}`);
  }

  // A viewer without reporting rights must not be able to post an inspection.
  if (!user.permissions.includes("inspections:create")) {
    return (
      <Card role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            Not permitted to inspect
          </CardTitle>
          <CardDescription>
            {user.displayName}, your account does not include{" "}
            <code>inspections:create</code>. Viewing reports does not grant
            inspection rights; an administrator can add the permission.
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

  const { floor, doors: doorRows } = await loadContext();

  if (!floor) {
    return (
      <Alert variant="destructive">
        <AlertTitle>No floor plan configured</AlertTitle>
        <AlertDescription>
          Run <code className="font-mono">pnpm db:seed</code> to create the sample
          floor, or add a floor in door administration.
        </AlertDescription>
      </Alert>
    );
  }

  const match = requestedCode
    ? doorRows.find(
        (row) => row.code.toLowerCase() === requestedCode.toLowerCase(),
      )
    : undefined;

  const doorError =
    requestedCode && !match
      ? `No active door matches “${requestedCode}”. Scan the QR code again, or choose the door from the list.`
      : undefined;

  const initialDoorCode = match?.code ?? doorRows[0]?.code ?? null;

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          Door inspection
        </h1>
        <p className="text-sm text-muted-foreground">
          Signed in as {user.displayName}. Recorded observations are attributed
          to your account with a server timestamp.
        </p>
      </header>

      {doorRows.length === 0 ? (
        <Alert>
          <MapPin className="size-4" aria-hidden />
          <AlertTitle>No doors available</AlertTitle>
          <AlertDescription>
            There are no active doors yet. Add doors in door administration
            before reporting.
          </AlertDescription>
        </Alert>
      ) : (
        <InspectionForm
          doors={doorRows as FormDoor[]}
          initialDoorCode={initialDoorCode}
          submissionId={randomUUID()}
          plan={{
            imageSrc: floor.floorplanAssetPath,
            width: floor.planWidth,
            height: floor.planHeight,
          }}
          doorError={doorError}
        />
      )}
    </div>
  );
}

/**
 * Route `/inspect` — report whether a single door is secured.
 *
 * Delegates all auth, permission, and data work to `InspectScreen` behind a
 * `Suspense` skeleton so the page shell can stream. `app/inspect/layout.tsx`
 * supplies the `AppShell` chrome.
 *
 * **Props:**
 * - `searchParams` — Promise of the optional `door` query param.
 * @returns The inspect page shell.
 */
export default function InspectPage({
  searchParams,
}: {
  searchParams: Promise<{ door?: string }>;
}) {
  return (
    <main id="main" className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-10">
      <Suspense
        fallback={
          <div className="flex flex-col gap-4" aria-busy="true">
            <div className="h-8 w-48 animate-pulse rounded bg-muted" />
            <div className="h-40 animate-pulse rounded-xl border" />
            <div className="h-40 animate-pulse rounded-xl border" />
          </div>
        }
      >
        <InspectScreen searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
