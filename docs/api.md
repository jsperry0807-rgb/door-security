---
title: HTTP API reference
group: Reference
weight: 2
---

# HTTP API reference

All JSON endpoints live under `/api`. They share three conventions:

- **Authentication** uses the session cookie set by `/login` or the Entra
  callback. There is no bearer token or API key.
- **Authorization** is enforced per handler with `requirePermission()`. Missing
  session → `401`; missing capability → `403`.
- **Errors** are JSON: `{ "error": "Human-readable message" }`. A schema
  violation adds `issues` (Zod issues); a domain failure adds `code`.
- **Caching** is disabled for `/api/*` by `next.config.ts`
  (`Cache-Control: no-store`).

The `guarded()` wrapper converts `HttpError` into the correct JSON status
instead of a 500.

## Quick reference

| Method | Path | Permission |
| --- | --- | --- |
| `GET` | `/api/doors` | Any authenticated user |
| `GET` | `/api/doors/{id}/qr` | `doors:manage` |
| `GET` | `/api/reports/summary` | `reports:read` |
| `GET` | `/api/reports/doors/{id}` | `reports:read` |
| `GET` | `/api/reports/export` | `reports:export` |
| `GET` | `/api/admin/users` | `users:manage` |
| `POST` | `/api/admin/users` | `users:manage` |
| `PATCH` | `/api/admin/users/{id}` | `users:manage` |
| `GET` | `/api/auth/entra/start` | Public |
| `GET` | `/api/auth/entra/callback` | Public |
| `GET` | `/health` | Public (not under `/api`) |

## Doors

### `GET /api/doors`

Returns active doors for the inspection form. Only `code`, `label`, and `room`
are exposed; no report data.

```bash
curl -b cookies.txt http://localhost:3000/api/doors
```

```json
{
  "doors": [
    { "code": "D114", "label": "Room 114", "room": "114" }
  ]
}
```

### `GET /api/doors/{id}/qr`

Returns an SVG QR code encoding `<APP_BASE_URL>/inspect?door=CODE`. The payload is
an identifier, never a credential. `{id}` is the door UUID.

```bash
curl -b cookies.txt \
  http://localhost:3000/api/doors/8f1c.../qr \
  -o door-8f1c.svg
```

| Status | Meaning |
| --- | --- |
| `200` | `image/svg+xml` |
| `404` | Unknown door id |
| `401` / `403` | Not signed in / missing `doors:manage` |

## Reports

### `GET /api/reports/summary`

Dashboard KPIs plus per-door aggregates for a date range.

| Query | Required | Meaning |
| --- | --- | --- |
| `from` | No | Inclusive local start date, `YYYY-MM-DD` |
| `to` | No | Inclusive local end date, `YYYY-MM-DD` |

Missing or invalid values fall back to the last seven days; reversed values are
swapped. The echoed `range` is always canonical.

```bash
curl -b cookies.txt \
  'http://localhost:3000/api/reports/summary?from=2026-11-01&to=2026-11-30'
```

```json
{
  "range": {
    "from": "2026-11-01",
    "to": "2026-11-30",
    "startUtc": "2026-11-01T06:00:00.000Z",
    "endUtc": "2026-12-01T07:00:00.000Z",
    "days": 30
  },
  "kpis": {
    "inspections": 412,
    "unsecured": 37,
    "unsecuredPct": 9,
    "doorsUnsecuredNow": 3,
    "neverInspected": 1,
    "stale": 2
  },
  "doors": [
    {
      "id": "8f1c...",
      "code": "D114",
      "label": "Room 114",
      "room": "114",
      "total": 22,
      "unsecured": 2,
      "latestStatus": "secured",
      "latestAt": "2026-11-30T21:14:08.000Z",
      "stale": false
    }
  ]
}
```

### `GET /api/reports/doors/{id}`

Range summary and paginated history for one door.

| Query | Required | Meaning |
| --- | --- | --- |
| `from` / `to` | No | Same semantics as the summary endpoint |
| `page` | No | 1-based history page; unparseable values become `1` |

Returns `404` for an unknown door.

```json
{
  "range": {
    "from": "2026-11-24",
    "to": "2026-11-30",
    "startUtc": "2026-11-24T07:00:00.000Z",
    "endUtc": "2026-12-01T07:00:00.000Z"
  },
  "door": { "id": "8f1c...", "code": "D114", "label": "Room 114", "room": "114" },
  "history": [
    {
      "id": "1d0c...",
      "status": "secured",
      "inspectedAt": "2026-11-30T21:14:08.000Z",
      "note": null,
      "reporter": "Reporter"
    }
  ],
  "totalInspectionsAllTime": 168,
  "page": 1,
  "pageCount": 9
}
```

### `GET /api/reports/export`

CSV download of the summary rows. Requires `reports:export`, which is separate
from `reports:read`.

| Query | Meaning |
| --- | --- |
| `from` / `to` | Same semantics as the summary endpoint |

```bash
curl -b cookies.txt -OJ \
  'http://localhost:3000/api/reports/export?from=2026-11-01&to=2026-11-30'
```

Response headers:

```text
content-type: text/csv; charset=utf-8
content-disposition: attachment; filename="door-security-2026-11-01_to_2026-11-30.csv"
cache-control: no-store
```

Columns: `door_code`, `label`, `room`, `inspections_in_range`,
`unsecured_in_range`, `unsecured_pct`, `latest_status`,
`latest_inspected_at_utc`, `latest_outside_range`.

Every cell is quoted, embedded quotes are doubled, and values beginning with
`=`, `+`, `-`, `@`, tab, or carriage return are prefixed with `'` to neutralise
spreadsheet formula injection.

## User administration

### `GET /api/admin/users`

| Query | Meaning |
| --- | --- |
| `q` | Optional case-insensitive filter over email and display name |

```json
{
  "users": [
    {
      "id": "f0a2...",
      "email": "admin@example.edu",
      "displayName": "Admin",
      "isActive": true,
      "deletedAt": null,
      "permissions": ["users:manage"],
      "createdAt": "2026-01-01T00:00:00.000Z",
      "lastSignInAt": "2026-11-30T18:00:00.000Z"
    }
  ]
}
```

### `POST /api/admin/users`

Creates an account with an initial permission set. The actor id comes from the
session, never the body.

```bash
curl -b cookies.txt -X POST http://localhost:3000/api/admin/users \
  -H 'content-type: application/json' \
  -d '{
    "email": "principal@school.edu",
    "displayName": "Pat Principal",
    "permissions": ["reports:read"]
  }'
```

| Status | Body |
| --- | --- |
| `201` | `{ "id": "..." }` |
| `400` | `{ "error": "...", "issues": [...] }` or `{ "error": "...", "code": "duplicate-email" }` |
| `401` / `403` | Authorization failure |

`permissions` must contain at least one key.

### `PATCH /api/admin/users/{id}`

Changes permissions, activation, or removes an account. At least one operation
is required.

```jsonc
// replace the permission set
{ "permissions": ["reports:read", "reports:export"] }

// disable sign-in and destroy sessions
{ "isActive": false }

// soft delete (takes precedence over other fields)
{ "remove": true }
```

| Status | Body |
| --- | --- |
| `200` | `{ "ok": true }` or `{ "removed": true }` |
| `400` | Domain failure (`code`) or schema issues |
| `401` / `403` | Authorization failure |

The last-admin and self-lockout guards run inside a transaction; a request that
would leave zero active administrators is rejected.

## Authentication

### `GET /api/auth/entra/start`

Public. Generates state, PKCE verifier, and nonce, stores them in short-lived
`HttpOnly` cookies, and redirects to Microsoft.

| Query | Meaning |
| --- | --- |
| `next` | Optional post-sign-in path; sanitised by `safeInternalPath()` |

Missing configuration redirects to `/login?error=entra-unavailable`.

### `GET /api/auth/entra/callback`

Public. Receives `code` and `state` from Microsoft (or `error` when the user
cancels). On success it creates a normal database session and redirects to the
safe `next` path. Failure redirects to `/login?error=...`:

| Error value | Meaning |
| --- | --- |
| `entra-unavailable` | One or more `ENTRA_*` variables are missing |
| `entra-cancelled` | The user cancelled at Microsoft |
| `entra-state` | State cookie missing or mismatched |
| `entra-token` | Token exchange or ID-token verification failed |
| `entra-unknown` | No local account matches the email |
| `entra-inactive` | The local account is disabled or removed |
| `entra-mismatch` | The Entra object id does not match the linked account |

Flow cookies are cleared on every outcome.

## Health

### `GET /health`

Public, outside `/api` so it works when nobody can sign in. It performs two
independent checks: database reachability and presence of the schema.

```json
{
  "status": "ok",
  "database": "ok",
  "schema": "ok",
  "publicOrigin": "http://localhost:3000",
  "entra": "configured",
  "build": "abc123",
  "latencyMs": 4
}
```

| Status | Meaning |
| --- | --- |
| `200` | Database reachable and core tables present |
| `503` | `database: "unreachable"` or `schema: "missing"` |

The response never includes the connection string, host, user, or password. A
missing schema includes a `hint` to run migrations. `entra` can be
`configured`, `unconfigured`, `secret-looks-like-id`, or
`secret-has-whitespace` — the last two catch common portal mistakes.

## Server actions

Form submissions use Next.js server actions rather than JSON endpoints:

| Action | Form fields | Redirect |
| --- | --- | --- |
| `submitInspection` (`app/inspect/actions.ts`) | `doorCode`, `status`, `submissionId` | `/inspect/submitted?id=...` |
| `demoSubmitInspection` (`app/demo/actions.ts`) | `doorCode`, `status`, `submissionId` | demo confirmation |
| `devSignIn` (`app/login/actions.ts`) | `email`, `password`, `next` | safe `next` or `/` |
| `signOut` | — | `/` |
| `createUserAction`, `updateUserAction`, ... | Admin form fields | `/admin/users/...` |
| `createDoorAction`, `updateDoorAction`, ... | Door form fields | `/admin/doors/...` |

Server actions re-read the session and validate every field with Zod; they do
not accept identity from the form.

## Related reading

- [Security](./security.md) for the session and permission rules behind these
  endpoints.
- [Data model](./data-model.md) for the underlying tables.
- The generated module reference in the sidebar for exact function signatures.
