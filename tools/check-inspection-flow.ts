/**
 * Exercises the inspection rules directly against the database, without a
 * browser or a running server:
 *
 *   1. a valid submission is stored with a server timestamp
 *   2. resubmitting the same submissionId does not create a second row
 *   3. replaying a submissionId with another door reports the stored row
 *   4. an unknown door code is refused
 *   5. a disabled door is refused
 *   6. an unknown status is refused
 *   7. the 21st submission within a minute is rate limited
 *
 * Temporary rows are removed afterwards (attempts and the temp door are not
 * append-only; the real inspections are marked with a sentinel note).
 *
 *   pnpm tsx tools/check-inspection-flow.ts
 *
 * Reads `.env.local` (optional) and the database named by `DATABASE_URL`. It
 * requires `reporter@example.edu` and at least two active doors from
 * `pnpm db:seed`, and it writes real `inspections` rows tagged with
 * `SENTINEL`.
 *
 * Re-running is safe but not clean: each run adds a handful of sentinel rows to
 * the append-only history by design (they are the proof the rules work). The
 * attempt ledger and temporary door are deleted at the end. A failure means an
 * inspection rule regressed — duplicate, replay, validation, or rate-limit —
 * and the process exits non-zero.
 */
import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import { createInspection, RATE_LIMIT_MAX } from "../lib/inspections";
import { doors, inspections, submissionAttempts, users } from "../db/schema";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/**
 * Note applied to every inspection this script writes.
 *
 * It makes the synthetic rows identifiable in the append-only history, since
 * they cannot be deleted afterwards.
 */
const SENTINEL = "flow-check";

/**
 * Runs the seven inspection rules and prints a PASS/FAIL line per rule.
 *
 * Requires seeded data (`reporter@example.edu` plus two active doors) and a
 * clean attempt ledger for that user, which it clears first. Temp doors and the
 * attempt ledger are removed afterwards; inspection rows remain by design.
 *
 * @throws If seeded data is missing or the database errors mid-run.
 */
async function main(): Promise<void> {
  const db = getDb();
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

  const [user] = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(sql`lower(${users.email}) = 'reporter@example.edu'`)
    .limit(1);

  if (!user) throw new Error("run pnpm db:seed first");

  const activeDoors = await db
    .select({ code: doors.code })
    .from(doors)
    .where(eq(doors.isActive, true))
    .orderBy(doors.code)
    .limit(2);

  const [door] = activeDoors;

  if (!door) throw new Error("no active doors; run pnpm db:seed");

  const otherDoor = activeDoors[1];
  if (!otherDoor) throw new Error("need two active doors for the replay check; run pnpm db:seed");

  // Clean slate for this user's attempt ledger so the limit test is honest.
  await db.delete(submissionAttempts).where(eq(submissionAttempts.userId, user.id));

  /**
   * Counts this user's inspections, used to prove a write did or did not occur.
   *
   * @returns The number of `inspections` rows owned by the seeded reporter.
   */
  async function countInspections(): Promise<number> {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(inspections)
      .where(eq(inspections.userId, user.id));
    return row.count;
  }

  // 1. valid submission
  const submissionId = randomUUID();
  const before = await countInspections();
  const first = await createInspection({
    doorCode: door.code,
    status: "secured",
    submissionId,
    userId: user.id,
    note: SENTINEL,
  });
  const after = await countInspections();

  checks.push({
    name: "valid submission stored",
    ok: first.ok && !first.duplicate && after === before + 1,
    detail: first.ok
      ? `${first.inspectionId.slice(0, 8)}… at ${first.inspectedAt.toISOString()}`
      : first.error,
  });

  // 2. duplicate submission id
  const duplicate = await createInspection({
    doorCode: door.code,
    status: "secured",
    submissionId,
    userId: user.id,
    note: SENTINEL,
  });
  const afterDuplicate = await countInspections();

  checks.push({
    name: "duplicate submit is absorbed",
    ok:
      duplicate.ok &&
      duplicate.duplicate &&
      afterDuplicate === after &&
      duplicate.inspectionId ===
        (first.ok ? first.inspectionId : ""),
    detail: duplicate.ok ? `duplicate=${duplicate.duplicate}` : duplicate.error,
  });

  // 3. replay with a different door: the answer must describe the stored row,
  // including its door, so the confirmation cannot name a door that was never
  // written. The replay also submits the opposite status to make that visible.
  const replaySubmissionId = randomUUID();
  const stored = await createInspection({
    doorCode: door.code,
    status: "secured",
    submissionId: replaySubmissionId,
    userId: user.id,
    note: SENTINEL,
  });
  const replayed = await createInspection({
    doorCode: otherDoor.code,
    status: "not_secured",
    submissionId: replaySubmissionId,
    userId: user.id,
    note: SENTINEL,
  });

  checks.push({
    name: "replay reports stored door",
    ok:
      stored.ok &&
      replayed.ok &&
      replayed.duplicate &&
      replayed.inspectionId === stored.inspectionId &&
      replayed.doorCode === door.code &&
      replayed.status === stored.status,
    detail: replayed.ok
      ? `door=${replayed.doorCode} status=${replayed.status} duplicate=${replayed.duplicate}`
      : replayed.error,
  });

  // 4. unknown door
  const unknown = await createInspection({
    doorCode: "NOT-A-DOOR",
    status: "secured",
    submissionId: randomUUID(),
    userId: user.id,
  });
  checks.push({
    name: "unknown door refused",
    ok: !unknown.ok && unknown.error === "unknown-door",
    detail: unknown.ok ? "accepted" : unknown.error,
  });

  // 5. disabled door
  const [tempDoor] = await db
    .insert(doors)
    .values({
      code: `TMP-${randomUUID().slice(0, 8)}`,
      label: "Temporary disabled door",
      floorId: (await db.select({ id: sql<string>`id` }).from(sql`floors`).limit(1))[0]!.id,
      isActive: false,
    })
    .returning({ id: doors.id, code: doors.code });

  const disabled = await createInspection({
    doorCode: tempDoor.code,
    status: "not_secured",
    submissionId: randomUUID(),
    userId: user.id,
  });
  checks.push({
    name: "disabled door refused",
    ok: !disabled.ok && disabled.error === "inactive-door",
    detail: disabled.ok ? "accepted" : disabled.error,
  });

  // 6. invalid status
  const invalid = await createInspection({
    doorCode: door.code,
    // @ts-expect-error deliberately wrong to prove server-side validation
    status: "open",
    submissionId: randomUUID(),
    userId: user.id,
  });
  checks.push({
    name: "unknown status refused",
    ok: !invalid.ok && invalid.error === "invalid-status",
    detail: invalid.ok ? "accepted" : invalid.error,
  });

  // 7. rate limit
  await db.delete(submissionAttempts).where(eq(submissionAttempts.userId, user.id));
  await db.insert(submissionAttempts).values(
    Array.from({ length: RATE_LIMIT_MAX }, () => ({ userId: user.id })),
  );

  const limited = await createInspection({
    doorCode: door.code,
    status: "secured",
    submissionId: randomUUID(),
    userId: user.id,
  });
  checks.push({
    name: `rate limit at ${RATE_LIMIT_MAX}/min`,
    ok: !limited.ok && limited.error === "rate-limited",
    detail: limited.ok ? "accepted" : limited.error,
  });

  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name.padEnd(30)} ${check.detail}`);
  }

  // Cleanup: temp door and the attempt ledger are safe to delete; the
  // inspections themselves stay (append-only) and are tagged with a note.
  await db.delete(doors).where(eq(doors.id, tempDoor.id));
  await db.delete(submissionAttempts).where(eq(submissionAttempts.userId, user.id));

  const failed = checks.filter((check) => !check.ok).length;
  if (failed > 0) {
    console.error(`\n${failed} failure(s).`);
    process.exitCode = 1;
  } else {
    console.log(`\nInspection flow OK. (${SENTINEL} inspections are left in history by design.)`);
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
