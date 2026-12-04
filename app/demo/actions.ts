"use server";

import { redirect } from "next/navigation";
import { sql } from "drizzle-orm";

import { getDemoDb } from "@/lib/db";
import {
  createInspection,
  inspectionSubmissionSchema,
} from "@/lib/inspections";
import { users } from "@/db/schema";
import type { SubmitState } from "@/app/inspect/actions";

/**
 * Records an inspection against the demo database from the public demo form.
 *
 * Demo submissions write to the demo database only. Read the connection on the
 * server, not from the cookie or the form: a demo visitor cannot influence which
 * database this lands in.
 *
 * Reads `doorCode`, `status`, and `submissionId`, validated by the shared
 * `inspectionSubmissionSchema`. The acting user is the seeded
 * `reporter@example.edu` account, looked up server side, because demo visitors
 * have no session.
 *
 * @param _previous - Prior `SubmitState` from `useActionState`, unused.
 * @param formData - The submitted demo inspection form.
 * @returns `SubmitState` with a demo-specific `error` and preserved `doorCode`
 *   on failure. On success it redirects to `/demo?recorded=…&door=…`.
 */
export async function demoSubmitInspection(
  _previous: SubmitState,
  formData: FormData,
): Promise<SubmitState> {
  const db = getDemoDb();
  if (!db) {
    return { error: "The demo database is not configured on this server." };
  }

  const doorCode = String(formData.get("doorCode") ?? "");

  const parsed = inspectionSubmissionSchema.safeParse({
    doorCode: formData.get("doorCode"),
    status: formData.get("status"),
    submissionId: formData.get("submissionId"),
  });

  if (!parsed.success) {
    return {
      doorCode,
      error: !formData.get("status")
        ? "Choose Secured or Not Secured before submitting."
        : "That submission was incomplete. Reload the page and try again.",
    };
  }

  const [reporter] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = 'reporter@example.edu'`)
    .limit(1);

  if (!reporter) {
    return {
      doorCode,
      error: "The demo database has no reporter account. Run `pnpm db:demo:setup`.",
    };
  }

  const result = await createInspection(
    {
      doorCode: parsed.data.doorCode,
      status: parsed.data.status,
      submissionId: parsed.data.submissionId,
      userId: reporter.id,
    },
    db,
  );

  if (!result.ok) {
    const messages: Record<typeof result.error, string> = {
      "unknown-door":
        "That door is not in the demo data. Pick a door from the list.",
      "inactive-door": "That door is disabled in the demo data.",
      "rate-limited":
        "Too many demo submissions in the last minute. Wait a moment and try again.",
      "invalid-status": "Choose Secured or Not Secured before submitting.",
    };

    return { doorCode, error: messages[result.error] };
  }

  redirect(
    `/demo?recorded=${result.inspectionId}&door=${encodeURIComponent(result.doorCode)}`,
  );
}
