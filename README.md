# Door Security Inspection System

Authenticated web app for recording whether a door is **Secured** or **Not Secured** by scanning a door-specific QR code, and for reviewing current status and inspection history.

Requirements: [`docs/door_security_requirements.md`](docs/door_security_requirements.md)
Plan: [`docs/nextjs_implementation_plan.md`](docs/nextjs_implementation_plan.md)

## Documentation

**Published site:** <https://jsperry0807-rgb.github.io/door-security/>

The site combines hand-written guides with an API reference generated from the
JSDoc in the source. Build it locally with:

```bash
pnpm docs:build     # writes docs-site/
pnpm docs:watch     # rebuild on changes
```

GitHub Actions publishes it on every push to `main` that touches source or docs
(`.github/workflows/pages.yml`). One-time setup: Settings → Pages → Source:
**GitHub Actions**.

Start with [`docs/index.md`](docs/index.md), or open the rendered
[documentation site](https://jsperry0807-rgb.github.io/door-security/).

> Inspections are **reported observations**, not verified physical security and not live monitoring. Every status shown in the UI carries the time it was observed.

## Stack

| Layer | Choice |
| --- | --- |
| App | Next.js 16 (App Router, Cache Components), React 19, TypeScript |
| UI | Tailwind CSS v4, shadcn/ui (Radix), lucide icons |
| Data | PostgreSQL 17, Drizzle ORM + SQL migrations |
| Auth | Auth.js (Entra ID) with database sessions — **Phase 1** |

## Prerequisites

- Node.js 20.9+ (developed on 26.x)
- pnpm
- Docker (for the local Postgres container)

## Setup

```bash
pnpm install
cp .env.example .env.local     # then fill in the blanks
pnpm db:up                     # start Postgres (host port 5434)
pnpm db:migrate                # apply migrations
pnpm db:seed                   # sample floor, doors, users, inspections
pnpm dev                       # http://localhost:3000
```

Verify the schema and its invariants at any time:

```bash
pnpm db:verify
```

## Scripts

| Script | Purpose |
| --- | --- |
| `pnpm dev` | Development server |
| `pnpm build` / `pnpm start` | Production build and server |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm lint` | ESLint |
| `pnpm db:up` / `pnpm db:down` | Start / stop the Postgres container |
| `pnpm db:generate` | Generate a migration from `db/schema.ts` |
| `pnpm db:migrate` | Apply pending migrations (drizzle-kit, development) |
| `pnpm db:migrate:prod` | Apply pending migrations with runtime dependencies only (used by the container) |
| `pnpm db:seed` | Idempotent development seed |
| `pnpm db:import-doors <file.csv>` | Import/update doors from CSV |
| `pnpm tsx tools/reset-doors.ts --yes` | Snapshot then delete all doors + inspections |
| `pnpm tsx tools/grant-admin.ts <email>` | Create/repair an administrator |
| `pnpm db:verify` | Check tables, indexes, append-only triggers |
| `pnpm db:studio` | Drizzle Studio |

## Deploying

Production runs on Railway from the committed `Dockerfile`. Migrations are the
pre-deploy step, so a broken migration blocks the release instead of shipping an
app whose tables do not exist.

**Full runbook: [`docs/deployment-railway.md`](docs/deployment-railway.md).**

The short version:

1. Push the repository to GitHub and deploy it in Railway with a Postgres
   service.
2. Set `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `DEV_AUTH=0`, and the three
   `ENTRA_*` variables. Generate a domain and the public origin is picked up
   automatically from `RAILWAY_PUBLIC_DOMAIN`; set `APP_BASE_URL` only when a
   custom domain serves the app (QR codes encode it).
3. Bootstrap the database once: `SEED_SAMPLE_DATA=0 SEED_DEMO_ACCOUNTS=0 pnpm
   db:seed` for the floor and permission catalog, `pnpm db:import-doors` for
   real doors, then `pnpm tsx tools/grant-admin.ts` for the first administrator.
4. Print QR labels only after `APP_BASE_URL` is final.

## Project layout

```
app/            Routes (App Router)
components/ui/  shadcn/ui primitives
db/             schema.ts, migrations/, seed.ts, import-doors.ts, verify.ts
lib/            db.ts (lazy pg pool + Drizzle), utils.ts
assets/floorplan/  Source plan image + manifest (see below)
docs/           Requirements and implementation plan
tools/          One-off tooling (floor plan extraction)
```

## Database notes

- **Postgres runs on host port 5434** (not 5432/5433 — those are blocked by Hyper-V port reservations on the development machine).
- `inspections` and `audit_events` are **append-only**: migration `0001` installs triggers that reject `UPDATE` and `DELETE`. Retention jobs must disable those triggers deliberately in a reviewed migration.
- `inspections(door_id, inspected_at desc)` and `inspections(inspected_at desc)` are indexed for the dashboard queries.
- Inspection timestamps are always server-assigned UTC (`timestamptz`). Report date ranges are interpreted in `SCHOOL_TIMEZONE`.

## Floor plan

`assets/floorplan/ects-hallway-native.jpg` is extracted from the school's PDF. It is a **raster** (1012 × 812), not vector — the source PDF contains a single embedded JPEG. The plan is used as a background image with an overlaid, click-positioned marker layer; see the plan doc for consequences.

The served copy lives at `public/floorplans/ects-hallway-native.jpg` (Next only serves static files from `public/`). Re-extract and copy after replacing the source:

```bash
python -m venv .venv-tools
.venv-tools/Scripts/pip install pymupdf
.venv-tools/Scripts/python tools/extract_floorplan.py
```

## Seed data

`pnpm db:seed` creates local-only identities (no passwords shipped):

| Email | Permissions | Status |
| --- | --- | --- |
| `admin@example.edu` | all five | active |
| `viewer@example.edu` | `reports:read` | active |
| `exporter@example.edu` | `reports:read`, `reports:export` | active |
| `reporter@example.edu` | `inspections:create` | active |
| `inactive@example.edu` | all five | **inactive** |

Seventeen sample doors and ~200 example inspections give the reports screens something to render. Door codes are sample data, not the school's authoritative list.

**Sample doors and inspections are optional.** Run with `SEED_SAMPLE_DATA=0` to seed only the accounts and the floor — useful once real doors exist, because a plain `pnpm db:seed` would otherwise re-add the seventeen demo doors:

```bash
SEED_SAMPLE_DATA=0 pnpm db:seed
```

### Clearing the demo doors

`pnpm tsx tools/reset-doors.ts --yes` writes a JSON snapshot to `backups/`, then deletes every door and inspection inside one transaction with the append-only trigger disabled. Users, permissions, the floor, and the audit log are untouched — only the doors and their history go. New doors added afterwards start with a clean history.

## Authentication and authorization

**Sessions are opaque tokens in PostgreSQL, not JWTs.** The cookie holds a random token; every request re-reads the session row, the user's `is_active` flag, and their permission grants. That is what makes "changes take effect on subsequent authorized requests" literally true — disabling a user or revoking a permission invalidates their next request, not their next token refresh.

Three layers, only the middle one authoritative:

| Layer | Job |
| --- | --- |
| `proxy.ts` (Next 16 renamed `middleware.ts`) | Redirects cookie-less visitors to `/login`; returns 401 JSON for cookie-less `/api/*`. UX only. |
| `lib/authz.ts` (`requirePermission`, `requireUser`) | The real boundary. Returns 401 when unauthenticated, 403 when the user lacks the capability. |
| Database triggers (migration `0001`) | Inspections and audit events are append-only regardless of any code path. |

Permissions are independent capabilities: `inspections:create`, `reports:read`, `reports:export`, `users:manage`, `doors:manage`. A reporter does not implicitly get reporting access, and a viewer does not implicitly get export.

### Signing in with Microsoft (Entra ID)

`lib/entra.ts` implements OIDC authorization code **with PKCE** directly, rather than adopting Auth.js. Auth.js owns its own cookie and tables, and this app's security property depends on its own session model — a second session system would mean two places to get deactivation wrong.

- `GET /api/auth/entra/start` — sets `state`, PKCE verifier, and `nonce` in short-lived httpOnly cookies, then redirects to Microsoft.
- `GET /api/auth/entra/callback` — checks `state`, exchanges the code, verifies the ID token signature against the tenant JWKS plus issuer, audience, and nonce, then creates a **normal application session**.
- Accounts are **not auto-provisioned**. An unknown email is refused with a clear message; an administrator adds the account first. The Entra object id (`oid`) is stored on first sign-in so a later email change cannot take over the account.
- A disabled account is refused at the door, and any existing sessions were already destroyed when it was disabled.

App registration requirements:

| Setting | Value |
| --- | --- |
| Platform | Web |
| Redirect URI | `<APP_BASE_URL>/api/auth/entra/callback` (e.g. `http://localhost:3000/api/auth/entra/callback`) |
| Client secret | Value goes in `ENTRA_CLIENT_SECRET` |
| Tenant | `ENTRA_TENANT_ID` (single tenant is assumed) |
| API permissions | `openid`, `profile`, `email` (delegated) |

If sign-in fails with `AADSTS50011`, the redirect URI in Azure does not match `APP_BASE_URL` exactly — including port and trailing path.

**Bootstrap the first real admin** (Entra refuses unknown accounts, so someone has to exist first):

```bash
pnpm tsx tools/grant-admin.ts principal@school.edu "Pat Principal"
```

They then sign in with Microsoft; the object id links on that first sign-in.

### Signing in locally

With `DEV_AUTH=1` and `DEV_AUTH_PASSWORD` set in `.env.local`, the login page also offers a local password form. This path exists only for development:

- It is **not** Auth.js "Credentials" — that provider cannot use database sessions.
- No password hashes are stored anywhere; the check compares against `DEV_AUTH_PASSWORD`.
- Setting `DEV_AUTH=0` disables it entirely, leaving Microsoft as the only way in.

### Verifying the matrix

```bash
pnpm dev                                        # in one terminal
node tools/check-permission-matrix.mjs          # in another
pnpm tsx tools/check-dev-auth.ts                # credential edge cases
```

The matrix script creates a session per seeded user and asserts 18 combinations across `/api/doors`, `/api/admin/users`, and `/admin/users`.

## Status

**Phase 0 complete** - scaffold, schema, migrations, seed, verification.

**Phase 1 (local) complete** - session layer, permission boundary, sign-in/out.

**Phase 2 complete** - QR inspection flow, confirmation screen, submission rules.

**Phase 3 complete** - reports dashboard, date ranges, floor map, CSV export.

**Phase 4 complete** - user administration, last-admin guard, audit log.

**Phase 5 complete** - door administration, plan placement editor, QR codes.

**Phase 6 complete** - browser tests, security headers, sign-in throttling, accessibility basics, operations runbook.

**Entra ID sign-in is wired** (`/api/auth/entra/start` → Microsoft → callback → normal database session). `pnpm tsx tools/check-entra.ts` and `node tools/check-entra-http.mjs` cover the plumbing; the live token exchange needs a real account and the app registration's redirect URI to match `APP_BASE_URL`.

## Inspection flow (Phase 2)

`/inspect?door=D114` is the QR target. Requirements the implementation enforces:

- The door is preselected from the QR code and highlighted on the plan; another door can be chosen from the dropdown.
- Exactly two mutually exclusive choices (**Secured** / **Not Secured**) with **no default**.
- The user is told which door they are reporting on, immediately above the submit button.
- `lib/inspections.ts` is the single write path: it validates the door is active, validates the status, assigns the timestamp with the database clock, absorbs duplicate `submissionId`s, and rate-limits to 20 submissions per user per minute through the `submission_attempts` ledger.
- The confirmation page re-reads the inspection from the database and only shows rows belonging to the signed-in reporter.

Verify without a browser:

```bash
pnpm tsx tools/check-inspection-flow.ts     # 6 rules incl. duplicate + rate limit
node tools/check-inspect-pages.mjs          # QR preselection, denial, confirmation
```

## Reports dashboard (Phase 3)

`/reports` is gated on `reports:read`; the CSV export is gated separately on `reports:export`.

- **Date ranges**: 7/30/90-day presets plus custom start/end. Both ends are inclusive in the school timezone. `lib/reports.ts` resolves local midnight to a UTC instant with a DST-aware offset lookup, so a "day" is 23h, 24h, or 25h as appropriate and never loses an inspection at a boundary.
- **Latest vs range**: per-door counts come from a subquery filtered by the dates; latest status comes from a separate lateral join that ignores the dates. Changing the range cannot change the latest-status numbers, and rows whose newest inspection falls outside the range are labelled "outside range".
- **KPIs**: inspections in range, unsecured count with percentage, doors unsecured *now* (newest inspection overall), never-inspected and stale counts. Raw counts and percentages are always shown together.
- **Map**: numbers are unsecured reports inside the range; markers link to the door detail. Selected/alert markers differ by shape and text, not colour alone.
- **Door detail**: range counts, latest status, and the full append-only history with pagination.
- **CSV export**: per-door rows, `no-store`, filename includes the range, and every cell is quoted with spreadsheet formula injection neutralised.

```bash
pnpm tsx tools/check-reports-range.ts       # DST, boundaries, latest-vs-range
node tools/check-reports-pages.mjs          # permissions, CSV gating + escaping
```

## User administration (Phase 4)

`/admin/users` and `/admin/audit` require `users:manage`; the JSON API is `GET`/`POST /api/admin/users` and `PATCH /api/admin/users/{id}`.

- **Add users** by organization identity (email). No password is stored anywhere.
- **Permissions** are five independent checkboxes. Saving replaces the set, and the audit row records exactly what was granted and revoked.
- **Disable** kills the account's sessions immediately and is refused for your own account.
- **Remove** is soft (`deleted_at`), so every inspection the account recorded stays attributed.
- **Last-admin guard** locks the active-admin rows inside the transaction; the last administrator cannot be demoted, disabled, or removed. Two administrators cannot race each other into zero.
- **Audit** rows are written in the same transaction as the change, with actor, action, target, and before/after.

```bash
pnpm tsx tools/check-admin-users.ts         # 13 rules incl. session kill + last-admin
node tools/check-admin-pages.mjs            # 19 HTTP checks incl. API + guards
```

## Door administration and QR codes (Phase 5)

`/admin/doors` and `/admin/doors/print` require `doors:manage`.

- **Codes are stable identifiers** (`D114`), validated for format and uniqueness (case-insensitive). Changing a code invalidates previously printed labels, which the edit screen says outright.
- **Placement editor**: click the plan to set `marker_x`/`marker_y`, with zoom and a clear button. Coordinates are stored normalized, the same space the map components read.
- **Disable, never delete.** Inspections reference doors, so a disabled door keeps its history and its QR scans are refused with an explanation.
- **QR codes** come from `GET /api/doors/{id}/qr` as SVG (`qrcode`), encoding `APP_BASE_URL/inspect?door=CODE` — an identifier, never a credential. Gated on `doors:manage`.
- **Print sheet** at `/admin/doors/print`: every active door as a cut-out label with code, room, and "scan to report", with print media styles.

```bash
pnpm tsx tools/check-doors.ts               # 9 rules incl. duplicates, marker range, history
node tools/check-doors-pages.mjs            # 10 HTTP checks incl. QR gating + disabled door
```

## Design (visual pass)

The interface is built around one loop: **scan → choose → submit**, with the rest of the product organised for the people who watch the hallway rather than walk it.

- **Shared shell** (`components/app-shell.tsx`): brand mark, section nav that reflects the current page, account chip, sign-out, and a mobile tab bar. Each section has its own layout, so the chrome appears once and pages keep their own `<main>`. The tab bar carries a raised **Scan** action (`components/quick-scan.tsx`) that reads a door QR with the camera and opens the inspection form with that door selected.
- **Brand tokens** (`app/globals.css`): a cool blue primary with a near-neutral palette, 0.75rem radii, layered shadows, and a `hero-glow` backdrop. Dark-mode tokens are present but no toggle is exposed.
- **Home** is a product page, not a status screen: headline, primary actions, and a live preview of the hallway showing each door's newest reported status. A slim strip reports system health and record count.
- **Inspection** is a three-step form (door → status → submit) with a summary line above the button, a highlighted plan below for context, and an offline banner. The submit button follows the status choice, so a phone user never has to scroll past the map to record a door.
- **Reports** leads with four KPIs, then the numbered plan with a legend, then a table whose only columns are the ones a decision needs: door, unsecured count, rate, status, last report.
- **Administration** uses the same table grammar. Removed accounts are hidden behind a "Show N removed" link so the working list stays clean while nothing is deleted.
- **Login** pairs a brand panel with the form and lists the local test accounts with their capabilities.

Screenshots for review: `node tools/shots.mjs` writes to `.shots/` (git-ignored).

## Hardening and tests (Phase 6)

**Browser tests.** `tests/e2e/inspection.spec.ts` drives the workflow the shell checks could not: sign in, scan a door, choose a status, submit, and land on the confirmation page. It also asserts the permission boundaries in a real browser.

```bash
pnpm build
pnpm test:e2e
```

**Security headers** (`next.config.ts`): CSP (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, a restrictive `Permissions-Policy`, HSTS in production, `Cache-Control: no-store` plus `noindex` on `/api/*`, and `X-Robots-Tag: noindex` on admin, inspect, and report screens.

**Sign-in throttling**: 10 failed attempts per email per 5 minutes, stored in `login_attempts`. Successful sign-ins do not count, so normal use never locks anyone out.

**Accessibility basics**: skip link to `#main`, visible focus rings on everything, reduced-motion support, native fieldsets for the status choice, `role="alert"` on errors, and text/shape cues alongside colour.

**Operations**: `docs/operations.md` covers roles and `REVOKE` statements, retention and the reviewed purge procedure, backup/restore with a drill checklist, incident response, health checks, and known limitations.

