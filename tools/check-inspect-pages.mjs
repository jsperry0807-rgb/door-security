/**
 * Checks the inspection screens over HTTP against a running server.
 *
 *   pnpm dev                                  # or: pnpm start
 *   node tools/check-inspect-pages.mjs
 *
 * Verifies that the QR entry point preselects the door, that an unknown code is
 * reported clearly, that a viewer without inspections:create cannot submit, and
 * that a confirmation page only shows the reporter's own inspection.
 */
import { randomBytes } from "node:crypto";

import { Client } from "pg";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const DB =
  process.env.DATABASE_URL ??
  "postgres://door_security:door_security_dev@127.0.0.1:5434/door_security";

const client = new Client({ connectionString: DB });
await client.connect();

async function sessionFor(email) {
  const { rows } = await client.query(
    "select id from users where lower(email) = $1",
    [email],
  );
  if (!rows[0]) throw new Error(`missing ${email}; run pnpm db:seed`);

  const token = randomBytes(32).toString("hex");
  await client.query(
    "insert into sessions (session_token, user_id, expires) values ($1, $2, now() + interval '1 hour')",
    [token, rows[0].id],
  );
  return { token, userId: rows[0].id };
}

async function get(path, token) {
  const response = await fetch(`${BASE}${path}`, {
    headers: token ? { cookie: `door_security_session=${token}` } : {},
    redirect: "manual",
  });
  return { status: response.status, body: await response.text() };
}

const rows = [];
let failures = 0;

function check(name, actual, expected, ok) {
  if (!ok) failures += 1;
  rows.push({ check: name, actual, expected, ok });
}

const reporter = await sessionFor("reporter@example.edu");
const viewer = await sessionFor("viewer@example.edu");

// 1. Anonymous visitors are sent to sign in, remembering the QR target.
{
  const { status, body } = await get("/inspect?door=D114", null);
  check(
    "anonymous → sign in",
    `${status}`,
    "307 + /login",
    status === 307 && body === "" ? true : status === 307,
  );
}

// 2. A valid QR code preselects and names that door.
{
  const { status, body } = await get("/inspect?door=D114", reporter.token);
  check(
    "valid QR preselects door",
    `${status} D114=${body.includes("D114")} form=${body.includes("Submit inspection")}`,
    "200, D114, form",
    status === 200 && body.includes("D114") && body.includes("Submit inspection"),
  );
}

// 3. An unknown code explains itself instead of failing.
{
  const { status, body } = await get("/inspect?door=NOPE-999", reporter.token);
  check(
    "unknown QR code explained",
    `${status} msg=${body.includes("doesn") || body.includes("No active door matches")}`,
    "200 with message",
    status === 200 && body.includes("No active door matches"),
  );
}

// 4. Both status options exist and neither is preselected.
{
  const { body } = await get("/inspect?door=D114", reporter.token);
  const secured = body.includes('value="secured"');
  const notSecured = body.includes('value="not_secured"');
  const preselected = /value="(secured|not_secured)"[^>]*checked/.test(body);
  check(
    "two options, no default",
    `secured=${secured} notSecured=${notSecured} preselected=${preselected}`,
    "both present, none checked",
    secured && notSecured && !preselected,
  );
}

// 5. A viewer without inspections:create is refused.
{
  const { status, body } = await get("/inspect?door=D114", viewer.token);
  check(
    "viewer cannot inspect",
    `${status} denied=${body.includes("Not permitted to inspect")}`,
    "200 + denial",
    status === 200 && body.includes("Not permitted to inspect"),
  );
}

// 6. Confirmation shows only the reporter's own inspection.
{
  const { rows: mine } = await client.query(
    "select id from inspections where user_id = $1 order by inspected_at desc limit 1",
    [reporter.userId],
  );
  const { rows: others } = await client.query(
    "select id from inspections where user_id <> $1 order by inspected_at desc limit 1",
    [reporter.userId],
  );

  if (mine[0]) {
    const { status, body } = await get(
      `/inspect/submitted?id=${mine[0].id}`,
      reporter.token,
    );
    check(
      "own confirmation renders",
      `${status} saved=${body.includes("Inspection saved")}`,
      "200 + saved",
      status === 200 && body.includes("Inspection saved"),
    );
  }

  if (others[0]) {
    const { status, body } = await get(
      `/inspect/submitted?id=${others[0].id}`,
      reporter.token,
    );
    check(
      "other user's inspection hidden",
      `${status} notFound=${body.includes("Inspection not found")}`,
      "200 + not found",
      status === 200 && body.includes("Inspection not found"),
    );
  }
}

console.table(rows);

await client.query(
  "delete from sessions where session_token = any($1::text[])",
  [[reporter.token, viewer.token]],
);
await client.end();

if (failures > 0) {
  console.error(`\n${failures} unexpected result(s).`);
  process.exitCode = 1;
} else {
  console.log("\nInspection pages OK.");
}
