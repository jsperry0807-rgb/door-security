import { NextResponse } from "next/server";
import { z } from "zod";

import { guarded, requirePermission } from "@/lib/authz";
import {
  ADMIN_ERROR_MESSAGES,
  removeUser,
  setUserActive,
  updatePermissions,
} from "@/lib/admin-users";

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
