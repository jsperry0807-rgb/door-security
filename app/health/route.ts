import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { getDb } from "@/lib/db";

/**
 * Unauthenticated readiness probe for operators.
 *
 * Deliberately **not** under `/api`: the proxy requires a session cookie for
 * every `/api` path, and someone debugging a broken deployment has no session
 * yet. It reports the driver's error code (`ENOTFOUND`, `ECONNREFUSED`,
 * `28P01`, …) but never the connection string, host, user, or password.
 *
 * Not used as Railway's health check on purpose: a database outage should not
 * put the app into a restart loop while the database is being fixed.
 */
export async function GET(): Promise<Response> {
  // Opt out of static prerendering; this must probe on every request.
  await connection();

  const startedAt = Date.now();

  try {
    await getDb().execute(sql`select 1`);
    return Response.json(
      { status: "ok", database: "ok", latencyMs: Date.now() - startedAt },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    console.error("[health] database unreachable:", error);

    return Response.json(
      {
        status: "degraded",
        database: "unreachable",
        code: errorCode(error),
        latencyMs: Date.now() - startedAt,
      },
      {
        status: 503,
        headers: { "cache-control": "no-store" },
      },
    );
  }
}

function errorCode(error: unknown): string {
  // Drizzle wraps driver errors (DrizzleQueryError → pg error), so walk the
  // cause chain: ENOTFOUND / ECONNREFUSED / 28P01 live on the innermost error.
  let current: unknown = error;

  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) break;

    if ("code" in current) {
      const code = (current as { code?: unknown }).code;
      if (typeof code === "string") return code;
    }

    current = "cause" in current ? (current as { cause?: unknown }).cause : undefined;
  }

  return "unknown";
}
