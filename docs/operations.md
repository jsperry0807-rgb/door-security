---
title: Operations runbook
group: Operations
weight: 1
---

# Operations Runbook

Operational notes for the Door Security Inspection System. Written to be usable
by whoever holds the deployment, not just the original author.

---

## 1. Environments and secrets

| Variable | Purpose | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Postgres connection | Use a dedicated database and role |
| `MIGRATION_DATABASE_URL` | Owner connection for migrations | Optional; defaults to `DATABASE_URL` |
| `DEMO_DATABASE_URL` | Separate database for `/demo` | Optional; unset disables the public showcase |
| `APP_BASE_URL` | Origin embedded in QR codes and the Entra redirect URI | Optional on Railway (`RAILWAY_PUBLIC_DOMAIN` is used automatically); set it when a custom domain serves the app |
| `SCHOOL_TIMEZONE` | Report date interpretation | IANA name, e.g. `America/Denver` |
| `STALE_AFTER_HOURS` | Staleness threshold | Default 24 |
| `DEV_AUTH` | Enables local password sign-in | **Must be unset or `0` in production** |
| `DEV_AUTH_PASSWORD` | Password for seeded local accounts | Development only |
| `ENTRA_CLIENT_ID` / `ENTRA_CLIENT_SECRET` / `ENTRA_TENANT_ID` | Microsoft Entra sign-in | Required in production |

There is no `AUTH_SECRET`: sessions are opaque database tokens, not signed JWTs.

Rules:

- Secrets live in the platform's secret store, never in the repository.
- `.env.local` is git-ignored. `.env.example` contains placeholders only.
- Railway deployment, pre-deploy migrations, and the first-admin bootstrap:
  [`docs/deployment-railway.md`](deployment-railway.md).
- Rotating `APP_BASE_URL` invalidates every printed QR code — treat it as a
  printed-asset change, not a config tweak.

---

## 2. Database roles

Two roles are expected in production:

| Role | Used by | Privileges |
| --- | --- | --- |
| `door_security_owner` | Migrations only | Schema owner |
| `door_security_app` | The application | `SELECT/INSERT/UPDATE/DELETE` on operational tables |

The application must **not** run as the schema owner. Apply least privilege:

```sql
-- as the owner
create role door_security_app login password '…';
grant connect on database door_security to door_security_app;
grant usage on schema public to door_security_app;
grant select, insert, update, delete on all tables in schema public to door_security_app;
grant usage, select on all sequences in schema public to door_security_app;
alter default privileges in schema public
  grant select, insert, update, delete on tables to door_security_app;

-- history stays append-only even for the application role
revoke update, delete on inspections, audit_events from door_security_app;
```

The triggers from migration `0001` already block `UPDATE`/`DELETE` on
`inspections` and `audit_events`; the `REVOKE` is defence in depth so a dropped
trigger does not silently open history.

`submission_attempts` and `login_attempts` are prunable ledgers, not history.
They may be deleted from.

---

## 3. Retention

| Data | Retention | Mechanism |
| --- | --- | --- |
| Inspections | 3 years | Deliberate, reviewed purge |
| Audit events | 7 years | Deliberate, reviewed purge |
| Sessions | 12 hours (token lifetime) | Expired rows pruned nightly |
| `submission_attempts` | 7 days | Pruned nightly |
| `login_attempts` | 30 days | Pruned nightly |
| Removed users | Indefinite | Row retained for attribution |

Purging inspections **requires disabling the append-only trigger inside a
transaction that a second person reviews** — that is the point of the guard:

```sql
begin;
alter table inspections disable trigger inspections_append_only;
delete from inspections where inspected_at < now() - interval '3 years';
alter table inspections enable trigger inspections_append_only;
commit;
```

Nightly maintenance (safe, non-historical):

```sql
delete from sessions where expires < now() - interval '1 day';
delete from submission_attempts where attempted_at < now() - interval '7 days';
delete from login_attempts where attempted_at < now() - interval '30 days';
```

---

## 4. Backup and restore

**Backup** (nightly, retained 30 days, stored off the database host):

```bash
pg_dump --format=custom --no-owner --file=door_security_$(date +%F).dump "$DATABASE_URL"
```

**Restore into a scratch database** — never test a restore into production:

```bash
createdb door_security_drill
pg_restore --no-owner --dbname=door_security_drill door_security_2026-11-16.dump
psql -d door_security_drill -c "select count(*) from inspections;"
```

**Restore drill checklist** (quarterly):

1. Restore the most recent dump into a scratch database.
2. Run `pnpm db:verify` against it (`DATABASE_URL=…door_security_drill`).
3. Confirm row counts match the production snapshot within one day.
4. Confirm the append-only trigger is present in the restored copy.
5. Record the drill date, duration, and any surprises.

A backup that has never been restored is a hypothesis, not a backup.

---

## 5. Incident response

**Compromised account**

1. Disable the user in `/admin/users` (this deletes their sessions immediately).
2. Review `/admin/audit` for `user.*` events and the account's inspections.
3. Reactivate only after the credential/device issue is resolved.

**Suspected data-integrity problem**

1. `pnpm db:verify` — checks tables, indexes, and that history is immutable.
2. Inspections cannot be edited or deleted, so discrepancies are usually a
   duplicate submission (same `submission_id`) or a timezone misreading.
   Remember report ranges are in `SCHOOL_TIMEZONE`, timestamps are UTC.

**Leaked QR label**

1. A QR code is an identifier, not a credential — a leaked label only reveals a
   door code.
2. If a door is retired, disable it; scans then explain themselves as "no longer
   in service".
3. Changing a door's code invalidates printed labels; disable/reactivate instead
   unless reprinting.

---

## 6. Health checks

```bash
pnpm db:verify                              # schema invariants + append-only proof
node tools/check-permission-matrix.mjs      # 401/403/200 across identities
pnpm test:e2e                               # browser workflow (needs `pnpm build`)
```

`db:verify` exits non-zero on failure, so it is suitable for a cron or a
deploy gate.

---

## 7. Known limitations

- **Entra ID is wired but depends on the app registration matching.** The redirect
  URI must be exactly `<APP_BASE_URL>/api/auth/entra/callback`. A mismatch surfaces
  as `AADSTS50011` at Microsoft, before the app sees anything.
- **CSP allows `'unsafe-inline'` scripts** because Next injects inline bootstrap
  code. The upgrade path is a nonce threaded through `proxy.ts`.
- **No notification on "Not Secured".** The requirements list this as an open
  decision; nothing is sent anywhere today.
- **The floor plan is a raster** (1012 × 812), so door labels are only legible
  when zoomed. The map is a locator, not documentation.
- **Single floor, single building.** The schema supports more; the UI does not
  yet offer a floor switch.
