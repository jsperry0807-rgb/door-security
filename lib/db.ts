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
const globalForDb = globalThis as unknown as {
  __doorSecurityProdPool?: Pool;
  __doorSecurityProdDb?: NodePgDatabase<typeof schema>;
  __doorSecurityDemoPool?: Pool;
  __doorSecurityDemoDb?: NodePgDatabase<typeof schema>;
};

function makePool(connectionString: string): Pool {
  return new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
  });
}

function requireUrl(value: string | undefined, name: string): string {
  if (!value) {
    throw new Error(
      `${name} is not set. Copy .env.example to .env.local (see README).`,
    );
  }
  return value;
}

export function getDb(): NodePgDatabase<typeof schema> {
  if (!globalForDb.__doorSecurityProdDb) {
    const pool = makePool(requireUrl(process.env.DATABASE_URL, "DATABASE_URL"));
    globalForDb.__doorSecurityProdPool = pool;
    globalForDb.__doorSecurityProdDb = drizzle({ client: pool, schema });
  }
  return globalForDb.__doorSecurityProdDb;
}

/** Null when the demo database is not configured, so routes can degrade politely. */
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

export function isDemoConfigured(): boolean {
  return Boolean(process.env.DEMO_DATABASE_URL);
}

/** For scripts and tests: close pools so the process can exit. */
export async function closeDb(): Promise<void> {
  await globalForDb.__doorSecurityProdPool?.end();
  globalForDb.__doorSecurityProdPool = undefined;
  globalForDb.__doorSecurityProdDb = undefined;
  await closeDemoDb();
}

export async function closeDemoDb(): Promise<void> {
  await globalForDb.__doorSecurityDemoPool?.end();
  globalForDb.__doorSecurityDemoPool = undefined;
  globalForDb.__doorSecurityDemoDb = undefined;
}
