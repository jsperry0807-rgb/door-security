---
title: Getting started
group: Guides
weight: 1
---

# Getting started

This guide takes a fresh checkout to a working local instance. It assumes no
prior knowledge of the project.

## Prerequisites

| Tool | Version | Why |
| --- | --- | --- |
| Node.js | 20.9 or newer | Next.js 16 and the ESM tooling |
| pnpm | 11.x | The repository pins `packageManager: pnpm@11.24.0` |
| Docker | Any recent Desktop/Engine | Runs the development PostgreSQL container |
| Git | Any recent version | Clone and history |

No global database server is required: `docker-compose.yml` provides PostgreSQL
17 on host port **5434**. Ports 5432 and 5433 are deliberately avoided because
they are often reserved on Windows/Hyper-V machines.

## 1. Install dependencies

```bash
pnpm install
```

`pnpm install` also installs TypeDoc, which is only needed to build this
documentation site.

## 2. Create the environment file

```bash
cp .env.example .env.local
```

The development defaults work as-is for a local run. The variables that matter:

| Variable | Purpose | Development default |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string | `postgres://door_security:door_security_dev@127.0.0.1:5434/door_security` |
| `APP_BASE_URL` | Public origin used in QR URLs and the Entra redirect URI | `http://localhost:3000` |
| `SCHOOL_TIMEZONE` | IANA zone used to interpret report date ranges | `America/Denver` |
| `STALE_AFTER_HOURS` | Age after which the newest inspection is "stale" | `24` |
| `DEV_AUTH` | Enables the local password form (`1` = on) | `1` |
| `DEV_AUTH_PASSWORD` | Shared password for seeded local accounts | `local-dev-only` |
| `DEMO_DATABASE_URL` | Optional isolated database for `/demo` | empty |
| `ENTRA_CLIENT_ID` / `ENTRA_CLIENT_SECRET` / `ENTRA_TENANT_ID` | Microsoft Entra ID sign-in | empty |

There is intentionally no `AUTH_SECRET`: sessions are opaque random tokens
stored in PostgreSQL, not signed JWTs.

Never commit `.env.local`. `.gitignore` excludes `.env*` but keeps the template
`.env.example` under version control.

## 3. Start PostgreSQL and migrate

```bash
pnpm db:up        # docker compose up -d db
pnpm db:migrate   # apply every pending SQL migration
```

Check that the container is healthy:

```bash
docker compose ps
```

The database is reachable at `127.0.0.1:5434` with user/password/database
`door_security` (development only).

## 4. Seed development data

```bash
pnpm db:seed
```

The seed is idempotent. It creates:

- the `ECTS` hallway floor with its plan dimensions,
- the five permission keys,
- five local accounts (four active, one inactive),
- seventeen sample doors and roughly 200 inspections, unless disabled.

Useful variants:

```bash
SEED_SAMPLE_DATA=0 pnpm db:seed                     # no demo doors or inspections
SEED_DEMO_ACCOUNTS=0 pnpm db:seed                   # no @example.edu accounts
SEED_SAMPLE_DATA=0 SEED_DEMO_ACCOUNTS=0 pnpm db:seed  # floor + permission catalogue only
```

## 5. Run the app

```bash
pnpm dev
```

Open <http://localhost:3000>. The home page is public; the inspection, reports,
and admin sections require a session and the matching permission.

## 6. Sign in locally

With `DEV_AUTH=1`, `/login` offers the development password form below the
Microsoft button. The password is the value of `DEV_AUTH_PASSWORD`
(`local-dev-only` by default).

| Email | Active | Permissions |
| --- | --- | --- |
| `admin@example.edu` | yes | all five |
| `reporter@example.edu` | yes | `inspections:create` |
| `viewer@example.edu` | yes | `reports:read` |
| `exporter@example.edu` | yes | `reports:read`, `reports:export` |
| `inactive@example.edu` | no | all five (refused at sign-in) |

These identities exist only in seeded development databases. Production
accounts are added by an administrator and authenticate through Entra ID.

## 7. Verify the installation

```bash
pnpm typecheck     # TypeScript, no emit
pnpm lint          # ESLint
pnpm db:verify     # tables, indexes, append-only triggers
```

Targeted behavior checks (each prints its own pass/fail summary):

```bash
pnpm tsx tools/check-inspection-flow.ts
pnpm tsx tools/check-reports-range.ts
pnpm tsx tools/check-admin-users.ts
pnpm tsx tools/check-doors.ts
pnpm tsx tools/check-dev-auth.ts
pnpm tsx tools/check-safe-redirect.ts
pnpm tsx tools/check-demo-isolation.ts   # needs the dev server running
pnpm tsx tools/check-entra.ts
```

Browser tests need a production build and a running server:

```bash
pnpm build
pnpm test:e2e
```

## 8. Bootstrap the first real administrator

Entra sign-in refuses unknown emails, so create the account before that person
tries to sign in:

```bash
pnpm tsx tools/grant-admin.ts principal@school.edu "Pat Principal"
```

The user signs in with Microsoft; the Entra object id links on first sign-in.

## Common problems

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `ECONNREFUSED 127.0.0.1:5434` | The database container is not running | `pnpm db:up` |
| `relation "users" does not exist` | Migrations were not applied | `pnpm db:migrate` |
| Login form is missing | `DEV_AUTH` is not `1` | Set it in `.env.local` and restart `pnpm dev` |
| `AADSTS50011` from Microsoft | Redirect URI mismatch | Make the Azure redirect URI exactly `<APP_BASE_URL>/api/auth/entra/callback` |
| QR codes point at the wrong host | `APP_BASE_URL` is stale | Fix it **before** printing labels |
| Docker port already in use | Another service owns 5434 | Stop it, or change the compose port and `DATABASE_URL` together |

## Next steps

- Read [Architecture](./architecture.md) for the request lifecycle.
- Read [Security](./security.md) before changing auth or permissions.
- Read [Development](./development.md) for conventions and the docs build.
