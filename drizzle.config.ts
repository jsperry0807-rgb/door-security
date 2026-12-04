/**
 * Drizzle Kit configuration for schema migrations and introspection.
 *
 * Drizzle Kit is the CLI companion to `drizzle-orm` (`drizzle-kit generate`,
 * `drizzle-kit migrate`, `drizzle-kit studio`). It needs a database URL at
 * config-load time, so this module loads `.env.local` before exporting.
 *
 * Notable settings:
 * - `schema` points at `db/schema.ts`, the single source of truth for tables.
 * - `out` is where generated SQL migration files are written and read from.
 * - `verbose`/`strict` make the CLI print every statement and prompt for
 *   confirmation before destructive operations.
 */
import { defineConfig } from "drizzle-kit";

// drizzle-kit reads `.env` by default; this project keeps config in `.env.local`
// to match Next.js, so load it explicitly (and fall back to the dev default).
try {
  process.loadEnvFile(".env.local");
} catch {
  // No .env.local yet: rely on the default below.
}

/**
 * Exported config consumed by the `drizzle-kit` CLI.
 *
 * `dialect: "postgresql"` selects the Postgres SQL generator and migration
 * driver; changing it would invalidate the existing files in `db/migrations`.
 */
export default defineConfig({
  schema: "./db/schema.ts",
  out: "./db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    // The fallback port (`5434`) matches `docker-compose.yml`, which maps the
    // container's 5432 to the host's 5434 because 5432/5433 are reserved by
    // Hyper-V on the development machines.
    url:
      process.env.DATABASE_URL ??
      "postgres://door_security:door_security_dev@127.0.0.1:5434/door_security",
  },
  verbose: true,
  strict: true,
});
