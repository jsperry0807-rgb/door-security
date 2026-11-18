/**
 * Reports dashboard checks over HTTP.
 *
 *   pnpm dev                                  # or pnpm start
 *   node tools/check-reports-pages.mjs
 *
 * Covers: page protection, the read/export split, range parameters reaching the
 * query, and CSV injection escaping.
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
  return token;
}

async function get(path, token) {
  const response = await fetch(`${BASE}${path}`, {
    headers: token ? { cookie: `door_security_session=${token}` } : {},
    redirect: "manual",
  });
  return { status: response.status, body: await response.text(), headers: response.headers };
}

const rows = [];
let failures = 0;

function check(name, actual, expected, ok) {
  if (!ok) failures += 1;
  rows.push({ check: name, actual, expected, ok });
}

const viewer = await sessionFor("viewer@example.edu");
const reporter = await sessionFor("reporter@example.edu");
const exporter = await sessionFor("exporter@example.edu");
const admin = await sessionFor("admin@example.edu");

// An obviously hostile door label, to prove CSV export neutralises it.
const evilCode = `TMP-${randomUUID().slice(0, 8)}`;
const evilLabel = "=HYPERLINK(\"http://example.test\")";
const { rows: floorRows } = await client.query("select id from floors limit 1");
await client.query(
  "insert into doors (code, label, room, floor_id, is_active) values ($1,$2,$3,$4,true)",
  [evilCode, evilLabel, "TEST", floorRows[0].id],
);

try {
  // 1. Anonymous
  {
    const { status } = await get("/reports", null);
    check("anonymous /reports → sign in", String(status), "307", status === 307);
  }

  // 2. Reporter lacks reports:read
  {
    const { status, body } = await get("/reports", reporter);
    check(
      "reporter denied dashboard",
      `${status} denied=${body.includes("Not permitted to view reports")}`,
      "200 + denial",
      status === 200 && body.includes("Not permitted to view reports"),
    );
  }

  // 3. Viewer sees KPIs and the unsecured count
  {
    const { status, body } = await get(
      "/reports?from=2026-10-01&to=2026-11-30",
      viewer,
    );
    check(
      "viewer sees dashboard",
      `${status} kpi=${body.includes("Inspections in range")} pct=${body.includes("% of inspections in range")}`,
      "200 + KPIs",
      status === 200 &&
        body.includes("Inspections in range") &&
        body.includes("% of inspections in range"),
    );
  }

  // 4. Summary API: 401 / 403 / 200
  {
    const anon = await get("/api/reports/summary?from=2026-10-01&to=2026-11-30", null);
    const rep = await get("/api/reports/summary?from=2026-10-01&to=2026-11-30", reporter);
    const view = await get("/api/reports/summary?from=2026-10-01&to=2026-11-30", viewer);

    check("summary anon 401", String(anon.status), "401", anon.status === 401);
    check("summary reporter 403", String(rep.status), "403", rep.status === 403);

    let parsed = null;
    try {
      parsed = JSON.parse(view.body);
    } catch {
      parsed = null;
    }

    check(
      "summary viewer 200",
      `${view.status} doors=${parsed?.doors?.length ?? "?"}`,
      "200 + doors[]",
      view.status === 200 && Array.isArray(parsed?.doors) && parsed.doors.length > 0,
    );
  }

  // 5. Range filter actually reaches the query
  {
    const wide = await get("/api/reports/summary?from=2026-10-01&to=2026-11-30", viewer);
    const narrow = await get("/api/reports/summary?from=2026-11-01&to=2026-11-02", viewer);
    const wideTotal = JSON.parse(wide.body).kpis.totalInspections;
    const narrowTotal = JSON.parse(narrow.body).kpis.totalInspections;
    check(
      "range changes counts",
      `${wideTotal} vs ${narrowTotal}`,
      "wide > narrow",
      wideTotal > narrowTotal,
    );
  }

  // 6. Export permission split
  {
    const asViewer = await get("/api/reports/export?from=2026-10-01&to=2026-11-30", viewer);
    const asExporter = await get("/api/reports/export?from=2026-10-01&to=2026-11-30", exporter);
    check("export denied to viewer", String(asViewer.status), "403", asViewer.status === 403);
    check(
      "export allowed with reports:export",
      `${asExporter.status} csv=${asExporter.headers.get("content-type")?.includes("text/csv")}`,
      "200 text/csv",
      asExporter.status === 200 &&
        (asExporter.headers.get("content-type") ?? "").includes("text/csv"),
    );

    const lines = asExporter.body.trim().split("\r\n");
    check(
      "csv has header + one row per door",
      `${lines.length - 1} rows`,
      "> 1",
      lines.length > 1 && lines[0].startsWith("door_code,"),
    );

    check(
      "csv neutralises formula injection",
      asExporter.body.includes("'=HYPERLINK") ? "quoted" : "raw",
      "prefixed with '",
      asExporter.body.includes("'=HYPERLINK"),
    );
  }

  // 7. Door detail requires reports:read, and admin sees admin pages
  {
    const { rows: doorRows } = await client.query(
      "select id from doors where code = $1",
      ["D114"],
    );
    const doorId = doorRows[0]?.id;
    if (doorId) {
      const rep = await get(`/reports/doors/${doorId}`, reporter);
      const view = await get(`/reports/doors/${doorId}`, viewer);
      check(
        "door detail denied to reporter",
        `${rep.status} denied=${rep.body.includes("require")}`,
        "denial",
        rep.status === 200 && rep.body.includes("reports:read"),
      );
      check(
        "door detail for viewer",
        `${view.status} history=${view.body.includes("Inspection history")}`,
        "200 + history",
        view.status === 200 && view.body.includes("Inspection history"),
      );
    }
  }

  // 8. Admin still has both capabilities
  {
    const { status } = await get("/api/reports/export?from=2026-10-01&to=2026-11-30", admin);
    check("admin can export", String(status), "200", status === 200);
  }
} finally {
  await client.query("delete from doors where code = $1", [evilCode]);
}

console.table(rows);

await client.query(
  "delete from sessions where session_token = any($1::text[])",
  [[viewer, reporter, exporter, admin]],
);
await client.end();

if (failures > 0) {
  console.error(`\n${failures} unexpected result(s).`);
  process.exitCode = 1;
} else {
  console.log("\nReports pages OK.");
}
