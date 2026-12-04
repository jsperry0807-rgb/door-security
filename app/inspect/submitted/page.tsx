import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { CheckCircle2, Clock, ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { getDb } from "@/lib/db";
import { formatInSchoolZone } from "@/lib/format";
import { getSessionUser } from "@/lib/session";
import { doors, inspections } from "@/db/schema";

/** Browser title for the `/inspect/submitted` confirmation route. */
export const metadata = { title: "Inspection recorded" };

/**
 * Confirmation card for a just-submitted inspection.
 *
 * Requires a session (`/login?next=/inspect` otherwise). The inspection is
 * selected by id **and** `userId`, so a confirmation link only resolves for the
 * account that recorded it; a valid id belonging to someone else renders the
 * "Inspection not found" card instead of leaking another reporter's data. On
 * success it shows the door, status badge, and both the school-zone and UTC
 * timestamps from the server clock.
 *
 * **Props:**
 * - `id` — UUID of the inspection to confirm.
 * @returns The receipt card or the not-found card.
 */
async function Confirmation({ id }: { id: string }) {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login?next=/inspect");
  }

  const db = getDb();

  const [row] = await db
    .select({
      id: inspections.id,
      status: inspections.status,
      inspectedAt: inspections.inspectedAt,
      doorCode: doors.code,
      doorLabel: doors.label,
      room: doors.room,
    })
    .from(inspections)
    .innerJoin(doors, eq(doors.id, inspections.doorId))
    .where(and(eq(inspections.id, id), eq(inspections.userId, user.id)))
    .limit(1);

  if (!row) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Inspection not found</CardTitle>
          <CardDescription>
            This confirmation link does not belong to an inspection recorded by
            your account. Inspections are private to their reporter and to
            report viewers.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link href="/inspect">Record an inspection</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const secured = row.status === "secured";

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2">
          {secured ? (
            <CheckCircle2 className="size-5 text-emerald-600" aria-hidden />
          ) : (
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
          )}
          <span className="text-sm font-medium text-muted-foreground">
            Recorded
          </span>
        </div>
        <CardTitle className="text-2xl">Inspection saved</CardTitle>
        <CardDescription>
          Your report is attributed to {user.displayName} with the server&apos;s
          timestamp.
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border p-3">
            <dt className="text-xs text-muted-foreground">Door</dt>
            <dd className="mt-1 font-mono text-lg font-semibold">
              {row.doorCode}
            </dd>
            <dd className="text-sm text-muted-foreground">
              {row.room ? `${row.room} · ` : ""}
              {row.doorLabel}
            </dd>
          </div>

          <div className="rounded-lg border p-3">
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd className="mt-1">
              <Badge variant={secured ? "secondary" : "destructive"}>
                {secured ? "Secured" : "Not Secured"}
              </Badge>
            </dd>
          </div>

          <div className="rounded-lg border p-3 sm:col-span-2">
            <dt className="flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="size-3" aria-hidden />
              Recorded at (school time)
            </dt>
            <dd className="mt-1 font-medium">
              {formatInSchoolZone(row.inspectedAt)}
            </dd>
            <dd className="text-xs text-muted-foreground">
              {row.inspectedAt.toISOString()} UTC
            </dd>
          </div>
        </dl>

        <Separator />

        <p className="text-sm text-muted-foreground">
          This records a reported observation. It does not continuously monitor
          the door, and a QR code is not proof that you were physically present.
        </p>
      </CardContent>

      <CardFooter className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href="/inspect">Inspect another door</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/">Done</Link>
        </Button>
      </CardFooter>
    </Card>
  );
}

/**
 * Route `/inspect/submitted` — receipt shown after a successful report.
 *
 * Displays no data itself; it frames `ConfirmationLoader` in a `Suspense`
 * skeleton while the `?id` param is awaited and looked up.
 *
 * **Props:**
 * - `searchParams` — Promise of the `id` query param.
 * @returns The confirmation page shell.
 */
export default function SubmittedPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  return (
    <main id="main" className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-10">
      <Suspense
        fallback={
          <div className="h-72 animate-pulse rounded-xl border" aria-busy="true" />
        }
      >
        <ConfirmationLoader searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/**
 * Validate the `?id=` param before handing it to `Confirmation`.
 *
 * Requires a 36-character hex/hyphen UUID shape; anything missing or malformed
 * (including hand-typed URLs) renders a "Missing inspection reference" card
 * with a link back to `/inspect` rather than hitting the database.
 *
 * **Props:**
 * - `searchParams` — Promise of the `id` query param.
 * @returns `Confirmation` for a well-formed id, or the missing-reference card.
 */
async function ConfirmationLoader({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const params = await searchParams;
  const id = params.id ?? "";

  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Missing inspection reference</CardTitle>
          <CardDescription>
            Open this screen by submitting an inspection.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link href="/inspect">Record an inspection</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return <Confirmation id={id} />;
}
