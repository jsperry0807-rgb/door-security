import { readFileSync } from "node:fs";
import path from "node:path";

import { sql } from "drizzle-orm";
import { connection } from "next/server";

import { appBaseUrl } from "@/lib/base-url";
import { getDb } from "@/lib/db";

/**
 * `GET /health` — unauthenticated readiness probe for operators.
 *
 * Two independent checks, because they fail for different reasons:
 *
 * - **connection**: can we reach the database at all? Reports the driver's
 *   error code (`ENOTFOUND`, `ECONNREFUSED`, `28P01`, …).
 * - **schema**: have migrations run? `select 1` succeeds against an empty
 *   database, which is exactly how a missing `preDeployCommand` looks: healthy
 *   connection, every page broken.
 *
 * Deliberately **not** under `/api`: the proxy requires a session cookie for
 * every `/api` path, and someone debugging a broken deployment has no session
 * yet. It never exposes the connection string, host, user, or password.
 *
 * Not used as Railway's health check on purpose: a database outage should not
 * put the app into a restart loop while the database is being fixed.
 *
 * Responds `200` with `{ status: "ok", database: "ok", schema: "ok", … }` when
 * both checks pass. A failed connection returns `503` with
 * `database: "unreachable"`; a failed schema check returns `503` with a
 * diagnostic `code` and `hint`. Every response is sent `no-store`, so a probe
 * is never cached.
 *
 * @returns JSON describing database reachability, schema presence, deployment
 *   facts, and probe latency.
 */
export async function GET(): Promise<Response> {
  // Opt out of static prerendering; this must probe on every request.
  await connection();

  const startedAt = Date.now();

  // getDb() caches its pool, so resolving it twice is free; keeping the first
  // call inside the try means a missing DATABASE_URL reports as unreachable
  // instead of throwing a 500 before any JSON is produced.
  try {
    await getDb().execute(sql`select 1`);
  } catch (error) {
    console.error("[health] database unreachable:", error);

    return json(
      {
        status: "degraded",
        database: "unreachable",
        schema: "unknown",
        code: errorCode(error),
        ...deployment(),
        latencyMs: Date.now() - startedAt,
      },
      503,
    );
  }

  let missing: string[] = [];

  try {
    // to_regclass returns NULL instead of raising, so a missing schema is a
    // reported state rather than another exception.
    const result = await getDb().execute<{
      doors: string | null;
      inspections: string | null;
      users: string | null;
    }>(sql`
      select
        to_regclass('public.doors')       as doors,
        to_regclass('public.inspections') as inspections,
        to_regclass('public.users')       as users
    `);

    const row = result.rows[0];
    missing = (["doors", "inspections", "users"] as const).filter(
      (table) => !row?.[table],
    );
  } catch (error) {
    console.error("[health] schema check failed:", error);

    return json(
      {
        status: "degraded",
        database: "ok",
        schema: "unknown",
        code: errorCode(error),
        ...deployment(),
        latencyMs: Date.now() - startedAt,
      },
      503,
    );
  }

  if (missing.length > 0) {
    console.error(
      `[health] schema missing (${missing.join(", ")}); run migrations: node db/migrate.mjs`,
    );

    return json(
      {
        status: "degraded",
        database: "ok",
        schema: "missing",
        missing,
        code: "42P01",
        hint: "Run `node db/migrate.mjs` against this DATABASE_URL, or enable the pre-deploy command.",
        ...deployment(),
        latencyMs: Date.now() - startedAt,
      },
      503,
    );
  }

  return json(
    {
      status: "ok",
      database: "ok",
      schema: "ok",
      ...deployment(),
      latencyMs: Date.now() - startedAt,
    },
    200,
  );
}

/** Non-secret configuration facts that explain redirect and sign-in problems. */
function deployment(): {
  publicOrigin: string;
  entra: string;
  build: string | null;
} {
  return {
    publicOrigin: appBaseUrl(),
    entra: entraState(),
    build: buildId(),
  };
}

const GUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `secret-looks-like-id` is the most common Entra misconfiguration: the portal
 * shows the secret ID beside the value, and the ID authenticates nothing. It
 * produces AADSTS7000215 at the token endpoint.
 */
function entraState(): string {
  const id = process.env.ENTRA_CLIENT_ID;
  const secret = process.env.ENTRA_CLIENT_SECRET ?? "";
  const tenant = process.env.ENTRA_TENANT_ID;

  if (!id || !secret || !tenant) return "unconfigured";
  if (GUID.test(secret.trim())) return "secret-looks-like-id";
  if (secret !== secret.trim()) return "secret-has-whitespace";
  return "configured";
}

let cachedBuildId: string | null | undefined;

/** The deployed build id, so an answer to "is my fix live?" needs no guesswork. */
function buildId(): string | null {
  if (cachedBuildId !== undefined) return cachedBuildId;

  try {
    cachedBuildId = readFileSync(
      path.join(process.cwd(), ".next", "BUILD_ID"),
      "utf8",
    ).trim();
  } catch {
    cachedBuildId = null;
  }

  return cachedBuildId;
}

/**
 * Wraps `body` as JSON with `no-store`, so probes are never cached by a proxy
 * or browser between checks.
 *
 * @param body - Serializable probe payload.
 * @param status - HTTP status to return, `200` or `503`.
 * @returns A JSON `Response` with the no-store cache header.
 */
function json(body: unknown, status: number): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

/**
 * Extracts the driver error code from a wrapped exception.
 *
 * Drizzle wraps driver errors (DrizzleQueryError → pg error), so this walks
 * the `cause` chain: `ENOTFOUND` / `ECONNREFUSED` / `28P01` live on the
 * innermost error, and an operator needs that code, not the wrapper.
 *
 * @param error - Caught exception, possibly nested several levels deep.
 * @returns The first string `code` found, or `"unknown"` when none exists.
 */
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
