---
title: Railway deployment
group: Operations
weight: 2
---

# Deploying to Railway (production)

This is the runbook for putting the Door Security Inspection System on Railway
with a real domain, Microsoft Entra ID sign-in, and a managed Postgres.

Files that make it work (all committed):

| File | Job |
| --- | --- |
| `Dockerfile` | Multi-stage pnpm build; runtime image carries production dependencies only |
| `railway.json` | Dockerfile builder, pre-deploy migrations, `/login` health check |
| `db/migrate.mjs` | Applies `db/migrations` using drizzle-orm (no dev deps in the image) |
| `docker-entrypoint.sh` | Refuses to start with missing `DATABASE_URL`, `APP_BASE_URL`, or `DEV_AUTH=1` |

Everything else — domain, secrets, database — lives in Railway. Nothing
sensitive is baked into the image.

---

## 0. The short version

```text
push to GitHub
  -> Railway builds the Dockerfile
  -> pre-deploy runs `node db/migrate.mjs`
  -> container starts, health check hits /login
  -> sign in with Microsoft
```

Schema changes are ordinary migrations: edit `db/schema.ts`, run
`pnpm db:generate`, commit the SQL, push. Deployment applies it before the new
container takes traffic.

---

## 1. Push the repository to GitHub

This folder is not a git repository yet.

```powershell
git init
git add -A
git commit -m "Door Security inspection system"
```

Create the GitHub repository and push (GitHub CLI):

```powershell
gh repo create door-security --private --source=. --push
```

Or create it in the browser and then:

```powershell
git remote add origin https://github.com/<you>/door-security.git
git branch -M main
git push -u origin main
```

`.env.local` is git-ignored, and so are `backups/` (snapshots of real door
data) and `*.log`. `.env.example` **is** committed — it is the documented
template.

## 2. Railway project and database

1. **New Project → Deploy from GitHub repo** → pick the repository.
   Railway reads `railway.json`, sees `"builder": "DOCKERFILE"`, and builds
   `Dockerfile`. No build/start command needs typing.
2. In the project, **+ New → Database → PostgreSQL**. Railway 17 is fine.
3. On the **web service → Variables**, add the variables from the table below.
   Reference the database instead of copying credentials:

   ```text
   DATABASE_URL = ${{Postgres.DATABASE_URL}}
   ```

   (Use the exact service name Railway gave the database; `Postgres` is the
   default.)

4. **Settings → Networking → Generate Domain** to get the public URL, e.g.
   `https://door-security-production-1234.up.railway.app`. Railway injects
   `RAILWAY_PUBLIC_DOMAIN` for services with a domain, so the app uses that
   origin automatically — no variable to copy.
5. Only if you front the app with a **custom domain**, set `APP_BASE_URL` to it
   (`https://`, no trailing slash). Do this **before** printing QR labels:
   labels encode the public origin, and `RAILWAY_PUBLIC_DOMAIN` is the
   `railway.app` hostname, not your vanity domain.

### Variables

| Variable | Required | Value |
| --- | --- | --- |
| `DATABASE_URL` | yes | `${{Postgres.DATABASE_URL}}` (private network) |
| `APP_BASE_URL` | no | Optional override for the public origin. Defaults to `https://$RAILWAY_PUBLIC_DOMAIN`, which is what a Railway-generated domain needs; set it when a custom domain serves the app |
| `SCHOOL_TIMEZONE` | yes | `America/Denver` (IANA name; report ranges are local dates) |
| `STALE_AFTER_HOURS` | no | `24` by default |
| `DEV_AUTH` | yes | `0` — the container refuses `1` |
| `ENTRA_CLIENT_ID` | yes | from the Entra app registration (§3) |
| `ENTRA_CLIENT_SECRET` | yes | client secret **value**, not the secret id |
| `ENTRA_TENANT_ID` | yes | Directory (tenant) ID |
| `MIGRATION_DATABASE_URL` | no | only for the two-role setup in §8 |
| `DEMO_DATABASE_URL` | no | leave unset; `/demo` then reports it is not configured |

Do **not** set `PORT`, `NODE_ENV`, or a local `postgres://...:5433/...` URL.
Railway injects `PORT`; the image sets `NODE_ENV=production`.

**Postgres only.** The schema, migrations, and append-only triggers are
PostgreSQL SQL, and the driver is `node-postgres`. A `mysql://` URL is rejected
at startup with an explanation; add the Postgres service instead.

`AUTH_SECRET` does not exist in this app: sessions are opaque random tokens in
Postgres, re-checked against the user row on every request.

## 3. Microsoft Entra ID app registration

The app talks to Entra directly (OIDC + PKCE) and then issues its **own**
database session — there is no Auth.js and no second session system.

In Entra admin center → **App registrations → New registration**:

| Setting | Value |
| --- | --- |
| Platform | Web |
| Redirect URI | `https://<your domain>/api/auth/entra/callback` |
| API permissions | delegated `openid`, `profile`, `email` |

Then:

- **Certificates & secrets → New client secret** → copy the *Value* into
  `ENTRA_CLIENT_SECRET`. Note the expiry date; sign-in breaks the day it lapses
  until the variable is rotated and the service redeployed.
- **Overview → Directory (tenant) ID** → `ENTRA_TENANT_ID`.
- **Overview → Application (client) ID** → `ENTRA_CLIENT_ID`.

The redirect URI must match the app's public origin exactly, including scheme
and path: `APP_BASE_URL` if you set it, otherwise
`https://$RAILWAY_PUBLIC_DOMAIN`. A mismatch fails at Microsoft with
`AADSTS50011` before the app sees anything.

Accounts are **not** auto-provisioned: an unknown email is refused. Create the
first administrator in §5.

## 4. First deploy

Push to the connected branch (or **Deploy** in the Railway UI). Watch the
deploy log:

1. Docker build: `pnpm install`, `pnpm build`.
2. **Pre-deploy:** `node db/migrate.mjs` → `Migrations applied from
   .../db/migrations`. A failing migration **blocks the release**; the previous
   container keeps serving.
3. Container start: the entrypoint prints `preflight: public origin …` (or the
   fatal reason), runs `node db/migrate.mjs` again (idempotent — this is the
   safety net for platforms that skip pre-deploy commands), then starts Next.
4. Health check `GET /login` returns 200.

Migrations only need `DATABASE_URL`, so a first deploy can apply the schema
before a domain exists. The **web server** needs a public origin —
`APP_BASE_URL` if set, otherwise the injected `RAILWAY_PUBLIC_DOMAIN` — which is
why the domain is generated in §2.

The `/login` health check is deliberately cheap and database-independent for an
anonymous visitor, so a slow database cannot put the service into a restart
loop. Use `GET /health` when you want to know whether the database and schema
are actually working:

```json
{"status":"ok","database":"ok","schema":"ok","latencyMs":28}
{"status":"degraded","database":"ok","schema":"missing","missing":["doors"],"code":"42P01"}
{"status":"degraded","database":"unreachable","schema":"unknown","code":"ECONNREFUSED"}
```

`entra` reports `configured`, `unconfigured`, `secret-looks-like-id`, or
`secret-has-whitespace`. The last two are the common copy-paste failures and
produce `AADSTS7000215` at the token endpoint.

Re-running migrations by hand (idempotent):

```powershell
railway run --service door-security node db/migrate.mjs
```

If your Railway plan does not run pre-deploy commands, the deploy log will have
no pre-deploy phase. Nothing is lost: the image also migrates at boot before
serving (see step 3), so the schema is applied either way. The only difference
is that a failing migration surfaces as a crash-looping container instead of a
blocked release.

`/health` is the quickest way to tell the two failure modes apart: `schema:
"missing"` means the database is fine and the migration never ran; `database:
"unreachable"` with a code means the connection is wrong.

## 5. Bootstrap the first data

Order matters: floor and permission catalog → doors → first administrator.

One-off scripts live in the repo and use `tsx`, which is not in the production
image. Run them **from this machine against the Railway database**, over
Railway's TCP proxy:

1. Railway → Postgres service → **Settings → Networking → TCP Proxy** → enable,
   then **Connect** and copy `DATABASE_PUBLIC_URL`
   (`postgresql://postgres:...@...proxy.rlwy.net:PORT/railway`).
2. In PowerShell from the project folder:

   ```powershell
   $env:DATABASE_URL = "postgresql://postgres:...@...proxy.rlwy.net:PORT/railway"
   $env:SEED_DEMO_ACCOUNTS = "0"
   $env:SEED_SAMPLE_DATA = "0"
   pnpm db:seed
   ```

   That creates the permission catalog and the floor plan record only — no
   `@example.edu` accounts, no demo doors, no sample inspections.

3. Import the real door list (see `db/doors.example.csv` for the columns):

   ```powershell
   pnpm db:import-doors path\to\doors.csv
   ```

   Marker positions are placed afterwards in `/admin/doors` (§6).

4. Create the first administrator. They must exist before Microsoft can map onto
   them; their Entra object id is linked on the first successful sign-in:

   ```powershell
   pnpm tsx tools/grant-admin.ts principal@school.edu "Pat Principal"
   ```

5. **Turn public database access back off** (Settings → Networking → TCP Proxy →
   disable). It is only needed for these one-offs.

Variables set in the shell win over `.env.local`: Node's `loadEnvFile` does not
replace values that already exist in the environment.

## 6. Verify the deployment

| Check | Expected |
| --- | --- |
| `GET /login` | Sign-in page with the Microsoft option |
| Microsoft sign-in | Lands on `/`; the account chip shows the administrator |
| `/reports` | KPIs and the hallway plan |
| `/admin/doors` | Door list; click the plan to set marker positions |
| `/admin/doors/print` | Labels whose QR decodes to `https://<your domain>/inspect?door=<code>` |
| Scan one label with a phone | Opens that door preselected; submitting writes a real inspection |
| `GET /health` | `{"status":"ok","database":"ok","schema":"ok"}` — or 503 with `schema:"missing"` / a driver error code |
| `pnpm db:verify` (with `DATABASE_URL` pointed at production) | Tables, indexes, and append-only triggers pass |

Security headers come from `next.config.ts`; HSTS is only added in production,
so confirm it is present on the real domain:

```powershell
curl.exe -I https://<your domain>/login
```

## 7. Day-2 operations

- **Logs:** Railway → service → Logs, or `railway logs`. The entrypoint's
  `preflight` warnings appear at the top of each start.
- **Deploys:** push to the connected branch. Build → migrate → health check →
  switch traffic.
- **Rollback:** Railway → Deployments → pick the previous successful build →
  Redeploy. Migrations are **forward-only**; a code rollback does not undo DDL.
  Prefer a new forward migration.
- **Schema change:**
  ```powershell
  # edit db/schema.ts
  pnpm db:generate
  git add db/migrations && git commit -m "..." && git push
  ```
- **Backups:** see `docs/operations.md` §4. Railway's own backups depend on the
  plan; if they are not part of it, schedule a `pg_dump` from cron/CI against
  `DATABASE_PUBLIC_URL` and store it off Railway. A backup that has never been
  restored is a hypothesis.
- **Retention:** `docs/operations.md` §3. Inspections and audit rows are
  append-only by trigger; purges are deliberate, reviewed migrations.
- **Entra secret expiry:** calendar it. Rotating the secret is a variable change
  plus redeploy; existing sessions are unaffected.

## 8. Optional: least-privilege database roles

`docs/operations.md` §2 describes an owner role for migrations and an app role
for the running service. On Railway you can apply it once public access is
enabled, connecting as the default `postgres` role:

```sql
create role door_security_app login password '<long random>';
grant connect on database railway to door_security_app;
grant usage on schema public to door_security_app;
grant select, insert, update, delete on all tables in schema public to door_security_app;
grant usage, select on all sequences in schema public to door_security_app;
alter default privileges in schema public
  grant select, insert, update, delete on tables to door_security_app;
revoke update, delete on inspections, audit_events from door_security_app;
```

Then set:

- `MIGRATION_DATABASE_URL` = the owner connection string (Railway's
  `DATABASE_URL`)
- `DATABASE_URL` = the `door_security_app` connection string

The pre-deploy step prefers `MIGRATION_DATABASE_URL`, so migrations keep working
while the app loses the right to rewrite history.

## 9. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Build fails: `ERR_PNPM_OUTDATED_LOCKFILE` | `package.json` changed without the lockfile. Run `pnpm install` locally, commit `pnpm-lock.yaml`. |
| `preflight: FATAL: DATABASE_URL is not set` | The variable is missing or references the wrong service name in `${{...}}`. |
| `preflight: FATAL: DATABASE_URL points at MySQL/MariaDB` | This app needs PostgreSQL. Add the Postgres service and point `DATABASE_URL` at `${{Postgres.DATABASE_URL}}`; a MySQL URL cannot work (schema, migrations, triggers, driver). |
| `preflight: FATAL: DEV_AUTH=1 ...` | Remove `DEV_AUTH` (or set `0`). The production image will not start with the shared-password provider. |
| `preflight: FATAL: SCHOOL_TIMEZONE="..." is not a valid IANA timezone` | The value is not a zone name the runtime knows. Use an IANA name such as `America/Denver` or `America/New_York` (not an abbreviation like `MST`, and no trailing spaces). |
| `preflight: FATAL: STALE_AFTER_HOURS="..." is not a positive number of hours` | The value must be a number greater than 0 (for example `24`, or `0.5` for thirty minutes). Anything else becomes `NaN` and silently disables the stale badge. |
| `preflight: FATAL: No public origin` | Generate a Railway domain (Settings → Networking) so `RAILWAY_PUBLIC_DOMAIN` is injected, or set `APP_BASE_URL`. |
| Deploy fails at pre-deploy | Migration error is in the deploy log. The old version keeps serving; fix forward, do not skip. |
| Health check fails, logs show `ECONNREFUSED`/`ENOTFOUND` | Database not linked, or the reference points at the public URL with TLS requirements. Use `${{Postgres.DATABASE_URL}}`. |
| Home shows "Database unreachable" | Open `/health` for the driver error code, then check `DATABASE_URL` (see the table below). |
| `/health` → `entra: "secret-looks-like-id"` | `ENTRA_CLIENT_SECRET` is the secret **ID** (a GUID), not the secret **Value**. Create a new secret and copy the Value at creation; the portal only shows it once. |
| `/health` → `entra: "secret-has-whitespace"` | The secret was pasted with a trailing space or newline; Microsoft rejects it. |
| `/health` → `ENOTFOUND` | The host in `DATABASE_URL` does not resolve — usually a public proxy URL used from the private network, or a `${{…}}` reference to the wrong service name. |
| `/health` → `ECONNREFUSED` | The Postgres service is stopped, or the port is wrong (internal is 5432). |
| `/health` → `28P01` | Password authentication failed — the reference points at a different database/role than the one holding the data. |
| `/health` → `schema: "missing"` | Connection is fine, migrations never ran. Redeploy (the image migrates at boot), or run `node db/migrate.mjs` against that `DATABASE_URL`. |
| Home says "Database unreachable" but `/health` is `ok` | Should not happen after the schema check landed; if it does, check the runtime log line `[home] database unreachable:` for the real error. |
| `/health` → `SELF_SIGNED_CERT_IN_CHAIN` / `no pg_hba.conf entry` | You are using the **public** URL without TLS. Append `?sslmode=require`, or use the private `DATABASE_URL`. |
| `AADSTS50011` at Microsoft | Redirect URI in Entra ≠ the app's public origin + `/api/auth/entra/callback`. Check scheme, host, port, trailing path. |
| Sign-in lands on `https://localhost:PORT/login` | Fixed: redirects are built from the configured public origin, not the request host (Railway's proxy can expose the container's internal `localhost:PORT`). If you still see it, the deployment is older than that fix. `/health` reports `publicOrigin`. |
| `/login?error=entra-token` | The browser cannot say why; the server log can. Look for `[entra] token exchange rejected:` and its AADSTS code in the runtime logs. If the logs are not handy, run `node tools/check-entra-credentials.mjs` with the same values locally — it performs the client-credentials grant and names the problem. |
| `AADSTS7000215` in the log | Invalid client secret — the **Secret ID** was pasted instead of the secret **Value**. Create/copy the Value, update `ENTRA_CLIENT_SECRET`, redeploy. |
| `AADSTS700016` / issuer mismatch in the log | `ENTRA_TENANT_ID` is not the directory that owns the app registration. |
| Sign-in bounces back with "not registered here" | Account does not exist locally. Run `tools/grant-admin.ts` (or add it in `/admin/users`). |
| Sign-in succeeds at Microsoft but the session never sticks | The public origin is not `https`, so the `Secure` session cookie is dropped. |
| `relation "inspections" does not exist` | Migrations never ran; check the pre-deploy step output. |
| QR label opens `localhost:3000` | Either it was generated before a domain existed, or `APP_BASE_URL` still points at localhost. Fix, redeploy, reprint. |
| QR label opens the `railway.app` hostname but you use a custom domain | Set `APP_BASE_URL` to the custom domain and reprint — `RAILWAY_PUBLIC_DOMAIN` is the generated hostname, not your vanity domain. |
| 502 after a successful build | The process died at startup; read the entrypoint output (`preflight`) first. |
| `/demo` says not configured | Expected: `DEMO_DATABASE_URL` is unset by design in this deployment. |

## 10. Scaling notes

- One replica is configured (`numReplicas: 1`). The pg pool is `max: 10` per
  instance, and Railway Postgres has its own connection ceiling — raise both
  deliberately together.
- The app keeps no local state: sessions, rates, and history all live in
  Postgres, so restarting containers is safe.
- Static files are served from the image; there is no volume to back up.
