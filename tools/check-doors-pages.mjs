/**
 * Door administration and QR codes over HTTP.
 *
 *   pnpm dev                                  # or pnpm start
 *   node tools/check-doors-pages.mjs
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
    "insert into sessions (session_token, user_id, expires) values ($1,$2,now()+interval '1 hour')",
    [token, rows[0].id],
  );
  return token;
}

async function get(path, token) {
  const response = await fetch(`${BASE}${path}`, {
    headers: token ? { cookie: `door_security_session=${token}` } : {},
    redirect: "manual",
  });
  return {
    status: response.status,
    body: await response.text(),
    type: response.headers.get("content-type") ?? "",
  };
}

const rows = [];
let failures = 0;
function check(name, actual, expected, ok) {
  if (!ok) failures += 1;
  rows.push({ check: name, actual, expected, ok });
}

const admin = await sessionFor("admin@example.edu");
const viewer = await sessionFor("viewer@example.edu");
const reporter = await sessionFor("reporter@example.edu");

const { rows: doorRows } = await client.query(
  "select id, code from doors where is_active order by code limit 1",
);
const door = doorRows[0];

try {
  // 1. pages
  {
    const anon = await get("/admin/doors", null);
    check("anonymous /admin/doors → sign in", String(anon.status), "307", anon.status === 307);

    const asReporter = await get("/admin/doors", reporter);
    check(
      "reporter denied door admin",
      `${asReporter.status} denied=${asReporter.body.includes("Access denied")}`,
      "200 + denial",
      asReporter.status === 200 && asReporter.body.includes("Access denied"),
    );

    const asAdmin = await get("/admin/doors", admin);
    check(
      "admin sees door list",
      `${asAdmin.status} title=${asAdmin.body.includes("Door management")}`,
      "200 + page",
      asAdmin.status === 200 && asAdmin.body.includes("Door management"),
    );

    const detail = door ? await get(`/admin/doors/${door.id}`, admin) : null;
    check(
      "door detail has placement editor",
      `${detail?.status} editor=${detail?.body.includes("Click the plan to place the door")}`,
      "200 + editor",
      detail?.status === 200 &&
        detail.body.includes("Click the plan to place the door"),
    );

    const sheet = await get("/admin/doors/print", admin);
    check(
      "QR sheet renders",
      `${sheet.status} sheet=${sheet.body.includes("QR sheet")}`,
      "200 + sheet",
      sheet.status === 200 && sheet.body.includes("QR sheet"),
    );
  }

  // 2. QR code
  if (door) {
    const anon = await get(`/api/doors/${door.id}/qr`, null);
    const asViewer = await get(`/api/doors/${door.id}/qr`, viewer);
    const asAdmin = await get(`/api/doors/${door.id}/qr`, admin);

    check("QR anon 401", String(anon.status), "401", anon.status === 401);
    check("QR viewer 403", String(asViewer.status), "403", asViewer.status === 403);
    check(
      "QR is svg for admin",
      `${asAdmin.status} ${asAdmin.type.split(";")[0]}`,
      "200 image/svg+xml",
      asAdmin.status === 200 && asAdmin.type.includes("image/svg+xml"),
    );
    check(
      "QR payload has no credentials",
      asAdmin.body.includes("<svg") && !asAdmin.body.toLowerCase().includes("password"),
      "svg, no secrets",
      asAdmin.body.includes("<svg") &&
        !asAdmin.body.toLowerCase().includes("password"),
    );
  }

  // 3. inspect page reflects a disabled door
  if (door) {
    await client.query("update doors set is_active = false where id = $1", [door.id]);
    try {
      const page = await get(`/inspect?door=${encodeURIComponent(door.code)}`, reporter);
      check(
        "disabled door refused on scan",
        `${page.status} msg=${page.body.includes("No active door matches")}`,
        "200 + message",
        page.status === 200 && page.body.includes("No active door matches"),
      );
    } finally {
      await client.query("update doors set is_active = true where id = $1", [door.id]);
    }
  }
} finally {
  if (door) {
    await client.query("update doors set is_active = true where id = $1", [door.id]);
  }
}

console.table(rows);

await client.query("delete from sessions where session_token = any($1::text[])", [
  [admin, viewer, reporter],
]);
await client.end();

if (failures > 0) {
  console.error(`\n${failures} unexpected result(s).`);
  process.exitCode = 1;
} else {
  console.log("\nDoor pages OK.");
}
