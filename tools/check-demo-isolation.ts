/**
 * Proves the demo is actually isolated: demo traffic writes only to the demo
 * database, and the demo pages are reachable without an account.
 *
 *   pnpm dev
 *   pnpm tsx tools/check-demo-isolation.ts
 *
 * The dev server must already be running. Reads `.env.local` (optional), both
 * `DATABASE_URL` and `DEMO_DATABASE_URL`, and `BASE_URL` (defaults to
 * `http://localhost:3000`). It writes one `isolation-check` inspection to the
 * demo database and makes HTTP requests to the demo pages.
 *
 * Safe to re-run; the demo write is additive and never touches the real
 * database. A failure means demo traffic leaked into the real database, the
 * demo database was not seeded, or the demo pages require a session; the
 * process exits non-zero.
 */
import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";

import { closeDb, getDb, getDemoDb } from "../lib/db";
import { createInspection } from "../lib/inspections";
import { inspectionSubmissionSchema } from "../lib/inspections";
import { doors, inspections, users } from "../db/schema";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

/** Base URL of the running app; override with `BASE_URL` for another port. */
const BASE = process.env.BASE_URL ?? "http://localhost:3000";

/** Collected results, printed together by `report`. */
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
 * Counts `inspections` rows visible through the given database handle.
 *
 * Used to compare the real and demo databases before and after a write.
 *
 * @param db Either `getDb()` or `getDemoDb()`.
 * @returns The total number of inspections in that database.
 */
async function countInspections(
  db: ReturnType<typeof getDb>,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inspections);
  return row.count;
}

/**
 * Verifies demo isolation end to end and reports the results.
 *
 * Invariants: the demo database is configured and has its own doors and a
 * reporter; a validated demo submission increments only the demo inspection
 * count; and `/demo` plus `/demo/inspect` return 200 with their markers when
 * fetched without a session.
 */
async function main() {
  const prod = getDb();
  const demo = getDemoDb();

  check("demo database configured", demo !== null, "DEMO_DATABASE_URL");

  if (!demo) {
    report();
    return;
  }

  const [prodDoors] = await prod
    .select({ count: sql<number>`count(*)::int` })
    .from(doors);
  const [demoDoors] = await demo
    .select({ count: sql<number>`count(*)::int` })
    .from(doors);

  check(
    "demo has its own doors",
    demoDoors.count > 0,
    `demo=${demoDoors.count}, real=${prodDoors.count}`,
  );

  // A demo submission must not appear in the real database.
  const beforeProd = await countInspections(prod);
  const beforeDemo = await countInspections(demo);

  const [demoDoor] = await demo
    .select({ code: doors.code })
    .from(doors)
    .where(eq(doors.isActive, true))
    .limit(1);

  const [demoReporter] = await demo
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = 'reporter@example.edu'`)
    .limit(1);

  if (demoDoor && demoReporter) {
    const submissionId = randomUUID();
    const parsed = inspectionSubmissionSchema.safeParse({
      doorCode: demoDoor.code,
      status: "secured",
      submissionId,
    });

    check("submission payload validates", parsed.success, "zod");

    if (parsed.success) {
      const result = await createInspection(
        {
          doorCode: parsed.data.doorCode,
          status: parsed.data.status,
          submissionId,
          userId: demoReporter.id,
          note: "isolation-check",
        },
        demo,
      );

      const afterProd = await countInspections(prod);
      const afterDemo = await countInspections(demo);

      check(
        "demo write lands in the demo database",
        result.ok && afterDemo === beforeDemo + 1,
        `demo ${beforeDemo} -> ${afterDemo}`,
      );
      check(
        "demo write does not touch real data",
        afterProd === beforeProd,
        `real ${beforeProd} -> ${afterProd}`,
      );
    }
  } else {
    check("demo has a reporter account", false, "run pnpm db:demo:setup");
  }

  // The pages must not require a real session.
  for (const path of ["/demo", "/demo/inspect"]) {
    try {
      const response = await fetch(`${BASE}${path}`, { redirect: "manual" });
      const body = await response.text();
      const marker = path === "/demo" ? "Demo mode" : "Submit inspection";
      check(
        `${path} open without a session`,
        response.status === 200 && body.includes(marker),
        `${response.status}`,
      );
    } catch {
      check(`${path} open without a session`, false, "server not reachable");
    }
  }

  report();
}

/**
 * Prints every recorded check and sets the process exit code.
 *
 * Exits non-zero when any check failed so the script can gate CI.
 */
function report() {
  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name.padEnd(40)} ${check.detail}`);
  }

  const failures = checks.filter((check) => !check.ok).length;
  if (failures > 0) {
    console.error(`\n${failures} failure(s).`);
    process.exitCode = 1;
  } else {
    console.log("\nDemo isolation OK.");
  }
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(closeDb);
