/**
 * Schema self-check: verifies the invariants the application relies on, rather
 * than trusting that migrations ran.
 *
 * Usage: pnpm db:verify
 *
 * Read-only against the database named by `DATABASE_URL` and `.env.local`
 * (optional). It checks that the expected tables exist, that the append-only
 * triggers and inspection indexes are present, and that a no-op UPDATE on
 * `inspections` is actually rejected.
 *
 * Non-destructive: the only write attempted is `update ... set status = status`,
 * which the trigger should refuse. Safe to run any number of times, including
 * against an empty database (the immutability probe is then skipped).
 */
import { sql } from "drizzle-orm";

import { closeDb, getDb } from "../lib/db";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when DATABASE_URL is already exported.
}

/**
 * One named result row printed by `main`, and the aggregate it feeds.
 *
 * `ok` is the pass/fail bit; `detail` is human-readable evidence (the offending
 * or discovered names) shown next to the PASS/FAIL mark.
 */
type Check = { name: string; ok: boolean; detail: string };

/**
 * Runs every schema invariant and prints a PASS/FAIL line per check.
 *
 * Invariants verified:
 *   1. all expected tables (`doors`, `inspections`, `audit_events`, …) exist
 *   2. `inspections` and `audit_events` carry their append-only triggers
 *   3. the door/time and time indexes on `inspections` exist
 *   4. an UPDATE on an existing inspection is rejected with SQLSTATE `23001`
 *
 * A failure means the live database diverged from the migrations — the app
 * would either break or silently accept history rewrites. Sets `process.exitCode`
 * to 1 when any check fails so CI can gate on it.
 */
async function main(): Promise<void> {
  const db = getDb();
  const checks: Check[] = [];

  const tables = await db.execute<{ table_name: string }>(sql`
    select table_name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'
    order by table_name
  `);
  const tableNames = tables.rows.map((row) => row.table_name);
  const expectedTables = [
    "audit_events",
    "doors",
    "floors",
    "inspections",
    "permissions",
    "user_permissions",
    "users",
  ];
  checks.push({
    name: "tables",
    ok: expectedTables.every((table) => tableNames.includes(table)),
    detail: tableNames.join(", "),
  });

  const triggers = await db.execute<{ tgname: string }>(sql`
    select tgname from pg_trigger
    where not tgisinternal
      and tgrelid in ('inspections'::regclass, 'audit_events'::regclass)
    order by tgname
  `);
  const triggerNames = triggers.rows.map((row) => row.tgname);
  checks.push({
    name: "append-only triggers",
    ok:
      triggerNames.includes("inspections_append_only") &&
      triggerNames.includes("audit_events_append_only"),
    detail: triggerNames.join(", ") || "none",
  });

  const indexes = await db.execute<{ indexname: string }>(sql`
    select indexname from pg_indexes
    where schemaname = 'public' and tablename = 'inspections'
  `);
  const indexNames = indexes.rows.map((row) => row.indexname);
  checks.push({
    name: "inspections indexes",
    ok:
      indexNames.includes("inspections_door_time_idx") &&
      indexNames.includes("inspections_time_idx"),
    detail: indexNames.join(", "),
  });

  // Prove the trigger rejects history rewrites (skipped when the table is empty,
  // because a row trigger never fires on zero rows).
  const sample = await db.execute<{ id: string }>(
    sql`select id from inspections limit 1`,
  );

  if (sample.rowCount === 0) {
    checks.push({
      name: "history is immutable",
      ok: true,
      detail: "skipped: no inspections yet (run pnpm db:seed)",
    });
  } else {
    const mutation = await db
      .execute(sql`update inspections set status = status where id = ${sample.rows[0].id}`)
      .then(
        () => ({ blocked: false, message: "update succeeded — trigger missing" }),
        (error: { code?: string; message: string }) => ({
          blocked: error.code === "23001",
          message: error.message.split("\n")[0],
        }),
      );

    checks.push({
      name: "history is immutable",
      ok: mutation.blocked,
      detail: mutation.message,
    });
  }

  for (const check of checks) {
    const mark = check.ok ? "PASS" : "FAIL";
    console.log(`${mark}  ${check.name.padEnd(22)} ${check.detail}`);
  }

  if (checks.some((check) => !check.ok)) {
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
