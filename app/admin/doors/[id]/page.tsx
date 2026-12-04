import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Printer, ShieldAlert } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmSubmit } from "@/components/admin/confirm-submit";
import { PlacementEditor } from "@/components/admin/placement-editor";
import {
  DOOR_ERROR_MESSAGES,
  getDoorAdmin,
  listFloors,
  type DoorFailure,
} from "@/lib/doors";
import { getSessionUser } from "@/lib/session";
import { floorLabel } from "@/lib/format";
import { setDoorActiveAction, updateDoorAction } from "../actions";

/** Browser title for the `/admin/doors/[id]` manage route. */
export const metadata = { title: "Manage door" };

/** `?msg=` success codes mapped to confirmation text. */
const SUCCESS: Record<string, string> = {
  saved: "Door saved.",
  disabled: "Door disabled. Printed QR codes stop working for new inspections.",
  reactivated: "Door reactivated.",
};

/**
 * Authorized body of a single door's management screen.
 *
 * Redirects anonymous visitors to `/login?next=/admin/doors/<id>` and shows a
 * denial card without `doors:manage`. Loads `getDoorAdmin(id)` and `listFloors`
 * concurrently; an unknown id triggers `notFound()`. Renders the edit form
 * (`updateDoorAction`) with `PlacementEditor` for the marker position, a QR
 * preview card (the label encodes `/inspect?door=<code>`), and an access card
 * that toggles active state via `setDoorActiveAction` — disabling keeps the
 * history but refuses new scans.
 *
 * **Props:**
 * - `id` — Door UUID from the dynamic route segment.
 * - `searchParams` — Promise of the `msg` and `error` params.
 * @returns The door management screen, a denial card, or a 404.
 */
async function DoorDetail({
  id,
  searchParams,
}: {
  id: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=/admin/doors/${id}`);
  if (!user.permissions.includes("doors:manage")) {
    return (
      <Card role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            Access denied
          </CardTitle>
          <CardDescription>
            Door management requires <code>doors:manage</code>.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const params = await searchParams;
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;
  const message = first(params.msg);
  const errorCode = first(params.error);
  const errorMessage = errorCode
    ? (DOOR_ERROR_MESSAGES[errorCode as DoorFailure] ?? null)
    : null;

  const [door, floors] = await Promise.all([getDoorAdmin(id), listFloors()]);
  if (!door) notFound();

  const floor = floors.find((row) => row.id === door.floorId) ?? floors[0];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Link
          href="/admin/doors"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-3" aria-hidden />
          Back to doors
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="font-mono text-2xl font-semibold">{door.code}</h1>
          <span className="text-muted-foreground">{door.label}</span>
          {door.isActive ? (
            <Badge variant="secondary">Active</Badge>
          ) : (
            <Badge variant="destructive">Disabled</Badge>
          )}
          {door.markerX === null ? (
            <Badge variant="outline">Not placed</Badge>
          ) : null}
        </div>
      </div>

      {message && SUCCESS[message] ? (
        <Alert role="status">
          <AlertTitle>Done</AlertTitle>
          <AlertDescription>{SUCCESS[message]}</AlertDescription>
        </Alert>
      ) : null}

      {errorMessage ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>Action not applied</AlertTitle>
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Details</CardTitle>
            <CardDescription>
              Changing the code invalidates previously printed QR codes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form action={updateDoorAction} className="flex flex-col gap-3">
              <input type="hidden" name="id" value={door.id} />

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="code">Door code</Label>
                  <Input id="code" name="code" defaultValue={door.code} required />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="label">Label</Label>
                  <Input id="label" name="label" defaultValue={door.label} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="room">Room</Label>
                  <Input id="room" name="room" defaultValue={door.room ?? ""} />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="floorId">Floor</Label>
                <Select name="floorId" defaultValue={door.floorId}>
                  <SelectTrigger id="floorId">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {floors.map((row) => (
                      <SelectItem key={row.id} value={row.id}>
                        {floorLabel(row.building, row.name)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">Plan position</legend>
                {floor ? (
                  <PlacementEditor
                    imageSrc={floor.floorplanAssetPath}
                    planWidth={floor.planWidth}
                    planHeight={floor.planHeight}
                    initialX={door.markerX}
                    initialY={door.markerY}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    No floor plan available.
                  </p>
                )}
              </fieldset>

              <Button type="submit" className="self-start">
                Save door
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">QR code</CardTitle>
              <CardDescription>
                Points at <code className="font-mono">/inspect?door={door.code}</code>
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/doors/${door.id}/qr`}
                alt={`QR code for door ${door.code}`}
                width={192}
                height={192}
                className="rounded border bg-white p-2"
              />
              <div className="flex flex-wrap justify-center gap-2">
                <Button asChild size="sm" variant="outline">
                  <a
                    href={`/api/doors/${door.id}/qr`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open SVG
                  </a>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href={`/admin/doors/print?door=${door.id}`}>
                    <Printer className="size-3.5" aria-hidden />
                    Print label
                  </Link>
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link href="/admin/doors/print">Print all</Link>
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Access</CardTitle>
              <CardDescription>
                Disabling keeps history and stops new inspections for this door.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form action={setDoorActiveAction}>
                <input type="hidden" name="id" value={door.id} />
                <input
                  type="hidden"
                  name="isActive"
                  value={door.isActive ? "false" : "true"}
                />
                {door.isActive ? (
                  <ConfirmSubmit
                    message={`Disable ${door.code}? Scans of its QR code will be refused until it is reactivated.`}
                    variant="outline"
                  >
                    Disable door
                  </ConfirmSubmit>
                ) : (
                  <Button type="submit" size="sm" variant="outline">
                    Reactivate door
                  </Button>
                )}
              </form>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

/**
 * Route `/admin/doors/[id]` — edit a door, place it on the plan, print its QR.
 *
 * Access requires `doors:manage`; unknown or malformed ids produce a 404 from
 * `DoorDetail`. The body streams behind a `Suspense` skeleton.
 *
 * **Props:**
 * - `params` — Promise of the `id` (door UUID) segment.
 * - `searchParams` — Promise of the `msg` and `error` params.
 * @returns The manage-door page shell.
 */
export default function ManageDoorPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main id="main" className="mx-auto w-full max-w-6xl px-4 py-8">
      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border" aria-busy="true" />
        }
      >
        <DoorDetailLoader params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/**
 * Await the dynamic `id` segment and render `DoorDetail`.
 *
 * Keeps the promise resolution inside the page's `Suspense` boundary.
 *
 * **Props:**
 * - `params` — Promise of the `id` route segment.
 * - `searchParams` — Promise of the `msg` and `error` params.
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
  return <DoorDetail id={id} searchParams={searchParams} />;
}
