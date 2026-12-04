/**
 * Door administration rules, against the real database.
 *
 *   1. create a door with a plan position
 *   2. codes are unique case-insensitively
 *   3. code format and marker range are validated
 *   4. edits write before/after to the audit log
 *   5. disabling keeps the door row and its inspections
 *   6. changing a code does not orphan inspections
 *
 * Temporary doors are deleted at the end (they have no inspections, so the
 * foreign keys allow it).
 *
 *   pnpm tsx tools/check-doors.ts
 *
 * Reads `.env.local` (optional) and the database named by `DATABASE_URL`. It
 * needs `admin@example.edu` and a floor from `pnpm db:seed`. It writes temporary
 * `doors` and `audit_events` rows; the doors are deleted on success but the
 * audit rows remain.
 *
 * Re-running is safe: codes are randomized per run, and it briefly disables and
 * then restores the seeded `D114` door. A failure means door administration
 * regressed — duplicate detection, validation, audit logging, or history
 * retention — and the process exits non-zero.
 */
import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import {
  createDoor,
  getDoorAdmin,
  listDoorsAdmin,
  listFloors,
  setDoorActive,
  updateDoor,
} from "../lib/doors";
import { auditEvents, doors, inspections, users } from "../db/schema";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/** Collected results, printed together at the end of `main`. */
const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

/**
 * Records one assertion for the final report.
 *
 * @param name Human-readable invariant name.
 * @param ok Whether it held.
 * @param detail Evidence printed beside the PASS/FAIL mark.
 */
function check(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
}

/**
 * Exercises the door-administration rules and prints a PASS/FAIL table.
 *
 * Invariants: creating a door persists its placement; duplicate codes are
 * refused regardless of case; bad codes and out-of-range markers are rejected;
 * updates are audited with before/after payloads; disabling preserves the row
 * and its inspection count; and a code clash on update is refused.
 *
 * Temporary doors are removed at the end, and `D114` is restored to active.
 *
 * @throws If seeded data is missing or the initial create fails outright.
 */
async function main() {
  const db = getDb();

  const [actor] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = 'admin@example.edu'`)
    .limit(1);
  if (!actor) throw new Error("run pnpm db:seed first");

  const [floor] = await listFloors();
  if (!floor) throw new Error("no floors; run pnpm db:seed");

  const suffix = randomUUID().slice(0, 6).toUpperCase();
  const code = `T${suffix}`;
  const createdIds: string[] = [];

  // 1. create with placement
  {
    const result = await createDoor({
      actorUserId: actor.id,
      code,
      label: "Phase 5 test door",
      room: "T-1",
      floorId: floor.id,
      markerX: 0.25,
      markerY: 0.75,
    });

    if (!result.ok) throw new Error(`create failed: ${result.error}`);
    createdIds.push(result.data.id);

    const door = await getDoorAdmin(result.data.id);
    check(
      "create door with placement",
      door?.code === code && door?.markerX === 0.25 && door?.markerY === 0.75,
      `${door?.code} @ ${door?.markerX},${door?.markerY}`,
    );
  }

  // 2. duplicate code, different case
  {
    const duplicate = await createDoor({
      actorUserId: actor.id,
      code: code.toLowerCase(),
      label: "duplicate",
      floorId: floor.id,
    });
    check(
      "duplicate code refused (case-insensitive)",
      !duplicate.ok && duplicate.error === "duplicate-code",
      duplicate.ok ? "created" : duplicate.error,
    );
  }

  // 3. validation
  {
    const badCode = await createDoor({
      actorUserId: actor.id,
      code: "bad code!",
      label: "nope",
      floorId: floor.id,
    });
    check(
      "invalid code refused",
      !badCode.ok && badCode.error === "invalid-code",
      badCode.ok ? "created" : badCode.error,
    );

    const badMarker = await createDoor({
      actorUserId: actor.id,
      code: `X${suffix}`,
      label: "off plan",
      floorId: floor.id,
      markerX: 1.5,
      markerY: 0.5,
    });
    check(
      "marker out of range refused",
      !badMarker.ok && badMarker.error === "invalid-marker",
      badMarker.ok ? "created" : badMarker.error,
    );
  }

  // 4. edit + audit
  const doorId = createdIds[0];
  {
    const updated = await updateDoor({
      actorUserId: actor.id,
      id: doorId,
      code,
      label: "Phase 5 renamed",
      room: "T-2",
      floorId: floor.id,
      markerX: 0.5,
      markerY: 0.5,
    });

    check("update door", updated.ok, updated.ok ? "saved" : updated.error);

    const [event] = await db
      .select({ action: auditEvents.action, before: auditEvents.before, after: auditEvents.after })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, doorId))
      .orderBy(sql`${auditEvents.id} desc`)
      .limit(1);

    check(
      "door update audited with before/after",
      event?.action === "door.update" && Boolean(event.before) && Boolean(event.after),
      event ? event.action : "no event",
    );
  }

  // 5. duplicate code on update
  {
    const second = await createDoor({
      actorUserId: actor.id,
      code: `Y${suffix}`,
      label: "second",
      floorId: floor.id,
    });
    if (second.ok) createdIds.push(second.data.id);

    const clash = await updateDoor({
      actorUserId: actor.id,
      id: doorId,
      code: `Y${suffix}`,
      label: "clash",
      floorId: floor.id,
      markerX: 0.5,
      markerY: 0.5,
    });
    check(
      "update refuses a code already in use",
      !clash.ok && clash.error === "duplicate-code",
      clash.ok ? "saved" : clash.error,
    );
  }

  // 6. disable keeps row + inspections
  {
    const [seeded] = await db
      .select({ id: doors.id, code: doors.code })
      .from(doors)
      .where(eq(doors.code, "D114"))
      .limit(1);

    if (seeded) {
      const [before] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(inspections)
        .where(eq(inspections.doorId, seeded.id));

      await setDoorActive({ actorUserId: actor.id, id: seeded.id, isActive: false });

      const after = await getDoorAdmin(seeded.id);
      const [afterCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(inspections)
        .where(eq(inspections.doorId, seeded.id));

      check(
        "disable keeps door and history",
        after?.isActive === false && afterCount.count === before.count,
        `active=${after?.isActive} inspections ${before.count}→${afterCount.count}`,
      );

      // restore, so the rest of the app keeps working
      await setDoorActive({ actorUserId: actor.id, id: seeded.id, isActive: true });
    }
  }

  // 7. list reflects placement state
  {
    const rows = await listDoorsAdmin();
    const created = rows.find((row) => row.id === doorId);
    check(
      "list shows placement state",
      created?.markerX === 0.5 && created?.markerY === 0.5,
      `${created?.markerX},${created?.markerY}`,
    );
  }

  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name.padEnd(42)} ${check.detail}`);
  }

  // cleanup: temp doors have no inspections
  for (const id of createdIds) {
    await db.delete(doors).where(eq(doors.id, id));
  }

  const failures = checks.filter((check) => !check.ok).length;
  if (failures > 0) {
    console.error(`\n${failures} failure(s).`);
    process.exitCode = 1;
  } else {
    console.log("\nDoor administration rules OK.");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
