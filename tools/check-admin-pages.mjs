/**
 * User administration over HTTP.
 *
 *   pnpm dev                                  # or pnpm start
 *   node tools/check-admin-pages.mjs
 *
 * Covers page protection, the JSON API, and the last-admin guard surfaced as a
 * 400 instead of a 500.
 */
import { randomBytes, randomUUID } from "node:crypto";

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
  return { token, id: rows[0].id };
}

async function get(path, token) {
  const response = await fetch(`${BASE}${path}`, {
    headers: token ? { cookie: `door_security_session=${token}` } : {},
    redirect: "manual",
  });
  return { status: response.status, body: await response.text() };
}

async function send(method, path, token, body) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { cookie: `door_security_session=${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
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

const email = `httpcheck-${randomUUID().slice(0, 8)}@example.edu`;
let createdId = null;

try {
  // 1. pages
  {
    const anon = await get("/admin/users", null);
    check("anonymous /admin/users → sign in", String(anon.status), "307", anon.status === 307);

    const asReporter = await get("/admin/users", reporter.token);
    check(
      "reporter denied user admin",
      `${asReporter.status} denied=${asReporter.body.includes("Access denied")}`,
      "200 + denial",
      asReporter.status === 200 && asReporter.body.includes("Access denied"),
    );

    const asAdmin = await get("/admin/users", admin.token);
    check(
      "admin sees user admin",
      `${asAdmin.status} title=${asAdmin.body.includes("User administration")}`,
      "200 + page",
      asAdmin.status === 200 && asAdmin.body.includes("User administration"),
    );

    const audit = await get("/admin/audit", admin.token);
    check(
      "audit log for admin",
      `${audit.status} log=${audit.body.includes("Audit log")}`,
      "200",
      audit.status === 200 && audit.body.includes("Audit log"),
    );

    const auditViewer = await get("/admin/audit", viewer.token);
    check(
      "audit log denied to viewer",
      `${auditViewer.status} denied=${auditViewer.body.includes("Access denied")}`,
      "denial",
      auditViewer.status === 200 && auditViewer.body.includes("Access denied"),
    );
  }

  // 2. GET list
  {
    const anon = await get("/api/admin/users", null);
    const asViewer = await get("/api/admin/users", viewer.token);
    const asAdmin = await get("/api/admin/users", admin.token);

    check("users API anon 401", String(anon.status), "401", anon.status === 401);
    check("users API viewer 403", String(asViewer.status), "403", asViewer.status === 403);

    const parsed = JSON.parse(asAdmin.body);
    check(
      "users API admin 200",
      `${asAdmin.status} users=${parsed.users?.length ?? "?"}`,
      "200 + users[]",
      asAdmin.status === 200 && Array.isArray(parsed.users) && parsed.users.length > 0,
    );
  }

  // 3. POST create
  {
    const asViewer = await send("POST", "/api/admin/users", viewer.token, {
      email: `nope-${randomUUID().slice(0, 6)}@example.edu`,
      permissions: ["reports:read"],
    });
    check("create denied to viewer", String(asViewer.status), "403", asViewer.status === 403);

    const invalid = await send("POST", "/api/admin/users", admin.token, {
      email: "not-an-email",
      permissions: ["reports:read"],
    });
    check("create validates email", String(invalid.status), "400", invalid.status === 400);

    const created = await send("POST", "/api/admin/users", admin.token, {
      email,
      displayName: "HTTP Check",
      permissions: ["reports:read"],
    });
    createdId = created.json?.id ?? null;
    check(
      "create user 201",
      `${created.status} id=${createdId ? "yes" : "no"}`,
      "201",
      created.status === 201 && Boolean(createdId),
    );

    const duplicate = await send("POST", "/api/admin/users", admin.token, {
      email,
      displayName: "HTTP Check",
      permissions: ["reports:read"],
    });
    check(
      "duplicate create 400",
      `${duplicate.status} code=${duplicate.json?.code}`,
      "400 duplicate-email",
      duplicate.status === 400 && duplicate.json?.code === "duplicate-email",
    );
  }

  // 4. PATCH permissions
  if (createdId) {
    const patched = await send("PATCH", `/api/admin/users/${createdId}`, admin.token, {
      permissions: ["reports:read", "reports:export"],
    });
    check("patch permissions 200", String(patched.status), "200", patched.status === 200);

    const list = await get("/api/admin/users", admin.token);
    const created = JSON.parse(list.body).users.find((user) => user.id === createdId);
    check(
      "patched permissions persisted",
      (created?.permissions ?? []).join(","),
      "reports:read,reports:export",
      (created?.permissions ?? []).join(",") === "reports:read,reports:export",
    );

    const disable = await send("PATCH", `/api/admin/users/${createdId}`, admin.token, {
      isActive: false,
    });
    check("patch disable 200", String(disable.status), "200", disable.status === 200);
  }

  // 5. last-admin guard over HTTP
  {
    const demoteSelf = await send("PATCH", `/api/admin/users/${admin.id}`, admin.token, {
      permissions: ["reports:read"],
    });
    check(
      "last admin demotion refused",
      `${demoteSelf.status} code=${demoteSelf.json?.code}`,
      "400 last-admin",
      demoteSelf.status === 400 && demoteSelf.json?.code === "last-admin",
    );

    const removeSelf = await send("PATCH", `/api/admin/users/${admin.id}`, admin.token, {
      remove: true,
    });
    check(
      "self removal refused",
      `${removeSelf.status} code=${removeSelf.json?.code}`,
      "400 self-lockout",
      removeSelf.status === 400 && removeSelf.json?.code === "self-lockout",
    );
  }

  // 6. remove the temporary user
  if (createdId) {
    const removed = await send("PATCH", `/api/admin/users/${createdId}`, admin.token, {
      remove: true,
    });
    check("remove user 200", String(removed.status), "200", removed.status === 200);

    const { rows: after } = await client.query(
      "select is_active, deleted_at from users where id = $1",
      [createdId],
    );
    check(
      "removal is soft",
      `${after[0]?.is_active} ${after[0]?.deleted_at ? "deleted_at set" : "no deleted_at"}`,
      "false + deleted_at",
      after[0]?.is_active === false && Boolean(after[0]?.deleted_at),
    );
  }
} finally {
  // leave nothing active behind even if an assertion threw
  if (createdId) {
    await client.query(
      "update users set is_active = false, deleted_at = coalesce(deleted_at, now()) where id = $1",
      [createdId],
    );
  }
}

console.table(rows);

await client.query("delete from sessions where session_token = any($1::text[])", [
  [admin.token, viewer.token, reporter.token],
]);
await client.end();

if (failures > 0) {
  console.error(`\n${failures} unexpected result(s).`);
  process.exitCode = 1;
} else {
  console.log("\nAdmin pages OK.");
}
