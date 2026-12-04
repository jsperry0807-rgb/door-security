"use server";

import { redirect } from "next/navigation";

import { createInspection, inspectionSubmissionSchema } from "@/lib/inspections";
import { getSessionUser } from "@/lib/session";

/**
 * State returned to the inspection form when a submit fails.
 *
 * `null` means no error has occurred yet. `doorCode` is echoed back so a failed
 * submit does not clear the user's door selection.
 */
export type SubmitState = {
  error?: string;
  /** Kept so the user's door choice survives a failed submit. */
  doorCode?: string;
} | null;

/**
 * Records an inspection from the public inspection form.
 *
 * Identity and permission come from the session (`getSessionUser`), never from
 * the form: an unauthenticated visitor is redirected to sign-in with a return
 * path, and a user without `inspections:create` is sent to `/access-denied`.
 * Reads `doorCode`, `status`, and `submissionId` from the form, validated by
 * `inspectionSubmissionSchema`.
 *
 * `createInspection` enforces door existence, active status, the two allowed
 * statuses, per-user rate limiting, and `submissionId` idempotency, so a
 * double-tap of the submit button cannot create duplicate rows.
 *
 * @param _previous - Prior `SubmitState` from `useActionState`, unused.
 * @param formData - The submitted inspection form.
 * @returns `SubmitState` with a friendly `error` and preserved `doorCode` on
 *   validation or domain failure. On success it redirects to
 *   `/inspect/submitted?id=…` and never returns a value.
 */
export async function submitInspection(
  _previous: SubmitState,
  formData: FormData,
): Promise<SubmitState> {
  // Identity and permission come from the session, never from the form.
  const user = await getSessionUser();
  const doorCodeFromForm = String(formData.get("doorCode") ?? "");

  if (!user) {
    redirect(
      `/login?next=${encodeURIComponent(`/inspect?door=${doorCodeFromForm}`)}`,
    );
  }

  if (!user.permissions.includes("inspections:create")) {
    redirect("/access-denied");
  }

  const parsed = inspectionSubmissionSchema.safeParse({
    doorCode: formData.get("doorCode"),
    status: formData.get("status"),
    submissionId: formData.get("submissionId"),
  });

  if (!parsed.success) {
    const missingStatus = !formData.get("status");
    return {
      doorCode: doorCodeFromForm,
      error: missingStatus
        ? "Choose Secured or Not Secured before submitting."
        : "That submission was incomplete. Reload the page and try again.",
    };
  }

  const result = await createInspection({
    doorCode: parsed.data.doorCode,
    status: parsed.data.status,
    submissionId: parsed.data.submissionId,
    userId: user.id,
  });

  if (!result.ok) {
    const messages: Record<typeof result.error, string> = {
      "unknown-door":
        "That door code is not recognised. Scan the QR code again or pick the door from the list.",
      "inactive-door":
        "That door is no longer in service. Pick another door or tell an administrator.",
      "rate-limited":
        "Too many submissions in the last minute. Wait a moment and try again.",
      "invalid-status": "Choose Secured or Not Secured before submitting.",
    };

    return { doorCode: parsed.data.doorCode, error: messages[result.error] };
  }

  redirect(`/inspect/submitted?id=${result.inspectionId}`);
}
