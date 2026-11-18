import { NextResponse } from "next/server";
import { z } from "zod";

import { guarded, requirePermission } from "@/lib/authz";
import { ADMIN_ERROR_MESSAGES, createUser, listUsers } from "@/lib/admin-users";

const createSchema = z.object({
  email: z.email(),
  displayName: z.string().trim().max(120).optional().default(""),
  permissions: z.array(z.string()).min(1),
});

export async function GET(request: Request): Promise<Response> {
  return guarded(async () => {
    await requirePermission("users:manage");

    const q = new URL(request.url).searchParams.get("q") ?? "";
    return NextResponse.json({ users: await listUsers(q) });
  });
}

export async function POST(request: Request): Promise<Response> {
  return guarded(async () => {
    const actor = await requirePermission("users:manage");

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const parsed = createSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request", issues: parsed.error.issues },
        { status: 400 },
      );
    }

    const result = await createUser({
      actorUserId: actor.id,
      email: parsed.data.email,
      displayName: parsed.data.displayName,
      permissions: parsed.data.permissions,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: ADMIN_ERROR_MESSAGES[result.error], code: result.error },
        { status: 400 },
      );
    }

    return NextResponse.json({ id: result.data.id }, { status: 201 });
  });
}
