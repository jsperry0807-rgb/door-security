---
title: Data model
group: Reference
weight: 1
---

# Data model

PostgreSQL is the system of record. `db/schema.ts` is the Drizzle source of
truth; `db/migrations/` contains the generated SQL that is actually applied.

## Entity relationships

```text
floors 1 ─── * doors 1 ─── * inspections * ─── 1 users
                                              │
users 1 ─── * sessions                        │
users 1 ─── * user_permissions * ─── 1 permissions
users 1 ─── * accounts
users 1 ─── * submission_attempts
users 1 ─── * audit_events (actor, nullable)

login_attempts is standalone (keyed by email, not user id).
```

## Tables

### `users`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | Primary key, random |
| `external_identity_id` | text | Entra `oid`; null for local dev identities |
| `email` | text | Not null; unique case-insensitively |
| `display_name` | text | Not null |
| `is_active` | boolean | Default true |
| `last_sign_in_at` | timestamptz | Nullable |
| `created_at` | timestamptz | Default now |
| `deleted_at` | timestamptz | Soft delete; row stays for history |

Indexes: `users_email_lower_unique` on `lower(email)`,
`users_external_identity_unique` on `external_identity_id`.

A user with `deleted_at` set or `is_active = false` cannot hold a session.
Removal is soft so every inspection stays attributed.

### `permissions`

| Column | Type | Notes |
| --- | --- | --- |
| `key` | text | Primary key, e.g. `reports:read` |
| `description` | text | Human-readable explanation |

The catalogue is seeded from `PERMISSION_KEYS` in `db/schema.ts`.

### `user_permissions`

| Column | Type | Notes |
| --- | --- | --- |
| `user_id` | uuid | FK users, cascade delete |
| `permission_key` | text | FK permissions, restrict delete |
| `granted_at` | timestamptz | Default now |
| `granted_by` | uuid | FK users, nullable |

Composite primary key `(user_id, permission_key)`. Saving the admin form replaces
the whole set; grants and revocations are recorded in the audit row.

### `floors`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | Primary key |
| `name` | text | e.g. `Main hallway` |
| `building` | text | e.g. `ECTS` |
| `floorplan_asset_path` | text | Path served from `public/` |
| `plan_width` / `plan_height` | integer | Intrinsic pixel size of the raster |
| `version` | integer | Default 1 |
| `created_at` | timestamptz | Default now |

Markers are stored normalized (0..1) so the plan can be displayed at any size.

### `doors`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | Primary key |
| `code` | text | Stable identifier used in QR URLs |
| `label` | text | Display name |
| `room` | text | Nullable |
| `floor_id` | uuid | FK floors |
| `marker_x` / `marker_y` | double precision | Normalized 0..1; null = unplaced |
| `svg_marker_id` | text | Reserved for a future vector plan |
| `is_active` | boolean | Default true |
| `created_at` | timestamptz | Default now |

Indexes:

- `doors_code_lower_unique` on `lower(code)` — `D114` and `d114` are the same
  door.
- `doors_floor_active_idx` on `(floor_id, is_active)`.

Check constraint `doors_marker_in_unit_range` requires both markers to be null or
inside `[0, 1]`.

Doors are disabled, never deleted: inspections reference them, and printed QR
labels must remain explainable.

### `inspections`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | uuid | Primary key |
| `door_id` | uuid | FK doors |
| `user_id` | uuid | FK users |
| `status` | enum | `secured` or `not_secured` |
| `inspected_at` | timestamptz | Database-assigned, UTC |
| `submission_id` | uuid | Client idempotency key |
| `note` | text | Nullable |

Indexes:

- `inspections_submission_unique` on `submission_id` — a double submit cannot
  create two rows.
- `inspections_door_time_idx` on `(door_id, inspected_at desc)` — door history.
- `inspections_time_idx` on `(inspected_at desc)` — dashboard ranges.

The table is append-only; see the trigger below.

### `sessions`

| Column | Type | Notes |
| --- | --- | --- |
| `session_token` | text | Primary key; 32 random bytes as hex |
| `user_id` | uuid | FK users, cascade delete |
| `expires` | timestamptz | Checked against `now()` in SQL |
| `created_at` | timestamptz | Default now |

Indexes on `user_id` and `expires`.

### `accounts`

Reserved for provider account linkage (one row per provider account):

| Column | Type |
| --- | --- |
| `user_id`, `type`, `provider`, `provider_account_id` | identifying |
| `refresh_token`, `access_token`, `id_token`, `scope`, `token_type`, `session_state` | provider data |
| `expires_at` | integer |

Primary key `(provider, provider_account_id)`; index on `user_id`.

### `submission_attempts`

Rate-limit ledger for inspection submissions.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | bigserial | Primary key |
| `user_id` | uuid | FK users, cascade delete |
| `attempted_at` | timestamptz | Default now |

Index on `(user_id, attempted_at desc)`. Kept separate from `inspections` so
rejected attempts never pollute append-only history and the counter can be
pruned.

### `login_attempts`

Sign-in attempt ledger for the local development provider.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | bigserial | Primary key |
| `email` | text | Normalized email |
| `attempted_at` | timestamptz | Default now |
| `succeeded` | boolean | Default false |

Index on `(email, attempted_at desc)`. Only failures count toward the throttle;
successful sign-ins are recorded but not counted.

### `audit_events`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | bigserial | Primary key |
| `actor_user_id` | uuid | FK users, nullable for system actions |
| `action` | text | Typed by `AuditAction` in `lib/audit.ts` |
| `entity_type` | text | `user`, `door`, or `report` |
| `entity_id` | text | Nullable |
| `before` / `after` | jsonb | Nullable snapshots |
| `occurred_at` | timestamptz | Default now |

Indexes on `occurred_at desc` and `(entity_type, entity_id)`. Append-only.

## Append-only guards

`db/migrations/0001_append_only_guards.sql` defines
`door_security_reject_mutation()` and attaches it as a `BEFORE UPDATE OR DELETE`
trigger to `inspections` and `audit_events`. Any attempt to modify or delete a
row raises an exception. Retention or purge work must disable the trigger in a
reviewed migration; there is no application-level bypass.

## Migrations

```bash
pnpm db:generate    # diff db/schema.ts into a new SQL migration
pnpm db:migrate     # apply pending migrations (development)
pnpm db:migrate:prod  # apply with runtime dependencies only (container)
pnpm db:verify      # assert tables, indexes, and triggers exist
```

Always review generated SQL before applying it. Migrations are committed, and
the production container runs them as a pre-deploy step so a broken migration
blocks the release.

## Seeding and importing

`db/seed.ts` is idempotent and controlled by two flags:

| Flag | Effect |
| --- | --- |
| `SEED_SAMPLE_DATA=0` | Skip the sample doors and inspections |
| `SEED_DEMO_ACCOUNTS=0` | Skip the `@example.edu` development accounts |

Production bootstrap uses both flags to create only the floor and permission
catalogue, then imports real doors and creates the first administrator.

`db/import-doors.ts` reads a CSV (`code,label,room,floor,...`) and upserts doors.
See `db/doors.example.csv` for the shape.

## Query patterns

| Need | Pattern |
| --- | --- |
| Active doors for the form | Filter `is_active`, order by `code` |
| Current status per door | Lateral join on newest `inspected_at` per door |
| Range counts | Aggregate filtered by `inspected_at >= start AND < end` |
| Door history | Page by `(inspected_at desc, id)` |
| Rate limit | `count(*)` from `submission_attempts` inside the window |

The report queries live in `lib/reports.ts`; the inspection write path lives in
`lib/inspections.ts`.

## Related reading

- [Architecture](./architecture.md) for how modules use these tables.
- [Security](./security.md) for the authorization and append-only rationale.
- [Operations](./operations.md) for backup, retention, and purge procedures.
