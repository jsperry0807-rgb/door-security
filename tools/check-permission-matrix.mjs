/**
 * Permission matrix check against a running dev server.
 *
 * Creates a database session for each seeded user, then exercises the protected
 * endpoints and asserts the documented behaviour:
 *
 *   APIs        anonymous -> 401, active without the grant -> 403,
 *               active with the grant -> 200, inactive -> 401
 *   Pages       anonymous -> redirect to /login, without the grant -> 200 with an
 *               access-denied panel, with the grant -> 200 with the table
 *
 * Usage:
 *   pnpm dev            # in another terminal
 *   node tools/check-permission-matrix.mjs
 */
import { randomBytes } from "node:crypto";

import { Client } from "pg";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const DB =
  process.env.DATABASE_URL ??
  "postgres://door_security:door_security_dev@127.0.0.1:5434/door_security";

const USERS = [
  "reporter@example.edu",
  "viewer@example.edu",
  "exporter@example.edu",
  "admin@example.edu",
  "inactive@example.edu",
];

const client = new Client({ connectionString: DB });
await client.connect();

const tokens = new Map();
for (const email of USERS) {
  const { rows } = await client.query(
    "select id from users where lower(email) = $1",
    [email],
  );
  if (!rows[0]) throw new Error(`missing user ${email}; run pnpm db:seed`);

  const token = randomBytes(32).toString("hex");
  await client.query(
    "insert into sessions (session_token, user_id, expires) values ($1, $2, now() + interval '1 hour')",
    [token, rows[0].id],
  );
  tokens.set(email, token);
}

async function request(path, token) {
  const headers = token ? { cookie: `door_security_session=${token}` } : {};
  const response = await fetch(`${BASE}${path}`, {
    headers,
    redirect: "manual",
  });
  const body = await response.text();
  return { status: response.status, body, location: response.headers.get("location") };
}

const rows = [];
let failures = 0;

function record(endpoint, actor, actual, expected, ok) {
  if (!ok) failures += 1;
  rows.push({ endpoint, actor, actual, expected, ok });
}

// --- API endpoints: status codes -------------------------------------------
const API_CASES = [
  { path: "/api/doors", allow: new Set(["reporter", "viewer", "exporter", "admin"]) },
  { path: "/api/admin/users", allow: new Set(["admin"]) },
];

for (const apiCase of API_CASES) {
  const anonymous = await request(apiCase.path, null);
  record(apiCase.path, "anonymous", anonymous.status, 401, anonymous.status === 401);

  for (const email of USERS) {
    const role = email.split("@")[0];
    const { status } = await request(apiCase.path, tokens.get(email));

    const expected =
      role === "inactive" ? 401 : apiCase.allow.has(role) ? 200 : 403;

    record(apiCase.path, role, status, expected, status === expected);
  }
}

// --- Page: content markers ---------------------------------------------------
{
  const page = "/admin/users";

  const anonymous = await request(page, null);
  const redirectedToLogin =
    anonymous.status === 307 && (anonymous.location ?? "").includes("/login");
  record(page, "anonymous", `${anonymous.status} ${anonymous.location ?? ""}`.trim(), "307 -> /login", redirectedToLogin);

  for (const email of USERS) {
    const role = email.split("@")[0];
    const { status, body } = await request(page, tokens.get(email));

    if (role === "inactive") {
      // Invalid session → the page redirects to /login (streamed, so 200 + redirect).
      const ok =
        status === 200 &&
        body.includes("/login") &&
        !body.includes("User administration");
      record(page, role, ok ? "200 → /login" : String(status), "200 → /login", ok);
      continue;
    }

    const marker = role === "admin" ? "Alex Administrator" : "Access denied";
    const ok = status === 200 && body.includes(marker);
    record(page, role, status === 200 ? `200 + “${marker}”` : String(status), `200 + “${marker}”`, ok);
  }
}

console.table(rows);

await client.query("delete from sessions where session_token = any($1::text[])", [
  [...tokens.values()],
]);
await client.end();

if (failures > 0) {
  console.error(`\n${failures} unexpected result(s).`);
  process.exitCode = 1;
} else {
  console.log("\nPermission matrix OK.");
}
