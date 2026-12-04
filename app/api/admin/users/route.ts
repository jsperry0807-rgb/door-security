import { NextResponse } from "next/server";
import { z } from "zod";

import { guarded, requirePermission } from "@/lib/authz";
import { ADMIN_ERROR_MESSAGES, createUser, listUsers } from "@/lib/admin-users";

/** Body accepted by `POST /api/admin/users`; permissions must be non-empty. */
const createSchema = z.object({
  email: z.email(),
  displayName: z.string().trim().max(120).optional().default(""),
  permissions: z.array(z.string()).min(1),
});

/**
 * `GET /api/admin/users` — list user accounts for the admin console.
 *
 * Requires `users:manage`. The optional `q` query parameter filters by email
 * or display name, matching what the admin table's search box sends.
 *
 * @param request - Supplies the optional `q` search parameter.
 * @returns `200` JSON `{ users }`, or `401`/`403` JSON when authorization
 *   fails.
 */
export async function GET(request: Request): Promise<Response> {
  return guarded(async () => {
    await requirePermission("users:manage");

    const q = new URL(request.url).searchParams.get("q") ?? "";
    return NextResponse.json({ users: await listUsers(q) });
  });
}

/**
 * `POST /api/admin/users` — create a local account with an initial permission
 * set.
 *
 * Requires `users:manage`; the actor id comes from the session, never from the
 * body, so a caller cannot attribute the audit entry to someone else. The body
 * is parsed with `createSchema` (`email`, optional `displayName`, non-empty
 * `permissions`) and business failures map through `ADMIN_ERROR_MESSAGES`.
 *
 * @param request - JSON body validated by `createSchema`.
 * @returns `201` JSON `{ id }`; `400` `{ error, issues? }` for malformed JSON,
 *   a schema violation, or a domain failure such as `duplicate-email`; or
 *   `401`/`403` JSON when authorization fails.
 */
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
