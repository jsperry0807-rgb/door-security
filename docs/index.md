# Door Security Inspection System

An authenticated web application for recording whether a door is **Secured** or
**Not Secured** after scanning a door-specific QR code, and for reviewing the
current reported status, inspection history, and building-level trends.

> Inspections are **reported observations**, not verified physical security and
> not live monitoring. Every status shown in the UI carries the time it was
> observed.

This site combines hand-written guides with an **API reference generated
directly from the JSDoc comments in the source**. Use the sidebar to browse the
guides, or jump to a module to read its public types and functions.

## Start here

| If you want to... | Read |
| --- | --- |
| Run the app locally | [Getting started](./getting-started.md) |
| Understand how the pieces fit | [Architecture](./architecture.md) |
| Learn what each screen does | [Features](./features.md) |
| Review the security model | [Security](./security.md) |
| Inspect the database | [Data model](./data-model.md) |
| Call an HTTP endpoint | [API reference](./api.md) |
| Contribute code or docs | [Development](./development.md) |
| Deploy and operate it | [Operations](./operations.md) and [Railway deployment](./deployment-railway.md) |

## Core guarantees

These rules are enforced by the server and, where noted, by the database:

- **No default status.** A submission must choose exactly one of `secured` or
  `not_secured`; the form refuses to submit without a choice.
- **Server-assigned time.** `inspected_at` is written with the PostgreSQL clock,
  never a browser timestamp.
- **One write path.** Every inspection goes through `createInspection()` in
  `lib/inspections.ts`, which validates the door, validates the status, absorbs
  duplicate submission ids, and applies the per-user rate limit.
- **Append-only history.** SQL triggers reject `UPDATE` and `DELETE` on
  `inspections` and `audit_events`.
- **Server-side authorization.** `proxy.ts` only redirects early; every page,
  server action, and route handler re-checks permissions with
  `requirePermission()` in `lib/authz.ts`.
- **Disabled means disabled.** Users and doors are deactivated, not deleted, so
  history stays attributable and printed QR labels remain explainable.

## Quick start

```bash
pnpm install
cp .env.example .env.local
pnpm db:up          # PostgreSQL 17 on host port 5434
pnpm db:migrate
pnpm db:seed
pnpm dev            # http://localhost:3000
```

Then sign in with a seeded local account (development only):

| Email | Permissions |
| --- | --- |
| `admin@example.edu` | all five |
| `reporter@example.edu` | `inspections:create` |
| `viewer@example.edu` | `reports:read` |
| `exporter@example.edu` | `reports:read`, `reports:export` |

The shared development password is `DEV_AUTH_PASSWORD` from `.env.local`
(`local-dev-only` by default). Production uses Microsoft Entra ID instead.

## How a request flows

```text
Browser
  │
  ▼
proxy.ts ────────────── cookie missing? redirect /login or 401 JSON
  │
  ▼
Route / page / server action
  │
  ├─ getSessionUser()     re-read session + user state + permissions
  ├─ requirePermission()  401 unauthenticated / 403 missing capability
  │
  ▼
lib/*.ts ─────────────── business rules, validation, audit
  │
  ▼
Drizzle ORM ──────────── parameterized SQL
  │
  ▼
PostgreSQL ───────────── constraints, indexes, append-only triggers
```

## Repository map

```text
app/                  Next.js App Router routes, pages, layouts, actions
  api/                JSON and CSV endpoints (and the Entra callback)
  admin/              user, door, audit, and print screens
  reports/            dashboard and per-door history
  inspect/            QR target and confirmation screen
  demo/               read/write showcase against a separate demo database
components/           first-party React components
  ui/                 generated shadcn/ui primitives
db/                   schema, SQL migrations, seed/import/verify scripts
lib/                  auth, session, doors, inspections, reports, audit
tools/                one-off checks and operational scripts
docs/                 this documentation
proxy.ts              Next.js 16 request proxy (formerly middleware.ts)
```

## Documentation build

The site is generated from `typedoc.json`:

```bash
pnpm docs:build     # writes docs-site/
pnpm docs:watch     # rebuild on source changes
```

GitHub Actions builds and deploys it on every push to `main` that touches the
documented source or docs. See [Development](./development.md) for the
publication setup.
