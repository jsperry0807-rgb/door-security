import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "../db/schema";

/**
 * Two independent connections:
 *
 * - `getDb()`     — the real database (`DATABASE_URL`)
 * - `getDemoDb()` — an isolated demo database (`DEMO_DATABASE_URL`), used only by
 *                   the `/demo` routes so a showcase can never write into real
 *                   inspection history.
 *
 * Both are created lazily so `next build` never needs a live database.
 */

/**
 * Process-wide cache for pools and Drizzle clients.
 *
 * Attached to `globalThis` so Next.js hot reloads and route modules reuse one
 * pool instead of exhausting database connections.
 */
const globalForDb = globalThis as unknown as {
  __doorSecurityProdPool?: Pool;
  __doorSecurityProdDb?: NodePgDatabase<typeof schema>;
  __doorSecurityDemoPool?: Pool;
  __doorSecurityDemoDb?: NodePgDatabase<typeof schema>;
};

/**
 * Creates a pooled connection.
 *
 * `max: 10` bounds concurrency per process; `idleTimeoutMillis` lets the pool
 * shrink after quiet periods so serverless instances release connections.
 *
 * @param connectionString - PostgreSQL URL.
 */
function makePool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
  });
}

/**
 * Requires a connection string, failing with setup instructions when it is
 * missing.
 *
 * @param value - Environment value, possibly undefined.
 * @param name - Variable name used in the error message.
 * @throws When `value` is empty.
 */
function requireUrl(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `${name} is not set. Copy .env.example to .env.local (see README).`,
    );
  }
  return value;
}

/**
 * Returns the primary database client, creating it on first use.
 *
 * Lazy so `next build` never needs a live database. The client and its pool are
 * cached on `globalThis` so hot reloads do not leak connections.
 *
 * @returns The Drizzle client bound to `DATABASE_URL`.
 * @throws When `DATABASE_URL` is not set.
 */
export function getDb(): NodePgDatabase<typeof schema> {
  if (!globalForDb.__doorSecurityProdDb) {
    const pool = makePool(requireUrl(process.env.DATABASE_URL, "DATABASE_URL"));
    globalForDb.__doorSecurityProdPool = pool;
    globalForDb.__doorSecurityProdDb = drizzle({ client: pool, schema });
  }
  return globalForDb.__doorSecurityProdDb;
}

/**
 * Returns the isolated demo database client, or null when unconfigured.
 *
 * Null when the demo database is not configured, so routes can degrade politely.
 * The `DEMO_DATABASE_URL` separation guarantees `/demo` traffic can never write
 * into real inspection history.
 *
 * @returns The demo Drizzle client, or null.
 */
export function getDemoDb(): NodePgDatabase<typeof schema> | null {
  const url = process.env.DEMO_DATABASE_URL;
  if (!url) return null;

  if (!globalForDb.__doorSecurityDemoDb) {
    const pool = makePool(url);
    globalForDb.__doorSecurityDemoPool = pool;
    globalForDb.__doorSecurityDemoDb = drizzle({ client: pool, schema });
  }
  return globalForDb.__doorSecurityDemoDb;
}

/**
 * Reports whether a demo database URL is present, without connecting.
 *
 * Cheaper than `getDemoDb` for deciding whether to render demo entry points.
 */
export function isDemoConfigured(): boolean {
  return Boolean(process.env.DEMO_DATABASE_URL);
}

/**
 * For scripts and tests: close pools so the process can exit.
 *
 * Ends the primary pool, clears the cached client, and delegates to
 * `closeDemoDb`. Safe to call when nothing was opened.
 */
export async function closeDb(): Promise<void> {
  await globalForDb.__doorSecurityProdPool?.end();
  globalForDb.__doorSecurityProdPool = undefined;
  globalForDb.__doorSecurityProdDb = undefined;
  await closeDemoDb();
}

/**
 * Closes the demo pool and clears its cached client.
 *
 * Separate from `closeDb` so demo tooling can reset only its own connection.
 */
export async function closeDemoDb(): Promise<void> {
  await globalForDb.__doorSecurityDemoPool?.end();
  globalForDb.__doorSecurityDemoPool = undefined;
  globalForDb.__doorSecurityDemoDb = undefined;
}
