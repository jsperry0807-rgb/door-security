import { NextResponse } from "next/server";
import { z } from "zod";

import { guarded, requirePermission } from "@/lib/authz";
import {
  ADMIN_ERROR_MESSAGES,
  removeUser,
  setUserActive,
  updatePermissions,
} from "@/lib/admin-users";

/**
 * Body accepted by `PATCH /api/admin/users/:id`. At least one of `permissions`,
 * `isActive`, or `remove: true` must be present, so an empty patch is rejected
 * rather than silently succeeding.
 */
const patchSchema = z
  .object({
    permissions: z.array(z.string()).optional(),
    isActive: z.boolean().optional(),
    remove: z.literal(true).optional(),
  })
  .refine(
    (value) =>
      value.permissions !== undefined ||
      value.isActive !== undefined ||
      value.remove === true,
    { message: "Provide permissions, isActive, or remove" },
  );

/**
 * `PATCH /api/admin/users/:id` — change permissions, activation, or delete an
 * account.
 *
 * Requires `users:manage`, with the actor taken from the session. The body is
 * validated by `patchSchema`; `remove: true` takes precedence, otherwise the
 * supplied fields are applied in order. `lib/admin-users` enforces the
 * last-admin and self-lockout guards inside a transaction, so an administrator
 * cannot strand the deployment without an admin.
 *
 * @param request - JSON body validated by `patchSchema`.
 * @param context - Provides the awaited route `params`, including the user
 *   `id`.
 * @returns `200` JSON `{ removed: true }` or `{ ok: true }`; `400`
 *   `{ error, issues? }` for bad JSON, schema violation, or a domain failure;
 *   or `401`/`403` JSON when authorization fails.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return guarded(async () => {
    const actor = await requirePermission("users:manage");
    const { id } = await context.params;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    if (parsed.data.remove) {
      const result = await removeUser({ actorUserId: actor.id, userId: id });
      if (!result.ok) {
        return NextResponse.json(
          { error: ADMIN_ERROR_MESSAGES[result.error], code: result.error },
          { status: 400 },
        );
      }
      return NextResponse.json({ removed: true });
    }

    if (parsed.data.permissions !== undefined) {
      const result = await updatePermissions({
        actorUserId: actor.id,
        userId: id,
        permissions: parsed.data.permissions,
      });
      if (!result.ok) {
        return NextResponse.json(
          { error: ADMIN_ERROR_MESSAGES[result.error], code: result.error },
          { status: 400 },
        );
      }
    }

    if (parsed.data.isActive !== undefined) {
      const result = await setUserActive({
        actorUserId: actor.id,
        userId: id,
        isActive: parsed.data.isActive,
      });
      if (!result.ok) {
        return NextResponse.json(
          { error: ADMIN_ERROR_MESSAGES[result.error], code: result.error },
          { status: 400 },
        );
      }
    }

    return NextResponse.json({ ok: true });
  });
}
