/**
 * Apply pending SQL migrations. Runs in production, from the container image.
 *
 * Deliberately uses drizzle-orm's migrator rather than `drizzle-kit migrate`:
 * drizzle-kit is a dev dependency and the runtime image only installs
 * production dependencies. Both use the same journal in `db/migrations/meta`,
 * so an environment migrated by either tool stays consistent.
 *
 *   node db/migrate.mjs
 *
 * `MIGRATION_DATABASE_URL` overrides `DATABASE_URL` for the two-role setup in
 * docs/operations.md (owner applies DDL, the app connects with fewer rights).
 */
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

const connectionString =
  process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL || "";

if (!connectionString) {
  console.error(
    "DATABASE_URL (or MIGRATION_DATABASE_URL) is not set; cannot migrate.",
  );
  process.exit(1);
}

if (/^(mysql|mysql2|mariadb):\/\//i.test(connectionString)) {
  console.error(
    "DATABASE_URL points at MySQL/MariaDB. This app is PostgreSQL-only: the schema, migrations, and append-only triggers are Postgres SQL. Use a Postgres service.",
  );
  process.exit(1);
}

const migrationsFolder = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "migrations",
);

const pool = new Pool({
  connectionString,
  max: 1,
  connectionTimeoutMillis: 15_000,
  application_name: "door-security-migrate",
});

/**
 * Migrations run on every container boot as well as in the pre-deploy step.
 * During a rolling deploy two containers can overlap, so serialise them with a
 * session-level advisory lock. The lock is released if the process dies.
 */
const MIGRATION_LOCK_KEY = 7_364_211;

try {
  const files = readdirSync(migrationsFolder).filter((name) =>
    name.endsWith(".sql"),
  );
  console.log(
    `Applying migrations from ${migrationsFolder} (${files.length} file(s))…`,
  );

  await pool.query("select pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);

  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder });
  } finally {
    await pool
      .query("select pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY])
      .catch(() => {});
  }

  console.log("Migrations up to date.");
} catch (error) {
  console.error("Migration failed:", error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
