import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ShieldAlert } from "lucide-react";

import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PrintButton } from "@/components/admin/print-button";
import {
  getDoorAdmin,
  listDoorsAdmin,
  type DoorAdminItem,
} from "@/lib/doors";
import { getSessionUser } from "@/lib/session";

/** Browser title for the `/admin/doors/print` sheet. */
export const metadata = { title: "QR sheet" };

/** Strict UUID shape used to validate the optional `?door=` id. */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * One printable QR label for a door.
 *
 * Shows the generated QR image (served by `/api/doors/<id>/qr`), the door code,
 * room/label line, and a "Scan to report" caption. Print-specific classes strip
 * card colors and shrink the QR; `break-inside-avoid` keeps a label from being
 * split across pages.
 *
 * **Props:**
 * - `door` — Door row supplying id, code, room, and label.
 * - `large` — Renders the single-door variant at a bigger size.
 * @returns The label card.
 */
function DoorLabel({
  door,
  large = false,
}: {
  door: DoorAdminItem;
  large?: boolean;
}) {
  return (
    <div className="flex break-inside-avoid flex-col items-center gap-1 rounded-lg border p-3 text-center print:border-black print:p-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/api/doors/${door.id}/qr`}
        alt={`QR code for door ${door.code}`}
        width={large ? 192 : 160}
        height={large ? 192 : 160}
        className={large ? "size-48 print:size-40" : "size-32 print:size-28"}
      />
      <p className="font-mono text-lg font-bold leading-none">{door.code}</p>
      <p className="text-xs leading-tight">
        {door.room ? `${door.room} · ` : ""}
        {door.label}
      </p>
      <p className="text-[10px] uppercase tracking-wide text-muted-foreground print:text-black">
        Scan to report
      </p>
    </div>
  );
}

/**
 * Authorized body of the printable QR sheet.
 *
 * Redirects anonymous visitors to `/login?next=/admin/doors/print` and shows a
 * denial card without `doors:manage`. An optional `?door=<uuid>` selects a single
 * label: a malformed id or an id that no longer exists triggers `notFound()`.
 * Without the param it lists every active door. With one door selected, a
 * disabled door's sheet still prints but the on-screen header warns that scans
 * will be refused. The back link and `PrintButton` are hidden when printing.
 *
 * **Props:**
 * - `searchParams` — Promise of the optional `door` param.
 * @returns The label sheet, a denial card, or a 404.
 */
async function Sheet({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin/doors/print");
  if (!user.permissions.includes("doors:manage")) {
    return (
      <Card role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            Access denied
          </CardTitle>
          <CardDescription>
            Printing QR codes requires <code>doors:manage</code>.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const params = await searchParams;
  const doorParam = params.door;
  const doorId = (Array.isArray(doorParam) ? doorParam[0] : doorParam)?.trim();

  if (doorId && !UUID_PATTERN.test(doorId)) notFound();

  const singleDoor = doorId ? await getDoorAdmin(doorId) : null;
  if (doorId && !singleDoor) notFound();

  const doors = singleDoor
    ? [singleDoor]
    : (await listDoorsAdmin()).filter((door) => door.isActive);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link
          href={singleDoor ? `/admin/doors/${singleDoor.id}` : "/admin/doors"}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-3" aria-hidden />
          {singleDoor ? "Back to door" : "Back to doors"}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {singleDoor ? (
            <Link
              href="/admin/doors/print"
              className="text-sm text-muted-foreground underline-offset-4 hover:underline"
            >
              Print all doors
            </Link>
          ) : null}
          <PrintButton />
        </div>
      </div>

      <div className="print:hidden">
        <h1 className="text-2xl font-semibold tracking-tight">
          {singleDoor ? "Door label" : "QR sheet"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {singleDoor ? (
            <>
              {singleDoor.code}
              {singleDoor.room ? ` · ${singleDoor.room}` : ""} ·{" "}
              {singleDoor.label}. Cut along the border and attach it beside the
              door.
            </>
          ) : (
            <>
              {doors.length} active door{doors.length === 1 ? "" : "s"}. Cut
              along the borders; each label shows the door code and room.
            </>
          )}
        </p>
        {singleDoor && !singleDoor.isActive ? (
          <p className="mt-1 text-sm text-destructive">
            This door is disabled. Its QR code is refused until the door is
            reactivated.
          </p>
        ) : null}
      </div>

      {singleDoor ? (
        <div className="mx-auto w-full max-w-xs print:mx-0">
          <DoorLabel door={singleDoor} large />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 print:grid-cols-4 print:gap-2">
          {doors.map((row) => (
            <DoorLabel key={row.id} door={row} />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Route `/admin/doors/print` — printable sheet of door QR labels.
 *
 * Requires a session with `doors:manage`. The `main` element widens and drops
 * padding under `print:` so the browser printout is edge-to-edge. The body
 * streams from `Sheet` behind a `Suspense` skeleton.
 *
 * **Props:**
 * - `searchParams` — Promise of the optional `door` param.
 * @returns The print sheet page shell.
 */
export default function PrintSheetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main id="main" className="mx-auto w-full max-w-5xl px-4 py-8 print:max-w-none print:p-0">
      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border" aria-busy="true" />
        }
      >
        <Sheet searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
