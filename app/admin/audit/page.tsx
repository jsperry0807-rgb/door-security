import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, History, ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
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
import { listAuditEvents } from "@/lib/admin-users";
import { formatInSchoolZone } from "@/lib/format";
import { getSessionUser } from "@/lib/session";

/** Browser title for the `/admin/audit` route. */
export const metadata = { title: "Audit log" };

/**
 * Authorized body of the audit log.
 *
 * Redirects anonymous visitors to `/login?next=/admin/audit` and renders a
 * denial card without `users:manage`. Calls `listAuditEvents(200)` to fetch the
 * 200 newest administrative events (actor, action, target, and before/after
 * JSON) and renders them as a read-only table; entries are append-only and
 * cannot be edited or deleted from the UI.
 *
 * @returns The audit table, a denial card, or a redirect.
 */
async function AuditScreen() {
  const actor = await getSessionUser();
  if (!actor) redirect("/login?next=/admin/audit");
  if (!actor.permissions.includes("users:manage")) {
    return (
      <Card role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            Access denied
          </CardTitle>
          <CardDescription>
            The audit log requires <code>users:manage</code>.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const events = await listAuditEvents(200);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Link
          href="/admin/users"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          <ArrowLeft className="size-3" aria-hidden />
          Back to users
        </Link>
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <History className="size-5" aria-hidden />
          Audit log
        </h1>
        <p className="text-sm text-muted-foreground">
          Newest first, read-only. Records cannot be edited or deleted through
          the application.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {events.length} recent event{events.length === 1 ? "" : "s"}
          </CardTitle>
          <CardDescription>
            Actor, action, target, and before/after values as stored.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col">When (school time)</TableHead>
                  <TableHead scope="col">Actor</TableHead>
                  <TableHead scope="col">Action</TableHead>
                  <TableHead scope="col">Target</TableHead>
                  <TableHead scope="col">Change</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {events.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-muted-foreground">
                      No administrative activity recorded yet.
                    </TableCell>
                  </TableRow>
                ) : (
                  events.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell className="whitespace-nowrap text-xs">
                        {formatInSchoolZone(event.occurredAt)}
                      </TableCell>
                      <TableCell className="text-sm">
                        {event.actorName ?? "system"}
                        {event.actorEmail ? (
                          <div className="font-mono text-[11px] text-muted-foreground">
                            {event.actorEmail}
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{event.action}</Badge>
                      </TableCell>
                      <TableCell className="font-mono text-[11px]">
                        {event.entityType}
                        {event.entityId ? `:${event.entityId.slice(0, 8)}…` : ""}
                      </TableCell>
                      <TableCell className="max-w-md font-mono text-[11px] text-muted-foreground">
                        {event.before ? (
                          <div>before {JSON.stringify(event.before)}</div>
                        ) : null}
                        {event.after ? (
                          <div>after {JSON.stringify(event.after)}</div>
                        ) : null}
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
 * Route `/admin/audit` — read-only log of administrative changes.
 *
 * Requires a session with `users:manage`. Renders `AuditScreen` inside a
 * `Suspense` skeleton; the table lists the 200 most recent events newest-first.
 *
 * @returns The audit log page shell.
 */
export default function AuditPage() {
  return (
    <main id="main" className="mx-auto w-full max-w-6xl px-4 py-8">
      <Suspense
        fallback={
          <div className="h-80 animate-pulse rounded-xl border" aria-busy="true" />
        }
      >
        <AuditScreen />
      </Suspense>
    </main>
  );
}
