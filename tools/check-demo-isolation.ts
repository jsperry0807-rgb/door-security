/**
 * Proves the demo is actually isolated: demo traffic writes only to the demo
 * database, and the demo pages are reachable without an account.
 *
 *   pnpm dev
 *   pnpm tsx tools/check-demo-isolation.ts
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

const BASE = process.env.BASE_URL ?? "http://localhost:3000";

const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
}

async function countInspections(
  db: ReturnType<typeof getDb>,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inspections);
  return row.count;
}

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
