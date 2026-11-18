/**
 * Create, migrate, and seed the isolated demo database.
 *
 *   pnpm db:demo:setup
 *
 * Reads DATABASE_URL only to locate the server and create the database; the demo
 * data then lives in DEMO_DATABASE_URL and is never touched by the app's real
 * routes. Re-running is safe: existing data is left alone and the seed is
 * idempotent.
 */
import { spawnSync } from "node:child_process";

import { Client } from "pg";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Optional when the environment already has the values.
}

const DEMO_DB_NAME = "door_security_demo";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function ensureDatabase(adminUrl: string): Promise<void> {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();

  try {
    const existing = await client.query(
      "select 1 from pg_database where datname = $1",
      [DEMO_DB_NAME],
    );

    if (existing.rowCount === 0) {
      // Identifier cannot be parameterised; the name is a constant above.
      await client.query(`create database ${DEMO_DB_NAME}`);
      console.log(`created database ${DEMO_DB_NAME}`);
    } else {
      console.log(`database ${DEMO_DB_NAME} already exists`);
    }
  } finally {
    await client.end();
  }
}

function run(command: string, env: Record<string, string>): void {
  const result = spawnSync(command, {
    shell: true,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });

  if (result.status !== 0) {
    fail(`command failed (${result.status}): ${command}`);
  }
}

async function main(): Promise<void> {
  const demoUrl = process.env.DEMO_DATABASE_URL;
  if (!demoUrl) {
    fail(
      "DEMO_DATABASE_URL is not set. Add it to .env.local, for example:\n" +
        "  DEMO_DATABASE_URL=postgres://door_security:door_security_dev@127.0.0.1:5434/door_security_demo",
    );
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) fail("DATABASE_URL is not set");

  const admin = new URL(databaseUrl);
  admin.pathname = "/postgres";

  await ensureDatabase(admin.toString());

  console.log("applying migrations to the demo database…");
  run("pnpm exec drizzle-kit migrate", { DATABASE_URL: demoUrl });

  console.log("seeding demo data (sample doors + inspections)…");
  run("pnpm exec tsx db/seed.ts", {
    DATABASE_URL: demoUrl,
    SEED_SAMPLE_DATA: "1",
  });

  const client = new Client({ connectionString: demoUrl });
  await client.connect();
  const counts = await client.query(
    `select
       (select count(*)::int from doors) as doors,
       (select count(*)::int from inspections) as inspections,
       (select count(*)::int from users) as users`,
  );
  await client.end();

  console.log(
    [
      "",
      "demo database ready:",
      `  doors:        ${counts.rows[0].doors}`,
      `  inspections:  ${counts.rows[0].inspections}`,
      `  users:        ${counts.rows[0].users}`,
      "",
      "open http://localhost:3000/demo",
    ].join("\n"),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
