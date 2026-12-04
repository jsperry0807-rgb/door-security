---
title: Next.js implementation plan
group: Reference
weight: 4
---

# Door Security — Next.js Implementation Plan

> Historical planning document. Some choices have since evolved; see
> [Architecture](./architecture.md) for the current design.

**Target stack:** Next.js (App Router) + TypeScript + PostgreSQL + SVG floor plans
**Derived from:** `door_security_requirements.md` v1.0 (Oct 20, 2026)
**Status:** Plan only — no code written yet

---

## 1. Stack decisions

| Concern | Choice | Why / note |
| --- | --- | --- |
| Framework | Next.js App Router, TypeScript | Replaces "vanilla HTML/CSS/JS" in §6. Server Components keep report data off the client bundle. |
| Data access | `pg` (node-postgres) + Drizzle ORM | Parameterized queries and SQL migrations as §6 requires; Drizzle gives typed queries without hiding the SQL. Raw `sql` template escape hatch for aggregates. |
| Migrations | `drizzle-kit generate` → plain SQL in `db/migrations/` | Reviewable SQL, applied with `drizzle-kit migrate` in CI and deploy. |
| Auth | Auth.js (NextAuth v5), `microsoft-entra-id` provider, **database sessions** ✅ confirmed | DB sessions are the key call: deactivation and permission revocation take effect on the next request, satisfying §8 "changes take effect on subsequent authorized requests". JWT sessions would leave a disabled user valid until token expiry. |
| Local auth fallback | Credentials provider behind `DEV_AUTH=1` ✅ confirmed | Seeded dev accounts only, no shipped passwords (§10). |
| Styling | **Tailwind CSS v4 + shadcn/ui** (Radix, "nova" preset) ✅ confirmed | Components are vendored into `components/ui`, so contrast, focus states, and accessible markup stay editable. `components.json` pins the preset; `lib/utils.ts` re-exports `cn`. |
| Charts | Defer Chart.js | §6 marks it optional. Ship the KPI cards + table first; charts are a Phase 6 nice-to-have. |
| QR codes | `qrcode` (server-side SVG) | No client dependency, printable vector output. |
| Tests | Vitest (unit) + Playwright (E2E) | E2E maps 1:1 onto the §8 acceptance criteria. |
| Deploy | `next build` standalone in Docker; managed Postgres | Or Vercel + Neon/Supabase if hosting is handled. |

### Next.js 16 specifics that shape the code

- **`middleware.ts` is now `proxy.ts`** (Node.js runtime, exported function `proxy`). The plan's "middleware for UX redirects" is implemented there.
- **Cache Components is enabled** (`next.config.ts`). Routes prerender a static shell; any request-time work must sit behind `<Suspense>` and explicitly opt in with `await connection()`. `export const dynamic = "force-dynamic"` is **rejected** by the build.
- **Async request APIs are mandatory** in v16: `cookies()`, `headers()`, `params`, and `searchParams` are promises.
- **`next lint` no longer exists**; lint runs through the ESLint CLI.
- Node 20.9+ and TypeScript 5.1+ are required.

**Replacing "vanilla JS" is the only material deviation from the brief.** Everything in §2, §3, §7, §8 is stack-agnostic and is preserved verbatim in behavior.

---

## 2. Repo layout

```
.
├─ app/
│  ├─ layout.tsx, globals.css
│  ├─ (public)/login/page.tsx
│  ├─ (public)/access-denied/page.tsx
│  ├─ inspect/page.tsx                    # QR landing, mobile-first
│  ├─ inspect/submitted/page.tsx          # confirmation
│  ├─ (reports)/reports/page.tsx          # dashboard + map
│  ├─ (reports)/reports/doors/[id]/page.tsx
│  ├─ (admin)/admin/users/page.tsx
│  ├─ (admin)/admin/users/[id]/page.tsx
│  ├─ (admin)/admin/doors/page.tsx
│  ├─ (admin)/admin/doors/[id]/qr/page.tsx
│  ├─ (admin)/admin/audit/page.tsx
│  ├─ api/auth/[...nextauth]/route.ts
│  ├─ api/doors/route.ts
│  ├─ api/inspections/route.ts
│  ├─ api/reports/summary/route.ts
│  ├─ api/reports/doors/[id]/route.ts
│  ├─ api/reports/export/route.ts
│  ├─ api/admin/users/route.ts
│  ├─ api/admin/users/[id]/route.ts
│  └─ api/admin/doors/route.ts
├─ actions/            # server actions (inspection submit, admin mutations)
├─ lib/
│  ├─ auth.ts          # Auth.js config (providers, adapter, callbacks)
│  ├─ authz.ts         # getSessionUser / requirePermission / assertActive
│  ├─ permissions.ts   # permission key constants (single source of truth)
│  ├─ validation.ts    # zod schemas for every input
│  ├─ rate-limit.ts
│  └─ audit.ts
├─ db/
│  ├─ schema.ts        # Drizzle tables
│  ├─ queries/         # reports.ts, doors.ts, users.ts
│  ├─ migrations/
│  └─ seed.ts
├─ components/
│  ├─ floorplan/FloorPlan.tsx     # SVG + marker overlay
│  ├─ reports/*, admin/*, inspect/*
├─ tests/
│  ├─ unit/*, e2e/*, fixtures/permissions.ts
├─ middleware.ts       # coarse redirects only, never the authz boundary
├─ .env.example
└─ docker-compose.yml  # postgres for local dev
```

---

## 3. Data model

Trimmed DDL sketch (full version lands in `db/migrations/0001_init.sql`):

```sql
create table users (
  id uuid primary key default gen_random_uuid(),
  external_identity_id text unique,          -- Entra object id (oid)
  email citext not null unique,
  display_name text not null,
  is_active boolean not null default true,
  last_sign_in_at timestamptz,
  created_at timestamptz not null default now()
);

create table permissions (
  key text primary key,                      -- 'inspections:create', ...
  description text not null
);

create table user_permissions (
  user_id uuid not null references users(id),
  permission_key text not null references permissions(key),
  granted_at timestamptz not null default now(),
  granted_by uuid references users(id),
  primary key (user_id, permission_key)
);

create table floors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  building text not null default 'ECTS',
  floorplan_asset_path text not null,        -- /floorplans/ects-hallway.svg
  version int not null default 1,
  plan_width int not null,                   -- intrinsic SVG viewBox size
  plan_height int not null
);

create table doors (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,                 -- 'A-101', used in QR URL
  label text not null,                       -- 'A-101 — Hallway East'
  room text,
  floor_id uuid not null references floors(id),
  marker_x numeric(6,4),                     -- normalized 0..1 overlay coords
  marker_y numeric(6,4),
  svg_marker_id text,                        -- reserved: unused, the shipped plan is raster
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table inspections (
  id uuid primary key default gen_random_uuid(),
  door_id uuid not null references doors(id),
  user_id uuid not null references users(id),
  status text not null check (status in ('secured','not_secured')),
  inspected_at timestamptz not null default now(),   -- server assigned, UTC
  submission_id uuid not null unique,                -- idempotency key
  note text
);

create table audit_events (
  id bigserial primary key,
  actor_user_id uuid references users(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  occurred_at timestamptz not null default now()
);

create index inspections_door_time_idx on inspections (door_id, inspected_at desc);
create index inspections_time_idx on inspections (inspected_at desc);
```

Notes:
- `doors.code` is the stable ID in the QR URL; **never** the UUID, so codes stay human-readable and reprintable.
- Users are never hard-deleted; `is_active = false` plus `deleted_at` covers §3.4 removal while `inspections.user_id` keeps history intact.
- Latest status is a `lateral` join, not a table column, so history stays append-only.
- **Append-only enforcement at the DB level** (§4, §10): the runtime DB role gets `REVOKE UPDATE, DELETE ON inspections, audit_events`. Migrations run as a separate owner role. This is stronger than a code-level promise.

---

## 4. Auth and authorization architecture (the security spine)

Three layers, only the middle one is authoritative:

1. **`middleware.ts`** — UX only. No session → redirect to `/login?next=…`; signed-in but no `reports:read` hitting `/reports` → `/access-denied`. Fast, cacheable, *not* trusted.
2. **`lib/authz.ts`** — the real boundary. Every server action, route handler, and protected page calls one of:
   - `getSessionUser()` → joins `users` + `user_permissions`, returns `null` if `is_active = false`. **Deactivation check lives here**, once.
   - `requirePermission(key)` → throws `401` if no session, `403` if missing the permission (§8).
   - `requireAdmin()` for `users:manage` / `doors:manage` paths.
3. **Database role** — permission checks can't be bypassed by a buggy query path because destructive ops are revoked.

Rules the code must follow:
- Permissions come from `lib/permissions.ts` constants; no string literals at call sites.
- No endpoint infers access from client state, hidden links, or the presence of a UI element.
- Server actions are POST-only with Next's built-in Origin/Host check; route handlers that mutate add an explicit same-origin check (§7 CSRF).
- All authenticated routes opt out of caching (`dynamic = 'force-dynamic'` / `noStore()`), so no user's report data is served from a shared cache.
- Self-escalation impossible: permission mutations require `users:manage` and reject `targetUserId === actorUserId` for permission grants.

Permission → route map:

| Route | Required |
| --- | --- |
| `POST /api/inspections`, `actions/submitInspection` | `inspections:create` |
| `GET /api/doors` | any active session |
| `GET /reports*`, `GET /api/reports/*` | `reports:read` |
| `GET /api/reports/export` | `reports:export` |
| `/admin/users*`, `POST`/`PATCH` `/api/admin/users*` | `users:manage` |
| `/admin/doors*`, `POST`/`PATCH` `/api/admin/doors*` | `doors:manage` |
| `GET /admin/audit` | `users:manage` |

---

## 5. Phase plan

Each phase ends with the exit criteria from §8 that it satisfies.

### Phase 0 — Foundations (S)
- Scaffold Next.js + TS, `docker-compose.yml` (Postgres 16), `.env.example`, lint/format, CI running typecheck + tests.
- `db/schema.ts`, `0001_init.sql`, seed: one floor (from `../assets/floorplan/floorplan.json`), doors from CSV (a small starter subset until the school's door list arrives), 3 dev users (no passwords), 60 days of sample inspections, Entra id placeholders.
- **Exit:** `pnpm db:migrate && pnpm db:seed && pnpm dev` gives a working login page against a real DB.

### Phase 1 — Auth + permissions (M) → §8: unauthorized API returns 401/403, disabled user locked out

**Implemented (local):**

- Session table + opaque-token cookie. `lib/session.ts` re-reads `is_active`, `deleted_at`, and the permission grants on every request; `lib/session-constants.ts` keeps the cookie name importable from `proxy.ts` without pulling in `pg`.
- `lib/authz.ts`: `requireUser()`, `requirePermission(key)`, `HttpError(401|403)`, and `guarded()` so route handlers answer with JSON statuses instead of 500s.
- `lib/dev-auth.ts` + `/login` server action. **Not** Auth.js Credentials: that provider cannot use database sessions, and database sessions are what make revocation immediate. No password hashes exist; the check compares against `DEV_AUTH_PASSWORD` and is disabled unless `DEV_AUTH=1`.
- `proxy.ts` (Next 16's renamed middleware, Node runtime): cookie-presence redirects only.
- `/login`, `/access-denied`, `/admin/users` (read-only), `/api/doors`, `/api/admin/users`.
- `tools/check-permission-matrix.mjs` → 18/18 across five identities plus anonymous; `tools/check-dev-auth.ts` → 6/6 credential cases.

**Deviation to note:** page-level denial is rendered inline ("Access denied" / "Session ended") rather than thrown as a redirect. A redirect thrown while a Suspense boundary is streaming cannot change the status code, so the response arrives as 200 with a client-side redirect — inline denial is both testable and clearer. APIs still return real 401/403.

**Deferred to Phase 1b:** Auth.js `microsoft-entra-id` provider and the `accounts` table linkage, pending the app registration. Database sessions stay; only the credential source changes.

- Auth.js with `microsoft-entra-id` + Drizzle adapter, `strategy: 'database'`.
- `getSessionUser`, `requirePermission`, `/access-denied`, `/login`.
- `/admin/users` read-only list to verify permissions render.
- Audit helper `logAudit({actor, action, entityType, entityId, before, after})`.
- **Tests first:** permission-matrix integration test that hits every route × {reporter, viewer, viewer+export, admin, inactive, anonymous} and asserts 200/401/403.
- **Exit:** matrix test green; deactivating a user in SQL blocks their very next request.

### Phase 2 — Inspection flow (M) → §8: reporter submits, cannot read reports

**Implemented:**

- `/inspect?door=CODE` resolves the code against active doors, preselects it, and highlights it on the plan. Unknown or retired codes show an explicit message plus the dropdown, never a 404 or a crash.
- `components/inspect/inspection-form.tsx` — client component: door `Select`, native radio pair (`fieldset`/`legend`, no default), offline banner, "Recording…" pending state, and an identity line ("Reporting on D114 (D114) — IT Manager") directly above submit.
- `components/floorplan/floor-plan.tsx` — raster plan + absolutely positioned marker buttons with keyboard support, selected-door ring and code chip, and 1×–3× zoom.
- `lib/inspections.ts` is the single write path: active-door check, status check, database-assigned timestamp, `submissionId` dedupe, and a 20/minute rate limit. Kept out of the server action so it can be tested directly.
- `app/inspect/submitted/page.tsx` re-reads the row and scopes it to the reporter.
- `submission_attempts` table (migration `0003`) holds the rate-limit ledger, so rejected attempts never pollute the append-only inspection history and the counters can be pruned.

**Deviations from the written plan:**

- Rate limiting lives in a dedicated `submission_attempts` table rather than counting `inspections`. Counting history would have made every rejected attempt part of the permanent record, and rate-limit rows must be prunable.
- Sample doors now carry `marker_x`/`marker_y` values so the map is usable during development. These are illustrative positions, not surveyed coordinates; Phase 5's placement editor replaces them.
- `/inspect` was added to the proxy matcher so anonymous visitors get a real 307 to `/login` instead of a streamed client-side redirect.

**Verification:** `tools/check-inspection-flow.ts` (6 rules) and `tools/check-inspect-pages.mjs` (7 page checks) both green.

- `/inspect?door=CODE`: resolve code → door (404-style friendly error for bad/disabled codes), mobile form, floor map with the selected door highlighted, `<fieldset>` radios with **no default**, "checking…" then submit.
- Door dropdown of active doors (`GET /api/doors`, any session), re-renders map + identity line.
- `actions/submitInspection`: zod validation → `requirePermission('inspections:create')` → insert with `now()` and client `submission_id` (unique index catches double submits) → audit → redirect to confirmation.
- Confirmation screen shows door label, room, status, formatted time, and a "Scan another door" action.
- Error handling: offline banner (`navigator.onLine` + fetch `AbortSignal.timeout`), retry-once, explicit failed-submission state that keeps the user's choice and doesn't double-insert.
- Rate limit: 20 submissions/min/user, 100/min/IP, DB-backed (`rate-limiter-flexible` + Postgres store so it survives multiple instances).
- **Exit:** acceptance criteria 1, 2, 3, 9 pass; double-click yields one row.

### Phase 3 — Reports dashboard (L) → §8: date range math, door selection, latest status

**Implemented:**

- `lib/reports.ts` owns two things: `resolveDateRange()` and the aggregate query. Local midnight is converted to a UTC instant with a DST-aware offset lookup (solved twice for transition days), so a day is 23/24/25 hours and boundaries lose nothing: `start` inclusive, `end` exclusive.
- The summary query joins range counts and all-time latest separately (`range_counts` subquery + `left join lateral`), so changing the date filter cannot move the latest-status numbers. Verified by comparing two ranges on the same data.
- `/reports`: presets (7/30/90) as links plus a GET form for custom dates, KPI row (inspections, unsecured + %, doors unsecured now, never/stale), numbered map, sortable/filterable door table, per-door links.
- `/reports/doors/[id]`: range stats, latest status with stale/outside-range markers, and the append-only history paginated 50 at a time.
- `GET /api/reports/summary`, `GET /api/reports/doors/[id]`, `GET /api/reports/export`. Export requires `reports:export` independently of `reports:read`, is `no-store`, and neutralises spreadsheet formula injection.
- `components/floorplan/floor-plan.tsx` gained `labels` and `alertCodes`, so the same component serves the inspection picker and the report map.

**Deviations / notes:**

- `/reports` was added to the proxy matcher: an unauthenticated visitor now gets a real 307 rather than a streamed client-side redirect.
- CSV stays per-door rather than a raw inspection dump. Raw dumps would leak inspector identities into an export that only requires `reports:export`; per-door aggregates still satisfy §3.3's "CSV export" without expanding the data surface.
- Sample doors carry illustrative coordinates, so the map is populated. Real positions still come from Phase 5.

**Verification:** `tools/check-reports-range.ts` (9 rules incl. DST 23h/25h and latest-vs-range), `tools/check-reports-pages.mjs` (14 checks: 401/403 split, CSV gating, escaping).

- `/reports` server component: `from`/`to` from search params, default last 7 days.
- **Timezone:** store `timestamptz` UTC; interpret `from`/`to` as inclusive local dates in `SCHOOL_TIMEZONE` (default `America/Denver`), convert to `[start_of_from, start_of_day_after_to)` UTC instants. One helper, `resolveDateRange()`, used by every query and the CSV — no duplicated date math.
- Summary SQL in one round trip:
  - per-door aggregates with `count(*) filter (where status='not_secured')`,
  - latest inspection via `left join lateral (… order by inspected_at desc limit 1)`,
  - KPI rollup from that CTE.
- KPI cards: total inspections, unsecured count, unsecured %, doors currently unsecured (latest status, independent of range). Each shows raw count **and** percentage (§3.3).
- States: `Never inspected`, `Stale` (`STALE_AFTER_HOURS`, default 24) with age text ("last report 3 days ago"), `Latest outside selected period` badge.
- `FloorPlan.tsx`: raster base (`/floorplans/ects-hallway-native.jpg`, 1012×812 per `floorplan.json`) inside a zoom/pan container, with absolutely positioned markers at normalized `marker_x/marker_y`. Selected door gets a halo ring. Marker = number (unsecured count in range) + shape encoding (triangle/`!`) so status is not color-only. Click a marker → door detail; select a door → scroll it into view.
- Door detail: counts, %, latest status + time, chronological history table (paged, 50/page), all range-aware.
- Sorting/filtering by door, status, unsecured frequency (`?sort=&dir=&status=`).
- CSV export: streamed route handler, gated on `reports:export`, prefixes `=+-@` with `'` to stop formula injection, audits the export.
- **Exit:** criteria 5, 6 pass; range change never touches the latest-status numbers.

### Phase 4 — User administration (M) → §8: add/disable/reactivate/permission change

**Implemented:**

- `lib/admin-users.ts` holds every mutation: create, permission replacement, activate/deactivate, soft removal. Server actions and the JSON API are thin wrappers, so the rules are testable without HTTP.
- Audit entries are written **inside the same transaction** as the change. An action that mutates without a record is not possible through these functions.
- **Last-admin guard**: the transaction locks all active admin rows (`select … for update`) before deciding, so two administrators cannot demote each other into zero. The same guard covers disable, remove, and permission changes.
- Disabling or removing deletes the target's sessions, so access ends on the next request rather than at session expiry.
- Removal is soft (`deleted_at`), which keeps inspections attributed and satisfies "preserve inspector identity".
- `/admin/users` (search, add, table), `/admin/users/[id]` (permissions, access actions, per-account audit trail), `/admin/audit` (read-only log).
- Confirmation prompts on save, disable, and remove. The server re-checks `users:manage` regardless, so the prompt is confirmation, not authorization.

**Decisions worth recording:**

- Self-service is allowed for administrators *except* lockout paths: you cannot disable or remove your own account, and you cannot remove your own `users:manage` while you are the last active administrator. The requirements explicitly anticipate the self-demotion attempt, which implies self-modification is otherwise permitted.
- The audit log is paginated by recency (200 rows) rather than filtered; Phase 6 can add filters if the log grows.
- The JSON API returns 400 with a machine-readable `code` (`last-admin`, `self-lockout`, `duplicate-email`) so a client can explain the refusal without parsing prose.

**Verification:** `tools/check-admin-users.ts` (13 rules) and `tools/check-admin-pages.mjs` (19 HTTP checks).

- Only users with users:manage may access user administration screens and APIs.
- Display a searchable user list with name, email/login identifier, assigned permissions, status, and last sign-in when available.
- Allow administrators to add users by existing organization identity, assign or revoke reporting/viewing/export permissions independently, and disable or reactivate access.
- Allow removal from the application without deleting historical inspection records; preserve inspector identity or a retained audit-safe identifier.
- Require confirmation for disabling/removing a user or changing privileged permissions.
- Prevent the last active administrator from removing their own administrative access.
- Record administrative changes in an audit log: actor, target, action, old/new values, and server timestamp.
- Provide a separate door-management view for adding, editing, disabling, and locating doors on floor plans, and generating/reprinting QR codes.

### Phase 5 — Door administration + QR (M)

**Implemented:**

- `lib/doors.ts`: create / update / activate-deactivate with code format + case-insensitive uniqueness, marker range validation, and audit entries in the same transaction.
- `/admin/doors`: add form, search, per-door "Manage", print, and QR links, placement/status columns.
- `/admin/doors/[id]`: details, floor selector, click-to-place editor with zoom, live QR preview, print-one-label and print-all actions, disable/reactivate with confirmation.
- `/admin/doors/print`: cut-out sheet of every active door's QR with print-media styles; `?door=<id>` prints a single enlarged label (disabled doors included, with a warning).
- `GET /api/doors/{id}/qr`: SVG via `qrcode`, gated on `doors:manage`, payload `APP_BASE_URL/inspect?door=CODE`.

**Decisions worth recording:**

- Doors are never deleted, only disabled. A printed QR code must stay explainable, and inspections reference the row.
- Codes are unique case-insensitively, so `d114` cannot be created alongside `D114` — two labels that scan to different URLs but read identically on paper would be a support problem.
- Marker coordinates are snapped to four decimals before storage, matching the map's normalized space and keeping diffs readable.
- The door JSON API (`POST`/`PATCH /api/admin/doors`) from the original plan was not built: door administration is form-driven, and every rule lives in `lib/doors.ts` where it is directly tested. Easy to add later for integrations.

**Verification:** `tools/check-doors.ts` (9 rules) and `tools/check-doors-pages.mjs` (10 HTTP checks).

- Door CRUD with `is_active` toggle (never delete rows referenced by inspections).
- Map placement editor: click the floor plan to set `marker_x/marker_y`, arrow keys to nudge — the practical way to build the door→map mapping without hand-editing coordinates.
- Bulk placement: CSV import (`code,label,room,marker_x,marker_y`) and a "needs coordinates" queue. At ~300 doors on one floor, click-per-door alone is the slow path.
- QR: `GET /admin/doors/[id]/qr.svg` renders `https://<host>/inspect?door=CODE` via `qrcode`; print sheet route with N-per-page labels + door code and room text; regenerate/reprint is idempotent (code never changes).
- **Exit:** printed QR scanned on a phone lands on a preselected, highlighted door.

### Phase 6 — Hardening, tests, docs (M)

**Implemented:**

- **Playwright** (`tests/e2e/inspection.spec.ts`, 8 tests) covering the real browser path: sign-in, QR preselection, status selection, submit → confirmation, the no-status refusal, door switching, viewer/reporter denials, an admin page, and the range-change behaviour on the dashboard. This closes the gap where the server action had never been exercised through a UI.
- **Security headers** in `next.config.ts`: CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production, `no-store` + `noindex` on APIs, `X-Robots-Tag: noindex` on admin/inspect/report screens. Verified over HTTP.
- **Sign-in throttling**: `login_attempts` ledger (migration `0004`), 10 failures per email per 5 minutes. Failures only — successful sign-ins never count, so routine use cannot lock a user out.
- **Accessibility**: skip link, `#main` targets on every page, visible focus rings, `prefers-reduced-motion` block, native radio group with `fieldset`/`legend`, warning/status text alongside colour, print styles for the QR sheet.
- **`docs/operations.md`**: role separation with `REVOKE` statements, retention table and the reviewed purge procedure, backup/restore plus a quarterly drill checklist, incident response, health checks, and known limitations.

**Notes:**

- CSP keeps `'unsafe-inline'` for scripts because Next injects inline bootstrap code. A nonce-based policy is the correct upgrade and is documented as such rather than implied to be done.
- The Playwright suite writes real inspections (append-only) and runs against a development database. It also reuses an existing server on port 3100 when one is running.
- Rate limiting now exists on both write paths that matter: inspections (`submission_attempts`) and sign-in (`login_attempts`).

**Verification:** `pnpm test:e2e` 8/8, plus the full shell suite re-run after the header and throttling changes.

- Rate limiting review, security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, HSTS), session cookie flags, `noindex` on admin.
- Accessibility pass: keyboard-only walk of all flows, visible focus, fieldset/legend on the radio pair, `aria-live` for submit results, contrast audit, non-color status cues.
- Retention + ops docs: backup/restore runbook, retention policy, DB role separation, restore drill.
- README with setup, env matrix, migration commands, deployment notes; `.env.example` complete.
- Optional: Chart.js trend line on the door detail page.

---

## 6. Floor plan pipeline — converted; the source is raster

Run on this machine (PyMuPDF 1.28.2 in `.venv-tools`):

| Check | Result |
| --- | --- |
| Pages | 1, 792 × 612 pt |
| Content | **one JPEG image — 1012 × 812 px, `DCTDecode`**, placed 40.5,36 → 751.4,606.4 |
| Vector content | 8 trivial drawing ops + 2 characters of text — a frame, not the plan |
| Text layer / embedded files | none |

**Conclusion: there is no vector data to extract.** `get_svg_image()` or any SVG converter would only wrap that same JPEG in an `<svg><image>` tag. The "PDF → SVG" step is moot: the plan is a ~115 DPI raster of a CAD drawing, not a vector document.

Delivered:
- `../assets/floorplan/ects-hallway-native.jpg` — native pixels re-extracted at quality 95, **195 KB**. Use this; re-rendering the PDF page only upscales and adds bytes.
- `../assets/floorplan/floorplan.json` — manifest: `1012 × 812`, aspect `1.2463`, marker coordinate space, source hash.
- `tools/extract_floorplan.py` — reproducible re-extraction (source PDF now lives at `assets/ECTS Hallwway Color Map.pdf`). Verified: re-running it reproduces the same image hash `2d03376a`.

Design consequences (locked in):

1. **Raster background + DOM marker overlay.** Native-size image in a zoom/pan container; markers absolutely positioned in normalized 0–1 coordinates. No inline-SVG requirement, no sanitizing, nothing to trace.
2. **Selected-door highlight = halo ring around the marker**, not a polygon fill. `svg_marker_id` stays in the schema but is unused (future vector plan).
3. **The map is a locator, not a label reader.** Door codes on the drawing are ~5–6 px tall — readable only around 3× zoom. The UI must therefore not depend on reading the drawing: numbered markers, a searchable/sortable door table, and a zoom control carry navigation. Click marker → select; select door → scroll/zoom to it.
4. **~300 doors on this single floor.** Hand-placing 300 markers is the real Phase 5 cost, so the editor needs click-to-place with keyboard nudge, bulk CSV import (`code,label,room,marker_x,marker_y`), and a "needs coordinates" queue.

**Rejected — tracing to SVG.** `vtracer` hard-crashes with an access violation under Python 3.15, and tracing a 1012 × 812 line drawing turns 5 px text into blobs: worse legibility, no semantic gain, since traced paths still can't be addressed per door. `potrace`/Inkscape would hit the same text problem.

**One ask, not a blocker:** a higher-resolution export (original Visio/CAD, or 300–400 DPI PNG/vector PDF) would make the plan genuinely readable. The app is built to work without it.

**Also still needed:** the door list. The drawing carries ~300 labels (`A123 STO`, `D142 OFF`, `B150 CORR`, …) but there is no text layer, no local OCR, and reading them off a blurred scan would be guesswork. Seed from a school-provided list or a reviewed CSV (`code,label,room`).

Local Postgres: `docker` is available, so `docker-compose.yml` is the DB path (no local `psql` needed).

---

## 7. Testing plan mapped to acceptance criteria

| Criterion (§8) | Test |
| --- | --- |
| Reporter submits both statuses, confirmation shown, no report access | E2E `reporter.spec.ts` + API 403 checks |
| Viewer views but cannot submit | E2E `viewer.spec.ts`, `POST /api/inspections` → 403 |
| Both permissions | E2E `both.spec.ts` |
| Admin add/disable/reactivate/permission change takes effect next request | E2E `admin.spec.ts` (re-login-free check) |
| Date range recalculates counts, latest status unchanged | Unit tests on `resolveDateRange` + SQL integration test with fixtures across boundaries (23:59 / 00:00 local) |
| Selecting a door updates panel + SVG highlight | E2E assertion on marker class + detail panel text |
| Disabled user blocked, history intact | Integration test + `count(*)` before/after |
| 401 vs 403 correctness | Permission-matrix test (the core suite) |
| Inspections store actor, door, status, server timestamp | DB assertion in submission test |

Also: `resolveDateRange` DST-boundary cases, idempotency (same `submission_id` twice → one row), CSV formula escaping, last-admin guard concurrency test.

---

## 8. Decisions

### Confirmed
| # | Question | Answer |
| --- | --- | --- |
| 1 | Entra ID available? | **Yes** — Entra ID provider with DB sessions, plus `DEV_AUTH=1` local fallback. Entra app registration (client id/secret, redirect URI) is needed before Phase 1 can authenticate for real; until it exists, the dev provider carries development. |
| 2 | Viewer gets export by default? | **No** — `reports:export` is separate and admin-only in seed data. |
| 3 | Buildings/floors | 1 building, 1 floor (ECTS hallway), schema multi-floor-ready. |

### Still open (defaults assumed so work can start)
| # | Question | Assumed default | Cost to change |
| --- | --- | --- | --- |
| 4 | Retention | Inspections 3 years, audit 7 years (documented, enforced by a scheduled job) | Low |
| 5 | Not Secured notifications | Out of scope v1; leave an `audit_events` hook | Medium |
| 6 | Stale threshold | `STALE_AFTER_HOURS=24`, env-configurable, no hardcoded numbers | None |
| 7 | Entra group → permission mapping | In-app toggles only for v1; revisit if IT owns group assignment | Medium |


---

## 9. Risks

- **Floor plan legibility, not fidelity.** The plan is a 1012 × 812 raster with ~5 px text, so it will never be readable as a document. Accepted: it is a locator, complemented by numbered markers, search, and a door table. A higher-res export is the only real fix; the UI doesn't depend on it.
- **Entra ID provisioning.** Group-to-permission mapping is the tricky part; if IT owns group assignment, plan for a sync job instead of in-app toggles. Confirm before Phase 4.
- **Database sessions cost a round trip per request.** Acceptable at this scale, and it's what makes deactivation instant. If it becomes hot, cache `is_active` for ≤30s rather than switching to JWT.
- **Next.js caching defaults** can silently serve one user's data to another if a route isn't marked dynamic. Mitigated by an explicit `noStore()` in `getSessionUser`'s consumers plus a test that fetches a report page twice as different users.
