/**
 * Delete every door and its inspection history.
 *
 *   pnpm tsx tools/reset-doors.ts --yes
 *
 * Inspections are append-only, so this:
 *   1. writes a JSON snapshot to backups/ first (door rows + inspection rows),
 *   2. disables the append-only trigger inside one transaction,
 *   3. deletes inspections, then doors,
 *   4. re-enables the trigger and records a `door.purge` audit event.
 *
 * Users, permissions, floors, and the audit log are untouched.
 *
 * Reads `.env.local` (optional) and writes to the database named by
 * `DATABASE_URL`, plus a timestamped file under `backups/`. DESTRUCTIVE: it
 * permanently removes all doors and inspections and clears `submission_attempts`
 * (but first snapshots doors and inspections to disk). Requires the `--yes`
 * flag; without it the script refuses to run.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";
import { logAudit } from "../lib/audit";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/**
 * Snapshots doors and inspections, purges them, and records an audit event.
 *
 * Refuses to proceed without `--yes`. The snapshot is written before any
 * deletion so the data can be restored if needed. `submission_attempts` is also
 * cleared so a subsequent seed does not inherit stale rate-limit state.
 *
 * @throws If the database read/write or snapshot write fails; the transaction
 *   rolls back on error, leaving the trigger state intact.
 */
async function main(): Promise<void> {
  if (!process.argv.includes("--yes")) {
    console.error(
      "Refusing to delete history without confirmation.\n" +
        "Re-run with: pnpm tsx tools/reset-doors.ts --yes",
    );
    process.exitCode = 1;
    return;
  }

  const db = getDb();

  const { rows: doors } = await db.execute<Record<string, unknown>>(
    sql`select * from doors order by code`,
  );
  const { rows: inspections } = await db.execute<Record<string, unknown>>(
    sql`select * from inspections order by inspected_at`,
  );

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dir = join(process.cwd(), "backups");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `doors-and-inspections-${stamp}.json`);
  writeFileSync(
    file,
    JSON.stringify({ exportedAt: new Date().toISOString(), doors, inspections }, null, 2),
    "utf8",
  );

  console.log(
    `snapshot: ${doors.length} doors, ${inspections.length} inspections -> backups/${file.split("backups")[1]?.replace(/^[\\/]/, "")}`,
  );

  const deleted = await db.transaction(async (tx) => {
    await tx.execute(sql`alter table inspections disable trigger inspections_append_only`);
    const removedInspections = await tx.execute(sql`delete from inspections`);
    const removedDoors = await tx.execute(sql`delete from doors`);
    await tx.execute(sql`alter table inspections enable trigger inspections_append_only`);

    await tx.execute(sql`delete from submission_attempts`);

    await logAudit(
      {
        actorUserId: null,
        action: "door.purge",
        entityType: "door",
        entityId: null,
        before: { doors: doors.length, inspections: inspections.length },
        after: { deleted: true, snapshot: file.split(/[\\/]/).pop() },
      },
      tx,
    );

    return {
      doors: removedDoors.rowCount ?? 0,
      inspections: removedInspections.rowCount ?? 0,
    };
  });

  const { rows: remaining } = await db.execute<{ doors: number; inspections: number }>(
    sql`select
          (select count(*)::int from doors) as doors,
          (select count(*)::int from inspections) as inspections`,
  );

  console.log(
    [
      `deleted: ${deleted.doors} doors, ${deleted.inspections} inspections`,
      `remaining: ${remaining[0].doors} doors, ${remaining[0].inspections} inspections`,
      "floor and plan kept — new doors can be placed on it",
    ].join("\n"),
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
