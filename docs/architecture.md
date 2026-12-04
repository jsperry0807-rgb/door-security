---
title: Architecture
group: Guides
weight: 2
---

# Architecture

The application is a single Next.js 16 App Router deployment backed by
PostgreSQL. There is no separate backend service: React Server Components,
server actions, and route handlers all call the same `lib/*.ts` functions, which
own the business rules and talk to the database through Drizzle ORM.

## Design principles

1. **One authoritative server boundary.** `lib/authz.ts` decides access; the UI
   only hides links. `proxy.ts` is an early redirect for user experience, never
   an authorization check.
2. **Business rules live outside routes.** `lib/inspections.ts`, `lib/doors.ts`,
   and `lib/admin-users.ts` are callable from server actions, route handlers, and
   the command-line checks. A rule cannot drift between entry points.
3. **The database enforces what it can.** Unique indexes, check constraints, and
   append-only triggers back up the TypeScript rules.
4. **Time is server-side.** Inspection timestamps use the PostgreSQL clock;
   session expiry and rate limits compare against `now()` in SQL.
5. **Deactivate, never delete.** Users and doors keep their rows so history stays
   attributable and printed QR labels remain explainable.

## Technology choices

| Layer | Choice | Why |
| --- | --- | --- |
| Framework | Next.js 16 App Router | Server Components keep data reads on the server; server actions avoid hand-written JSON for forms |
| UI | React 19, Tailwind CSS v4, shadcn/ui | Accessible primitives with local ownership of the generated code |
| Data | PostgreSQL 17, Drizzle ORM | SQL-first migrations and typed queries; triggers for append-only history |
| Auth | Hand-written OIDC + database sessions | One session model; deactivation is re-checked on every request |
| Validation | Zod 4 | Server-side schemas shared by actions and route handlers |
| Tests | Playwright + `tools/check-*.ts` | Browser flows plus direct invariant checks that do not need a browser |

## Request lifecycle

```text
                    ┌─────────────────────────────┐
Browser request ──► │ proxy.ts                    │
                    │ cookie present for gated    │
                    │ paths?                      │
                    └──────────┬──────────────────┘
                               │ no cookie
                     ┌─────────┴──────────┐
                     │ /api/* → 401 JSON  │
                     │ page   → /login    │
                     └────────────────────┘
                               │ cookie present
                               ▼
                    ┌─────────────────────────────┐
                    │ Page / route / server action│
                    │ requirePermission(...)      │
                    │ 401 unauth / 403 missing    │
                    └──────────┬──────────────────┘
                               ▼
                    ┌─────────────────────────────┐
                    │ lib/*.ts                    │
                    │ validation, invariants,     │
                    │ audit, transactions         │
                    └──────────┬──────────────────┘
                               ▼
                    ┌─────────────────────────────┐
                    │ Drizzle ORM → PostgreSQL    │
                    └─────────────────────────────┘
```

`getSessionUser()` does not trust the cookie's contents. The cookie is an opaque
random token; each call joins `sessions` to `users`, checks expiry against the
database clock, rejects inactive or soft-deleted users, and reloads permission
grants. That is why disabling an account takes effect on its next request.

## Rendering and caching

`next.config.ts` enables two related features:

- **`cacheComponents`** allows the `"use cache"` directive at component or
  function level. Pages can combine a static shell with streamed, dynamic data.
- **`partialPrefetching`** lets `<Link>` fetch a route's shell rather than the
  whole page.

Server Components read the database directly. Slow or failure-prone sections
(such as the home preview and status strip) are wrapped in `<Suspense>` with a
skeleton so the rest of the page renders immediately.

Mutating routes are never cached. `next.config.ts` applies
`Cache-Control: no-store` to every `/api/*` response, and data-bearing pages
call `getSessionUser()`, which reads cookies and therefore renders dynamically.

## Module map

| Module | Responsibility |
| --- | --- |
| `lib/db.ts` | Lazy, process-wide PostgreSQL pools for the real and demo databases |
| `lib/session.ts` | Create/destroy sessions; resolve the current user and permissions |
| `lib/session-constants.ts` | Cookie name and TTL shared by proxy, actions, and tests |
| `lib/authz.ts` | `requireUser`, `requirePermission`, `guarded`, `HttpError` |
| `lib/entra.ts` | OIDC authorization-code flow with PKCE, nonce, and JWKS verification |
| `lib/dev-auth.ts` | Local-only password provider with database-backed throttling |
| `lib/safe-redirect.ts` | Rejects absolute/protocol-relative `next` values |
| `lib/base-url.ts` | Resolves the public origin from env or Railway |
| `lib/inspections.ts` | The single inspection write path, idempotency, rate limiting |
| `lib/doors.ts` | Door CRUD, activation, validation, audit |
| `lib/admin-users.ts` | User CRUD, permission replacement, last-admin guard, audit list |
| `lib/reports.ts` | Date-range resolution, KPIs, per-door summaries, history |
| `lib/format.ts` | School-timezone dates, floor labels, relative age |
| `lib/audit.ts` | Append an audit row inside the caller's transaction |
| `lib/utils.ts` | `cn` class-name helper re-export |

## Route map

### Pages

| Route | Access | Purpose |
| --- | --- | --- |
| `/` | Public | Product overview, live hallway preview |
| `/login` | Public | Microsoft Entra and local development sign-in |
| `/inspect` | `inspections:create` | QR target; choose door and status, submit |
| `/inspect/submitted` | Owner of the inspection | Confirmation read back from the database |
| `/reports` | `reports:read` | KPIs, plan, per-door table, date range |
| `/reports/doors/[id]` | `reports:read` | One door's counts and full history |
| `/admin/users` | `users:manage` | Add, edit permissions, disable, remove |
| `/admin/audit` | `users:manage` | Audit event log |
| `/admin/doors` | `doors:manage` | Door list, activation, placement entry point |
| `/admin/doors/[id]` | `doors:manage` | Edit a door and place it on the plan |
| `/admin/doors/print` | `doors:manage` | Printable QR label sheet |
| `/demo`, `/demo/inspect` | Public | Showcase against `DEMO_DATABASE_URL` only |
| `/access-denied` | Public | 403 explanation |

### Route handlers

| Endpoint | Access | Purpose |
| --- | --- | --- |
| `GET /api/doors` | Authenticated | Active door list for the inspection form |
| `GET /api/doors/[id]/qr` | `doors:manage` | SVG QR code for a door's `inspect` URL |
| `GET /api/reports/summary` | `reports:read` | JSON KPIs and per-door rows |
| `GET /api/reports/doors/[id]` | `reports:read` | JSON detail and history |
| `GET /api/reports/export` | `reports:export` | CSV export |
| `GET/POST /api/admin/users` | `users:manage` | List and create users |
| `PATCH /api/admin/users/[id]` | `users:manage` | Permissions, activation, removal |
| `GET /api/auth/entra/start` | Public | Begin OIDC with state/PKCE/nonce |
| `GET /api/auth/entra/callback` | Public | Finish OIDC and create a session |
| `GET /health` | Public | Database reachability and row counts |

## Example: inspection submission

1. The QR code opens `/inspect?door=D114`.
2. The page checks `inspections:create`, loads active doors, and renders the form
   with a client-generated `submissionId`.
3. The form posts to the `submitInspection` server action.
4. The action re-reads the session, validates the fields with
   `inspectionSubmissionSchema`, and calls `createInspection()`.
5. `createInspection()`:
   - looks up the door case-insensitively and rejects unknown/inactive doors,
   - counts recent attempts in `submission_attempts` and enforces 20 per minute,
   - inserts with `onConflictDoNothing` on `submission_id`,
   - on conflict, reads the stored row and returns it (a retry is a no-op).
6. The action redirects to `/inspect/submitted?id=...`.
7. The confirmation page re-reads the row and only shows it to the reporter who
   owns it.

## Example: report query

`lib/reports.ts` resolves `?from`/`?to` into a canonical range with inclusive
local dates and half-open UTC bounds (`>= start`, `< end`). Report rows combine:

- range-scoped counts from a filtered aggregate, and
- each door's all-time newest inspection from a separate lateral join.

Changing the date range therefore cannot change "latest status" numbers. The
same resolver feeds the dashboard, door detail, JSON API, and CSV export, so a
date filter can never mean two different things.

## Example: admin mutation with audit

`createDoor()`, `updateDoor()`, `setDoorActive()`, and the user-management
functions run inside `db.transaction()`. The mutation and its `audit_events` row
commit together; a change without a record would be worse than a failed change.
The last-admin guard locks the active administrator rows inside the transaction,
so two concurrent demotions cannot leave the system with zero admins.

## Configuration and bootstrapping

- Environment variables are read lazily rather than captured at module load, so
  tests and tooling can vary them.
- The database clients are cached on `globalThis` to survive hot reloads and keep
  one pool per process.
- `next build` never needs a live database because connections are lazy.
- The demo routes use a second pool pointed at `DEMO_DATABASE_URL`; when it is
  unset they render a "not configured" message instead of failing.

## Where to change what

| Change | Start here |
| --- | --- |
| New permission | `db/schema.ts` (`PERMISSION_KEYS`), a migration, seed, then enforce it |
| New protected page | Mirror an existing layout/page and call `requirePermission()` |
| New API endpoint | `app/api/**/route.ts`, wrap in `guarded()`, authorize first |
| New business rule | Add a function to the relevant `lib` module and call it from all entry points |
| New table or column | `db/schema.ts`, `pnpm db:generate`, review the SQL, then `pnpm db:migrate` |
| UI component | `components/` (not `components/ui`, which is generated) |

See [Data model](./data-model.md) for the schema and [Security](./security.md)
for the auth invariants.
