"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSessionUser } from "@/lib/session";
import {
  createUser,
  removeUser,
  setUserActive,
  updatePermissions,
  type AdminFailure,
} from "@/lib/admin-users";

/**
 * Gate for every user-administration action in this module.
 *
 * Identity comes from the session only. A missing session redirects to
 * `/login` with a return path; a session without `users:manage` redirects to
 * `/access-denied`.
 *
 * @param nextPath - Internal path to resume after sign-in.
 * @returns The authenticated session user, known to hold `users:manage`.
 */
async function requireAdmin(nextPath: string) {
  const user = await getSessionUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }
  if (!user.permissions.includes("users:manage")) {
    redirect("/access-denied");
  }
  return user;
}

/**
 * Reads every checked `permissions` checkbox from the form.
 *
 * Returns an array rather than a single value because the admin UI uses a
 * multi-select. `lib/admin-users` normalises the list against the known
 * catalogue and rejects an empty selection.
 *
 * @param formData - The submitted user form.
 * @returns Raw permission keys, possibly with duplicates or unknown values.
 */
function permissionsFrom(formData: FormData): string[] {
  return formData.getAll("permissions").map(String);
}

/**
 * Redirects back to an admin page with a query-encoded outcome.
 *
 * `redirect` throws, hence the `never` return type. Keeping the outcome in the
 * URL means the page can show a banner without holding server state.
 *
 * @param path - Internal path to return to.
 * @param outcome - Optional `msg` (success code) and `error` (failure code).
 * @returns Never returns; always throws the Next.js redirect signal.
 */
function backTo(path: string, outcome: { msg?: string; error?: AdminFailure }): never {
  const params = new URLSearchParams();
  if (outcome.msg) params.set("msg", outcome.msg);
  if (outcome.error) params.set("error", outcome.error);
  const query = params.toString();
  redirect(query ? `${path}?${query}` : path);
}

/**
 * Creates a local user account from the admin form.
 *
 * Requires `users:manage`; the actor id comes from the session, so the audit
 * trail cannot be spoofed. Reads `email`, `displayName`, and all `permissions`
 * checkboxes. Duplicate emails, invalid addresses, and empty permission sets
 * come back as error codes from `lib/admin-users`.
 *
 * @param formData - The submitted create-user form.
 * @returns Never returns; redirects to `/admin/users` with `msg=created` or an
 *   `error` code. The list path is revalidated on success.
 */
export async function createUserAction(formData: FormData): Promise<never> {
  const actor = await requireAdmin("/admin/users");

  const result = await createUser({
    actorUserId: actor.id,
    email: String(formData.get("email") ?? ""),
    displayName: String(formData.get("displayName") ?? ""),
    permissions: permissionsFrom(formData),
  });

  if (!result.ok) {
    backTo("/admin/users", { error: result.error });
  }

  revalidatePath("/admin/users");
  backTo("/admin/users", { msg: "created" });
}

/**
 * Replaces a user's permission set with the checked boxes.
 *
 * Requires `users:manage`; the actor id comes from the session. Reads `userId`
 * and every `permissions` entry. `lib/admin-users` refuses to remove the last
 * active administrator and refuses self-demotion, so the console cannot lock
 * everyone out.
 *
 * @param formData - The submitted permissions form.
 * @returns Never returns; redirects to `/admin/users/:id` with
 *   `msg=permissions-updated` or an `error` code. List and detail paths are
 *   revalidated on success.
 */
export async function updatePermissionsAction(formData: FormData): Promise<never> {
  const userId = String(formData.get("userId") ?? "");
  const actor = await requireAdmin(`/admin/users/${userId}`);

  const result = await updatePermissions({
    actorUserId: actor.id,
    userId,
    permissions: permissionsFrom(formData),
  });

  if (!result.ok) {
    backTo(`/admin/users/${userId}`, { error: result.error });
  }

  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${userId}`);
  backTo(`/admin/users/${userId}`, { msg: "permissions-updated" });
}

/**
 * Enables or disables a user account.
 *
 * Requires `users:manage`; deactivation takes effect on the user's next request
 * because sessions are database-backed. Reads `userId` and a string `isActive`
 * (`"true"` means enable). The last-admin and self-lockout guards live in
 * `lib/admin-users`.
 *
 * @param formData - The submitted enable/disable form.
 * @returns Never returns; redirects to `/admin/users/:id` with
 *   `msg=reactivated` or `msg=disabled`, or an `error` code.
 */
export async function setUserActiveAction(formData: FormData): Promise<never> {
  const userId = String(formData.get("userId") ?? "");
  const isActive = String(formData.get("isActive") ?? "") === "true";
  const actor = await requireAdmin(`/admin/users/${userId}`);

  const result = await setUserActive({
    actorUserId: actor.id,
    userId,
    isActive,
  });

  if (!result.ok) {
    backTo(`/admin/users/${userId}`, { error: result.error });
  }

  revalidatePath("/admin/users");
  revalidatePath(`/admin/users/${userId}`);
  backTo(`/admin/users/${userId}`, {
    msg: isActive ? "reactivated" : "disabled",
  });
}

/**
 * Soft-deletes a user account.
 *
 * Requires `users:manage`; the actor id comes from the session. Reads `userId`
 * from the form. `lib/admin-users` refuses to remove the last active
 * administrator or the caller's own account, and the delete is soft so the
 * audit history keeps its foreign keys.
 *
 * @param formData - The submitted remove-user form.
 * @returns Never returns; redirects to `/admin/users` with `msg=removed` or an
 *   `error` code. The list path is revalidated on success.
 */
export async function removeUserAction(formData: FormData): Promise<never> {
  const userId = String(formData.get("userId") ?? "");
  const actor = await requireAdmin(`/admin/users/${userId}`);

  const result = await removeUser({ actorUserId: actor.id, userId });

  if (!result.ok) {
    backTo(`/admin/users/${userId}`, { error: result.error });
  }

  revalidatePath("/admin/users");
  backTo("/admin/users", { msg: "removed" });
}
