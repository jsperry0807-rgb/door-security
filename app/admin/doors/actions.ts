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

/**
 * Gate for every door mutation in this module.
 *
 * The session is the only identity source — nothing here reads an actor id from
 * the form. An unauthenticated caller is sent to sign-in with a return path;
 * an authenticated caller without `doors:manage` is sent to `/access-denied`.
 *
 * @param nextPath - Internal path to resume after sign-in, also the denial
 *   fallback context.
 * @returns The authenticated session user, known to hold `doors:manage`.
 */
async function requireDoorAdmin(nextPath: string) {
  const user = await getSessionUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  if (!user.permissions.includes("doors:manage")) redirect("/access-denied");
  return user;
}

/**
 * Parses an optional plan-marker coordinate from the form.
 *
 * An empty field means "no marker" (`null`). A non-numeric value becomes `NaN`
 * so `lib/doors` can reject it as `invalid-marker` instead of silently placing
 * the pin at zero.
 *
 * @param raw - The raw `FormData` entry for `markerX` or `markerY`.
 * @returns The parsed number, `null` when blank, or `NaN` when not numeric.
 */
function marker(raw: FormDataEntryValue | null): number | null {
  const value = String(raw ?? "").trim();
  if (value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

/**
 * Redirects back to an admin page with a query-encoded outcome.
 *
 * Message and error codes travel in the URL rather than return state so the
 * page can render a banner after a plain form POST. `redirect` throws, which is
 * why the return type is `never`.
 *
 * @param path - Internal path to return to.
 * @param outcome - Optional `msg` (success code) and `error` (failure code).
 * @returns Never returns; always throws the Next.js redirect signal.
 */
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

/**
 * Creates a door from the admin form and redirects back to the list.
 *
 * Requires `doors:manage` via `requireDoorAdmin`. Reads `code`, `label`, `room`,
 * `floorId`, `markerX`, and `markerY` from the form; the actor id comes from the
 * session. Validation (code shape, duplicate code, marker bounds, floor
 * presence) happens in `lib/doors`, and its failure codes are forwarded to the
 * page rather than thrown.
 *
 * @param formData - The submitted create-door form.
 * @returns Never returns; redirects to `/admin/doors` with `msg=created` or an
 *   `error` code. The list path is revalidated on success.
 */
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

/**
 * Updates an existing door from the admin detail form.
 *
 * Requires `doors:manage`, checked against the door's own path so sign-in
 * resumes on the detail page. Reads `id`, `code`, `label`, `room`, `floorId`,
 * `markerX`, and `markerY`; the actor id comes from the session. Domain failures
 * (renamed to a duplicate code, invalid marker, …) are returned to the page as
 * an error code.
 *
 * @param formData - The submitted edit-door form, including the door `id`.
 * @returns Never returns; redirects to `/admin/doors/:id` with `msg=saved` or an
 *   `error` code. Both the list and detail paths are revalidated on success.
 */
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

/**
 * Enables or disables a door.
 *
 * Requires `doors:manage`. Reads `id` and a string `isActive` (`"true"` means
 * enable) from the form; the session supplies the actor for the audit log.
 * Disabling is a soft state change, so historical inspections stay intact.
 *
 * @param formData - The submitted enable/disable form.
 * @returns Never returns; redirects to `/admin/doors/:id` with `msg=reactivated`
 *   or `msg=disabled`, or an `error` code.
 */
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
