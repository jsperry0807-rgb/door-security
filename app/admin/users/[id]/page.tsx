import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";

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
import { Separator } from "@/components/ui/separator";
import { ConfirmSubmit } from "@/components/admin/confirm-submit";
import { PermissionCheckboxes } from "@/components/admin/permission-checkboxes";
import {
  ADMIN_ERROR_MESSAGES,
  ALL_PERMISSIONS,
  getUser,
  listAuditEvents,
  type AdminFailure,
} from "@/lib/admin-users";
import { formatInSchoolZone } from "@/lib/format";
import { getSessionUser } from "@/lib/session";
import {
  removeUserAction,
  setUserActiveAction,
  updatePermissionsAction,
} from "../actions";

/** Browser title for the `/admin/users/[id]` manage route. */
export const metadata = { title: "Manage user" };

/** One-line explanation of each capability, shown beside its checkbox. */
const PERMISSION_NOTES: Record<string, string> = {
  "inspections:create": "Scan QR codes and record secured / not secured.",
  "reports:read": "Open the dashboard, map, and door history.",
  "reports:export": "Download CSV reports. Separate from viewing.",
  "users:manage": "Manage accounts, permissions, and access status.",
  "doors:manage": "Manage doors, QR codes, and plan placement.",
};

/** `?msg=` success codes mapped to confirmation text. */
const SUCCESS_MESSAGES: Record<string, string> = {
  "permissions-updated": "Permissions saved. They apply on the next request.",
  disabled: "Account disabled and active sessions ended.",
  reactivated: "Account reactivated.",
};

/**
 * Authorized body of a single user's management screen.
 *
 * Redirects anonymous visitors to `/login?next=/admin/users/<id>` and shows a
 * denial card without `users:manage`. Loads `getUser(id)`; an unknown id calls
 * `notFound()`. Marks the screen with "This is you" when the target is the
 * actor, then pulls the last eight `user`-entity entries from
 * `listAuditEvents(200)`. Three cards let an administrator edit permissions
 * (`updatePermissionsAction`), disable/reactivate access
 * (`setUserActiveAction`), or soft-remove the account (`removeUserAction`),
 * all through `ConfirmSubmit`. Server-side actions enforce the last-admin and
 * self-protection rules described in the Access card.
 *
 * **Props:**
 * - `id` — User UUID from the dynamic route segment.
 * - `searchParams` — Promise of the `msg` and `error` params.
 * @returns The user management screen, a denial card, or a 404.
 */
async function UserDetail({
  id,
  searchParams,
}: {
  id: string;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getSessionUser();
  if (!actor) redirect(`/login?next=/admin/users/${id}`);
  if (!actor.permissions.includes("users:manage")) {
    return (
      <Card role="alert">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldAlert className="size-5 text-destructive" aria-hidden />
            Access denied
          </CardTitle>
          <CardDescription>
            User management requires <code>users:manage</code>.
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
    ? (ADMIN_ERROR_MESSAGES[errorCode as AdminFailure] ?? null)
    : null;

  const user = await getUser(id);
  if (!user) notFound();

  const isSelf = user.id === actor.id;
  const events = (await listAuditEvents(200))
    .filter(
      (event) =>
        event.entityId === user.id && event.entityType === "user",
    )
    .slice(0, 8);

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
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            {user.displayName}
          </h1>
          {user.deletedAt ? (
            <Badge variant="outline">Removed</Badge>
          ) : user.isActive ? (
            <Badge variant="secondary">Active</Badge>
          ) : (
            <Badge variant="destructive">Disabled</Badge>
          )}
          {isSelf ? <Badge variant="outline">This is you</Badge> : null}
        </div>
        <p className="font-mono text-sm text-muted-foreground">{user.email}</p>
      </div>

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
          <CardTitle className="text-base">Details</CardTitle>
          <CardDescription>
            Identity comes from the organization; this system never stores a
            password.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-muted-foreground">Organization ID</dt>
              <dd className="font-mono text-xs">
                {user.externalIdentityId ?? "not linked (local account)"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Last sign-in</dt>
              <dd>
                {user.lastSignInAt
                  ? formatInSchoolZone(user.lastSignInAt)
                  : "Never"}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Permissions</CardTitle>
          <CardDescription>
            Each capability is independent and is checked on every request.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={updatePermissionsAction} className="flex flex-col gap-3">
            <input type="hidden" name="userId" value={user.id} />
            <PermissionCheckboxes
              permissions={ALL_PERMISSIONS}
              selected={user.permissions}
              descriptions={PERMISSION_NOTES}
            />
            <ConfirmSubmit
              message={`Save permissions for ${user.displayName}? This takes effect on their next request.`}
              variant="default"
            >
              Save permissions
            </ConfirmSubmit>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Access</CardTitle>
          <CardDescription>
            Disabling ends active sessions immediately. Removing keeps every
            inspection this account recorded.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {user.isActive && !user.deletedAt ? (
              <form action={setUserActiveAction}>
                <input type="hidden" name="userId" value={user.id} />
                <input type="hidden" name="isActive" value="false" />
                <ConfirmSubmit
                  message={`Disable ${user.displayName}? They will be signed out and unable to submit or view data.`}
                  variant="outline"
                >
                  Disable access
                </ConfirmSubmit>
              </form>
            ) : (
              <form action={setUserActiveAction}>
                <input type="hidden" name="userId" value={user.id} />
                <input type="hidden" name="isActive" value="true" />
                <Button type="submit" size="sm" variant="outline">
                  Reactivate access
                </Button>
              </form>
            )}

            <form action={removeUserAction}>
              <input type="hidden" name="userId" value={user.id} />
              <ConfirmSubmit
                message={`Remove ${user.displayName} from the application? Their inspection history is kept and cannot be restored from here.`}
              >
                <Trash2 className="size-3.5" aria-hidden />
                Remove user
              </ConfirmSubmit>
            </form>
          </div>

          <p className="text-xs text-muted-foreground">
            The last active administrator cannot be disabled, removed, or
            demoted — grant <code>users:manage</code> to someone else first. You
            cannot disable or remove your own account.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent administrative activity</CardTitle>
          <CardDescription>
            Newest first. Audit entries are append-only.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {events.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No administrative changes recorded for this account yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {events.map((event) => (
                <li key={event.id} className="flex flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{event.action}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {formatInSchoolZone(event.occurredAt)}
                      {event.actorName ? ` · by ${event.actorName}` : ""}
                    </span>
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {JSON.stringify(event.after)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <p className="flex items-center gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="size-3" aria-hidden />
        Every change above writes an audit record with actor, target, and
        before/after values.
      </p>
      <Separator />
    </div>
  );
}

/**
 * Route `/admin/users/[id]` — permissions, access, and audit history for a user.
 *
 * Requires `users:manage`; unknown ids 404 from `UserDetail`. The body streams
 * behind a `Suspense` skeleton.
 *
 * **Props:**
 * - `params` — Promise of the `id` (user UUID) segment.
 * - `searchParams` — Promise of the `msg` and `error` params.
 * @returns The manage-user page shell.
 */
export default function ManageUserPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <main id="main" className="mx-auto w-full max-w-4xl px-4 py-8">
      <Suspense
        fallback={
          <div className="h-96 animate-pulse rounded-xl border" aria-busy="true" />
        }
      >
        <UserDetailLoader params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

/**
 * Await the dynamic `id` segment and render `UserDetail`.
 *
 * Keeps the promise resolution inside the page's `Suspense` boundary.
 *
 * **Props:**
 * - `params` — Promise of the `id` route segment.
 * - `searchParams` — Promise of the `msg` and `error` params.
 * @returns The rendered `UserDetail`.
 */
async function UserDetailLoader({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  return <UserDetail id={id} searchParams={searchParams} />;
}
