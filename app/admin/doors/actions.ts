"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getSessionUser } from "@/lib/session";
import {
  createDoor,
  setDoorActive,
  updateDoor,
  type DoorFailure,
} from "@/lib/doors";

async function requireDoorAdmin(nextPath: string) {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  if (!user.permissions.includes("doors:manage")) redirect("/access-denied");
  return user;
}

function marker(raw: FormDataEntryValue | null): number | null {
  const value = String(raw ?? "").trim();
  if (value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function backTo(
  path: string,
  outcome: { msg?: string; error?: DoorFailure },
): never {
  const params = new URLSearchParams();
  if (outcome.msg) params.set("msg", outcome.msg);
  if (outcome.error) params.set("error", outcome.error);
  const query = params.toString();
  redirect(query ? `${path}?${query}` : path);
}

export async function createDoorAction(formData: FormData): Promise<never> {
  const actor = await requireDoorAdmin("/admin/doors");

  const result = await createDoor({
    actorUserId: actor.id,
    code: String(formData.get("code") ?? ""),
    label: String(formData.get("label") ?? ""),
    room: String(formData.get("room") ?? ""),
    floorId: String(formData.get("floorId") ?? ""),
    markerX: marker(formData.get("markerX")),
    markerY: marker(formData.get("markerY")),
  });

  if (!result.ok) backTo("/admin/doors", { error: result.error });

  revalidatePath("/admin/doors");
  backTo("/admin/doors", { msg: "created" });
}

export async function updateDoorAction(formData: FormData): Promise<never> {
  const id = String(formData.get("id") ?? "");
  const actor = await requireDoorAdmin(`/admin/doors/${id}`);

  const result = await updateDoor({
    actorUserId: actor.id,
    id,
    code: String(formData.get("code") ?? ""),
    label: String(formData.get("label") ?? ""),
    room: String(formData.get("room") ?? ""),
    floorId: String(formData.get("floorId") ?? ""),
    markerX: marker(formData.get("markerX")),
    markerY: marker(formData.get("markerY")),
  });

  if (!result.ok) backTo(`/admin/doors/${id}`, { error: result.error });

  revalidatePath("/admin/doors");
  revalidatePath(`/admin/doors/${id}`);
  backTo(`/admin/doors/${id}`, { msg: "saved" });
}

export async function setDoorActiveAction(formData: FormData): Promise<never> {
  const id = String(formData.get("id") ?? "");
  const isActive = String(formData.get("isActive") ?? "") === "true";
  const actor = await requireDoorAdmin(`/admin/doors/${id}`);

  const result = await setDoorActive({ actorUserId: actor.id, id, isActive });

  if (!result.ok) backTo(`/admin/doors/${id}`, { error: result.error });

  revalidatePath("/admin/doors");
  revalidatePath(`/admin/doors/${id}`);
  backTo(`/admin/doors/${id}`, {
    msg: isActive ? "reactivated" : "disabled",
  });
}
