import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ShieldAlert } from "lucide-react";

import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { PrintButton } from "@/components/admin/print-button";
import { listDoorsAdmin } from "@/lib/doors";
import { getSessionUser } from "@/lib/session";

export const metadata = { title: "QR sheet" };

async function Sheet() {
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

  const doors = (await listDoorsAdmin()).filter((door) => door.isActive);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link
          href="/admin/doors"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-3" aria-hidden />
          Back to doors
        </Link>
        <PrintButton />
      </div>

      <div className="print:hidden">
        <h1 className="text-2xl font-semibold tracking-tight">QR sheet</h1>
        <p className="text-sm text-muted-foreground">
          {doors.length} active door{doors.length === 1 ? "" : "s"}. Cut along the
          borders; each label shows the door code and room.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 print:grid-cols-4 print:gap-2">
        {doors.map((door) => (
          <div
            key={door.id}
            className="flex break-inside-avoid flex-col items-center gap-1 rounded-lg border p-3 text-center print:border-black print:p-2"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/doors/${door.id}/qr`}
              alt={`QR code for door ${door.code}`}
              width={160}
              height={160}
              className="size-32 print:size-28"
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
        ))}
      </div>
    </div>
  );
}

export default function PrintSheetPage() {
  return (
    <main id="main" className="mx-auto w-full max-w-5xl px-4 py-8 print:max-w-none print:p-0">
      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border" aria-busy="true" />
        }
      >
        <Sheet />
      </Suspense>
    </main>
  );
}
