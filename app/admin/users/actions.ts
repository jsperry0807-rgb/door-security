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

function permissionsFrom(formData: FormData): string[] {
  return formData.getAll("permissions").map(String);
}

function backTo(path: string, outcome: { msg?: string; error?: AdminFailure }): never {
  const params = new URLSearchParams();
  if (outcome.msg) params.set("msg", outcome.msg);
  if (outcome.error) params.set("error", outcome.error);
  const query = params.toString();
  redirect(query ? `${path}?${query}` : path);
}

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
