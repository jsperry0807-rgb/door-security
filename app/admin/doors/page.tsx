import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DoorOpen, Printer, QrCode, ShieldAlert } from "lucide-react";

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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { floorLabel } from "@/lib/format";
import { DOOR_ERROR_MESSAGES, listDoorsAdmin, listFloors, type DoorFailure } from "@/lib/doors";
import { getSessionUser } from "@/lib/session";
import { createDoorAction } from "./actions";

/** Browser title for the `/admin/doors` route. */
export const metadata = { title: "Doors" };

/** `?msg=` success codes mapped to confirmation text. */
const SUCCESS: Record<string, string> = {
  created: "Door added.",
  saved: "Door saved.",
  disabled: "Door disabled. Existing inspections are unchanged.",
  reactivated: "Door reactivated.",
};

/**
 * Authorized body of door administration.
 *
 * Redirects anonymous visitors to `/login?next=/admin/doors` and renders a
 * denial card without `doors:manage`. Reads `q` (search), `msg` (success code),
 * and `error` (failure code, translated through `DOOR_ERROR_MESSAGES`) from
 * `searchParams`, then loads `listDoorsAdmin(query)` and `listFloors()` in
 * parallel. Renders the "Add a door" form (posting to `createDoorAction`), the
 * search box, and the door table with Manage / Print / QR actions. Doors are
 * disabled rather than deleted, so inspection history is preserved.
 *
 * **Props:**
 * - `searchParams` — Promise of the `q`, `msg`, and `error` params.
 * @returns The management screen or a denial card.
 */
async function DoorsScreen({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin/doors");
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

  const query = first(params.q) ?? "";
  const message = first(params.msg);
  const errorCode = first(params.error);
  const errorMessage = errorCode
    ? (DOOR_ERROR_MESSAGES[errorCode as DoorFailure] ?? null)
    : null;

  const [rows, floors] = await Promise.all([listDoorsAdmin(query), listFloors()]);
  const placed = rows.filter((row) => row.markerX !== null).length;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <DoorOpen className="size-5" aria-hidden />
            Door management
          </h1>
          <p className="text-sm text-muted-foreground">
            {rows.length} door{rows.length === 1 ? "" : "s"} · {placed} placed on
            a plan. Doors are disabled, never deleted.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href="/admin/doors/print">
              <Printer className="size-4" aria-hidden />
              Print QR sheet
            </Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/admin/users">Users</Link>
          </Button>
        </div>
      </header>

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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add a door</CardTitle>
          <CardDescription>
            The code is the stable identifier printed in the QR code. Place it on
            the plan afterwards.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={createDoorAction} className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="code">Door code</Label>
                <Input id="code" name="code" placeholder="D114" required />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="label">Label</Label>
                <Input id="label" name="label" placeholder="IT Manager" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="room">Room</Label>
                <Input id="room" name="room" placeholder="D114" />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="floorId">Floor</Label>
                <Select name="floorId" defaultValue={floors[0]?.id}>
                  <SelectTrigger id="floorId">
                    <SelectValue placeholder="Select a floor" />
                  </SelectTrigger>
                  <SelectContent>
                    {floors.map((floor) => (
                      <SelectItem key={floor.id} value={floor.id}>
                        {floorLabel(floor.building, floor.name)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Button type="submit" className="self-start">
              Add door
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <CardTitle className="text-base">Doors</CardTitle>
            <CardDescription>
              Manage a door to edit it, place it on the plan, or print its QR
              code.
            </CardDescription>
          </div>
          <form action="/admin/doors" method="get" className="flex gap-2">
            <Input
              name="q"
              defaultValue={query}
              placeholder="Search code, label, room"
              className="w-56"
              aria-label="Search doors"
            />
            <Button type="submit" size="sm" variant="outline">
              Search
            </Button>
          </form>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">Code</TableHead>
                  <TableHead scope="col">Label</TableHead>
                  <TableHead scope="col">Room</TableHead>
                  <TableHead scope="col">Floor</TableHead>
                  <TableHead scope="col">On plan</TableHead>
                  <TableHead scope="col">Status</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={7} className="text-muted-foreground">
                      {query
                        ? `No doors match “${query}”.`
                        : "No doors yet. Add your first door above — the code is what the QR label will contain."}
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-mono font-semibold">
                        {row.code}
                      </TableCell>
                      <TableCell>{row.label}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {row.room ?? "—"}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {row.floorName}
                      </TableCell>
                      <TableCell>
                        {row.markerX !== null ? (
                          <Badge variant="secondary">Placed</Badge>
                        ) : (
                          <Badge variant="outline">Not placed</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {row.isActive ? (
                          <Badge variant="secondary">Active</Badge>
                        ) : (
                          <Badge variant="destructive">Disabled</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-2">
                          <Button asChild size="sm" variant="outline">
                            <Link href={`/admin/doors/${row.id}`}>Manage</Link>
                          </Button>
                          <Button asChild size="sm" variant="ghost">
                            <Link
                              href={`/admin/doors/print?door=${row.id}`}
                              aria-label={`Print label for ${row.code}`}
                            >
                              <Printer className="size-3.5" aria-hidden />
                              Print
                            </Link>
                          </Button>
                          <Button asChild size="sm" variant="ghost">
                            <a
                              href={`/api/doors/${row.id}/qr`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <QrCode className="size-3.5" aria-hidden />
                              QR
                            </a>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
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
 * Route `/admin/doors` — list, add, and search doors.
 *
 * Requires a session with `doors:manage` (checked in `DoorsScreen`), which is
 * streamed inside a `Suspense` skeleton.
 *
 * **Props:**
 * - `searchParams` — Promise of the `q`, `msg`, and `error` params.
 * @returns The door management page shell.
 */
export default function DoorsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main id="main" className="mx-auto w-full max-w-6xl px-4 py-8">
      <Suspense
        fallback={
          <div className="h-80 animate-pulse rounded-xl border" aria-busy="true" />
        }
      >
        <DoorsScreen searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
