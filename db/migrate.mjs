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

try {
  await migrate(drizzle({ client: pool }), { migrationsFolder });
  console.log(`Migrations applied from ${migrationsFolder}`);
} catch (error) {
  console.error("Migration failed:", error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
