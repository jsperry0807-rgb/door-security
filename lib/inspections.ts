import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";

import { getDb } from "./db";
import { doors, inspections, submissionAttempts } from "../db/schema";
import type { InspectionStatus } from "../db/schema";

/**
 * Sliding window, in seconds, over which submissions are counted.
 *
 * Counted with the database clock (`now()`) so app-server and database clocks
 * cannot disagree about the window.
 */
export const RATE_LIMIT_WINDOW_SECONDS = 60;

/**
 * Maximum accepted submissions per user per window.
 *
 * Twenty per minute comfortably covers a person walking a route while stopping
 * scripted abuse. Rejected attempts are recorded in `submission_attempts` so
 * they still count against the limit, but never touch inspection history.
 */
export const RATE_LIMIT_MAX = 20;

/**
 * Request schema shared by the real submission action and the demo one.
 *
 * `submissionId` is a client-generated UUID used as an idempotency key; the
 * unique index on `inspections.submission_id` makes a double submit a no-op.
 */
export const inspectionSubmissionSchema = z.object({
  doorCode: z.string().trim().min(1).max(32),
  status: z.enum(["secured", "not_secured"]),
  submissionId: z.uuid(),
});

/**
 * Validated input for `createInspection`.
 *
 * `userId` comes from the session, never from the form. `note` is optional
 * free text and is stored as-is.
 */
export type CreateInspectionInput = {
  doorCode: string;
  status: InspectionStatus;
  /** Client-generated idempotency key, unique per logical submission. */
  submissionId: string;
  userId: string;
  note?: string;
};

/**
 * Outcome of a submission.
 *
 * On success, `duplicate` is true when the `submissionId` already existed and
 * the stored row (not the request) is echoed back.
 */
export type CreateInspectionResult =
  | {
      ok: true;
      inspectionId: string;
      inspectedAt: Date;
      doorCode: string;
      doorLabel: string;
      status: InspectionStatus;
      duplicate: boolean;
    }
  | {
      ok: false;
      error:
        | "unknown-door"
        | "inactive-door"
        | "rate-limited"
        | "invalid-status";
    };

/**
 * The one write path for inspections. Kept out of the server action so the
 * rules below can be tested directly:
 *
 * - the door must exist and still be active
 * - the status is one of exactly two values
 * - `submissionId` is unique, so a double submit cannot create two rows
 * - the timestamp is assigned by the database, never by the caller
 * - at most RATE_LIMIT_MAX submissions per user per minute
 *
 * Door lookup is case-insensitive because codes arrive from QR readers and
 * handwritten entry. Idempotent replay returns the stored row rather than an
 * error, so a network retry still reaches the confirmation screen.
 *
 * @param input - Validated submission payload.
 * @param executor - Database or transaction handle; injectable for tests.
 * @returns The stored or previously stored inspection, or a typed failure.
 */
export async function createInspection(
  input: CreateInspectionInput,
  executor: {
    select: ReturnType<typeof getDb>["select"];
    insert: ReturnType<typeof getDb>["insert"];
  } = getDb(),
): Promise<CreateInspectionResult> {
  if (input.status !== "secured" && input.status !== "not_secured") {
    return { ok: false, error: "invalid-status" };
  }

  const db = executor;

  const [door] = await db
    .select({
      id: doors.id,
      code: doors.code,
      label: doors.label,
      isActive: doors.isActive,
    })
    .from(doors)
    // Case-insensitive, like every other door lookup: a QR reader or a person
    // typing "d114" must find "D114".
    .where(sql`lower(${doors.code}) = ${input.doorCode.trim().toLowerCase()}`)
    .limit(1);

  if (!door) return { ok: false, error: "unknown-door" };
  if (!door.isActive) return { ok: false, error: "inactive-door" };

  // Rate limit on a dedicated ledger: rejected attempts must not pollute the
  // append-only inspection history.
  const [recent] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(submissionAttempts)
    .where(
      and(
        eq(submissionAttempts.userId, input.userId),
        sql`${submissionAttempts.attemptedAt} > now() - make_interval(secs => ${RATE_LIMIT_WINDOW_SECONDS})`,
      ),
    );

  if (recent.count >= RATE_LIMIT_MAX) {
    return { ok: false, error: "rate-limited" };
  }

  const inserted = await db
    .insert(inspections)
    .values({
      doorId: door.id,
      userId: input.userId,
      status: input.status,
      submissionId: input.submissionId,
      note: input.note,
    })
    .onConflictDoNothing({ target: inspections.submissionId })
    .returning({
      id: inspections.id,
      inspectedAt: inspections.inspectedAt,
    });

  if (inserted[0]) {
    await db
      .insert(submissionAttempts)
      .values({ userId: input.userId, attemptedAt: inserted[0].inspectedAt });

    return {
      ok: true,
      inspectionId: inserted[0].id,
      inspectedAt: inserted[0].inspectedAt,
      doorCode: door.code,
      doorLabel: door.label,
      status: input.status,
      duplicate: false,
    };
  }

  // Same submission id already stored: return that row so a retried request
  // still lands on the confirmation screen instead of an error. The stored row
  // wins over the request: a replay may name a different door or status, and
  // the confirmation must describe what is actually in the database.
  const [existing] = await db
    .select({
      id: inspections.id,
      inspectedAt: inspections.inspectedAt,
      status: inspections.status,
      doorCode: doors.code,
      doorLabel: doors.label,
    })
    .from(inspections)
    .innerJoin(doors, eq(doors.id, inspections.doorId))
    .where(eq(inspections.submissionId, input.submissionId))
    .limit(1);

  if (!existing) {
    return { ok: false, error: "unknown-door" };
  }

  return {
    ok: true,
    inspectionId: existing.id,
    inspectedAt: existing.inspectedAt,
    doorCode: existing.doorCode,
    doorLabel: existing.doorLabel,
    status: existing.status,
    duplicate: true,
  };
}
