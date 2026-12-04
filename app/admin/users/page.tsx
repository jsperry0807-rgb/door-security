import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldAlert, UserPlus, Users } from "lucide-react";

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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PermissionCheckboxes } from "@/components/admin/permission-checkboxes";
import {
  ADMIN_ERROR_MESSAGES,
  ALL_PERMISSIONS,
  listUsers,
  type AdminFailure,
} from "@/lib/admin-users";
import { formatInSchoolZone } from "@/lib/format";
import { getSessionUser } from "@/lib/session";
import { createUserAction } from "./actions";

/** Browser title for the `/admin/users` route. */
export const metadata = { title: "Users" };

/** `?msg=` success codes mapped to confirmation text. */
const SUCCESS_MESSAGES: Record<string, string> = {
  created: "User added.",
  removed: "User removed. Their inspection history is unchanged.",
  disabled: "User disabled; active sessions were ended.",
  reactivated: "User reactivated.",
  "permissions-updated": "Permissions updated.",
};

/**
 * Authorized body of user administration.
 *
 * Redirects anonymous visitors to `/login?next=/admin/users` and renders a
 * denial card for accounts without `users:manage`. Reads `q` (search),
 * `removed` (`"1"` includes soft-deleted accounts), `msg`, and `error` from
 * `searchParams`. Loads `listUsers` (twice when it needs the removed count) and
 * translates failure codes through `ADMIN_ERROR_MESSAGES`. Renders the "Add a
 * user" form (`createUserAction`, with independent `PermissionCheckboxes`), the
 * search box, and a table of accounts with a Manage link. Accounts are created
 * from an email identity; no password is stored here.
 *
 * **Props:**
 * - `searchParams` — Promise of the `q`, `removed`, `msg`, `error` params.
 * @returns The user administration screen or a denial card.
 */
async function UsersScreen({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getSessionUser();
  if (!actor) redirect("/login?next=/admin/users");

  if (!actor.permissions.includes("users:manage")) {
    return (
      <Card role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            Access denied
          </CardTitle>
          <CardDescription>
            {actor.displayName} does not have <code>users:manage</code>.
            Permissions are granted per capability, not by role hierarchy.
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

  const params = await searchParams;
  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value;
  const query = first(params.q) ?? "";
  const showRemoved = first(params.removed) === "1";
  const message = first(params.msg);
  const errorCode = first(params.error);

  const rows = await listUsers(query, { includeRemoved: showRemoved });
  const removedCount = showRemoved
    ? 0
    : (await listUsers(query, { includeRemoved: true })).filter(
        (row) => row.deletedAt !== null,
      ).length;
  const errorMessage = errorCode
    ? (ADMIN_ERROR_MESSAGES[errorCode as AdminFailure] ?? null)
    : null;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            <Users className="size-5" aria-hidden />
            User administration
          </h1>
          <p className="text-sm text-muted-foreground">
            Signed in as {actor.displayName}. Changes apply to the target&apos;s
            next request; disabling ends their active sessions.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild size="sm" variant="outline">
            <Link href="/admin/doors">Doors</Link>
          </Button>
          <Button asChild size="sm" variant="outline">
            <Link href="/admin/audit">Audit log</Link>
          </Button>
        </div>
      </header>

      {message && SUCCESS_MESSAGES[message] ? (
        <Alert role="status">
          <AlertTitle>Done</AlertTitle>
          <AlertDescription>{SUCCESS_MESSAGES[message]}</AlertDescription>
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
          <CardTitle className="flex items-center gap-2 text-base">
            <UserPlus className="size-4" aria-hidden />
            Add a user
          </CardTitle>
          <CardDescription>
            Accounts are created from an organization identity (email). No
            password is stored in this system.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={createUserAction} className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  placeholder="jordan.doe@example.edu"
                  required
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="displayName">Display name</Label>
                <Input
                  id="displayName"
                  name="displayName"
                  placeholder="Jordan Doe"
                />
              </div>
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">Permissions</legend>
              <p className="text-xs text-muted-foreground">
                Each capability is independent. A reporter does not gain report
                access, and a viewer does not gain inspection access.
              </p>
              <PermissionCheckboxes permissions={ALL_PERMISSIONS} />
            </fieldset>

            <Button type="submit" className="self-start">
              Add user
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <CardTitle className="text-base">
              {rows.length} account{rows.length === 1 ? "" : "s"}
            </CardTitle>
            <CardDescription>
              Search by name or email. Disabled accounts keep their inspection
              history.{" "}
              {showRemoved ? (
                <Link
                  href={`/admin/users?${query ? `q=${encodeURIComponent(query)}` : ""}`}
                  className="underline underline-offset-4"
                >
                  Hide removed
                </Link>
              ) : removedCount > 0 ? (
                <Link
                  href={`/admin/users?removed=1${query ? `&q=${encodeURIComponent(query)}` : ""}`}
                  className="underline underline-offset-4"
                >
                  Show {removedCount} removed
                </Link>
              ) : null}
            </CardDescription>
          </div>
          <form action="/admin/users" method="get" className="flex gap-2">
            <Input
              name="q"
              defaultValue={query}
              placeholder="Search name or email"
              className="w-56"
              aria-label="Search users"
            />
            {showRemoved ? <input type="hidden" name="removed" value="1" /> : null}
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
                  <TableHead scope="col">Name</TableHead>
                  <TableHead scope="col">Email</TableHead>
                  <TableHead scope="col">Permissions</TableHead>
                  <TableHead scope="col">Status</TableHead>
                  <TableHead scope="col">Last sign-in</TableHead>
                  <TableHead scope="col">
                    <span className="sr-only">Manage</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="text-muted-foreground">
                      No accounts match “{query}”.
                    </TableCell>
                  </TableRow>
                ) : (
                  rows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="font-medium">
                        {row.displayName}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {row.email}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {row.permissions.length === 0 ? (
                            <span className="text-xs text-muted-foreground">
                              none
                            </span>
                          ) : (
                            row.permissions.map((permission) => (
                              <Badge key={permission} variant="outline">
                                {permission}
                              </Badge>
                            ))
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        {row.deletedAt ? (
                          <Badge variant="outline">Removed</Badge>
                        ) : row.isActive ? (
                          <Badge variant="secondary">Active</Badge>
                        ) : (
                          <Badge variant="destructive">Disabled</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {row.lastSignInAt
                          ? formatInSchoolZone(row.lastSignInAt)
                          : "Never"}
                      </TableCell>
                      <TableCell>
                        <Button asChild size="sm" variant="outline">
                          <Link href={`/admin/users/${row.id}`}>Manage</Link>
                        </Button>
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
 * Route `/admin/users` — list, search, and create accounts.
 *
 * Requires a session with `users:manage`, enforced in `UsersScreen`, which is
 * streamed behind a `Suspense` skeleton.
 *
 * **Props:**
 * - `searchParams` — Promise of the `q`, `removed`, `msg`, `error` params.
 * @returns The user administration page shell.
 */
export default function AdminUsersPage({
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
        <UsersScreen searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
