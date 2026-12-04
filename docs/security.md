---
title: Security model
group: Guides
weight: 4
---

# Security model

This page describes the controls that protect the application, where they are
enforced, and what they do **not** protect against.

## What the product is, and is not

An inspection is a **reported observation**. The system records who said a door
was secured, and when. It does not verify that the person was physically at the
door, and it is not live monitoring. Every status in the UI therefore carries
the time it was observed.

## Authorization layers

| Layer | Job | Authoritative? |
| --- | --- | --- |
| `proxy.ts` | Redirect cookie-less page requests to `/login`; return `401` JSON for cookie-less API requests | No — early UX only |
| `lib/authz.ts` | `requireUser()` / `requirePermission()`: 401 unauthenticated, 403 missing capability | **Yes** |
| Route handlers and server actions | Call `guarded()` around the authorization check, never trust form fields for identity | **Yes** |
| Database constraints and triggers | Unique keys, check constraints, append-only inspection/audit history | **Yes** |

Hiding a navigation link is not access control. Every page, server action, and
API route re-checks independently, so a direct URL or crafted request cannot
skip a check.

## Sessions

Sessions are **opaque random tokens stored in PostgreSQL**, not JWTs.

```text
Set-Cookie: door_session=<32 random bytes, hex>; HttpOnly; SameSite=Lax; Path=/
```

`getSessionUser()` on every request:

1. reads the cookie,
2. joins `sessions` to `users` on the token,
3. checks `expires > now()` using the database clock,
4. rejects inactive users and soft-deleted accounts,
5. reloads the user's permission rows.

Consequences:

- Revoking a permission or disabling an account takes effect on the **next
  request**, not at the next token refresh.
- There is no signing key to leak; there is also no stateless session to replay.
- Expired sessions can be cleaned up independently of the application.
- The cookie is `HttpOnly`, `SameSite=Lax`, and `Secure` in production.

Disabling or removing a user destroys their sessions in the same operation, so
in-flight browsers lose access immediately.

## Permissions

Permissions are independent capabilities, not roles:

| Key | Allows |
| --- | --- |
| `inspections:create` | Submit inspections |
| `reports:read` | Read dashboards and door history |
| `reports:export` | Download CSV |
| `users:manage` | Manage accounts and read the audit log |
| `doors:manage` | Manage doors, placements, QR codes, print sheets |

`requirePermission()` accepts one key or an array; an array requires **all** of
the listed keys. Missing keys are named in the 403 message.

## Microsoft Entra ID (OIDC)

The app implements the authorization-code flow with PKCE directly; it does not
use Auth.js. Auth.js would introduce a second cookie/session system, and the
security property here depends on one session model that re-checks
`is_active` on every request.

### Start

`GET /api/auth/entra/start`:

1. generates a 256-bit `state`, a 256-bit `nonce`, and a PKCE verifier,
2. stores them in short-lived `HttpOnly` cookies,
3. redirects to the tenant's authorize endpoint with the SHA-256 challenge.

`?next=` is sanitized with `safeInternalPath()` before being stored.

### Callback

`GET /api/auth/entra/callback`:

1. compares the returned `state` to the cookie using constant-time comparison
   **before** any token request,
2. exchanges the code at the token endpoint with the PKCE verifier,
3. verifies the ID token signature against the tenant JWKS,
4. verifies issuer, audience, and the expected nonce,
5. requires `oid` and an email claim,
6. matches the email to an **existing, active** local account,
7. creates a normal application session.

Accounts are **not auto-provisioned**. An unknown email is refused; an
administrator must add it first. On first sign-in the Entra object id (`oid`) is
stored, so a later email change cannot be used to take over the account. A
mismatched `oid` is refused even if the email matches.

Failure codes shown to the browser are deliberately coarse; the specific reason
(AADSTS code, signature failure, missing claim) is logged server-side.

### App registration checklist

| Setting | Value |
| --- | --- |
| Platform | Web |
| Redirect URI | `<APP_BASE_URL>/api/auth/entra/callback` exactly |
| Client secret | `ENTRA_CLIENT_SECRET` |
| Tenant | `ENTRA_TENANT_ID` (single tenant assumed) |
| Delegated permissions | `openid`, `profile`, `email` |

`AADSTS50011` means the redirect URI does not match byte-for-byte, including
port and path.

## Local development sign-in

The password provider exists only when `DEV_AUTH=1`. It:

- compares against `DEV_AUTH_PASSWORD` in plain text (no password hashes exist),
- refuses to run when the variable is unset,
- records failures in `login_attempts`,
- throttles to 10 failed attempts per email per 5 minutes, counted in SQL,
- does not count successful sign-ins toward the limit.

The production container refuses to start with `DEV_AUTH=1`, so this path cannot
be enabled in production by accident.

## Inspection write-path hardening

`createInspection()` in `lib/inspections.ts` is the only path that creates an
inspection. It enforces:

- the door exists and `is_active` is true,
- the status is exactly `secured` or `not_secured`,
- `submission_id` is unique across the table; a duplicate submit returns the
  stored row instead of creating another,
- `inspected_at` is assigned by PostgreSQL, never by the client,
- at most 20 attempts per user per rolling minute, counted from
  `submission_attempts` (rejected attempts do not pollute the inspection
  history).

The confirmation page additionally checks that the inspection belongs to the
signed-in reporter before rendering it.

## Append-only history

Migration `0001` installs triggers that reject `UPDATE` and `DELETE` on
`inspections` and `audit_events`. Even a buggy query or a compromised ORM path
cannot silently rewrite history. Retention or purge work must deliberately
disable the triggers in a reviewed migration.

## Audit trail

Administrative mutations and exports write `audit_events`:

- actor user id,
- action (`user.create`, `user.permissions.update`, `user.disable`,
  `user.reactivate`, `user.remove`, `inspection.export`, `door.create`,
  `door.update`, `door.disable`, `door.purge`),
- entity type and id,
- before/after JSON,
- database timestamp.

Mutations run in a transaction that includes the audit insert. A change without
a record would be worse than a failed change.

## Last-administrator guard

`lib/admin-users.ts` locks the active administrator rows (`SELECT ... FOR
UPDATE`) before applying a demotion, disable, or removal. The operation is
refused if it would leave zero active administrators. Two concurrent requests
therefore cannot both succeed and strand the system.

## Redirect safety

`?next=` is a phishing target: an attacker links to the real login page and the
user lands on the attacker's site after authenticating. `safeInternalPath()`
resolves the value against the public origin and compares origins. The naive
checks (`startsWith("/")`, `!startsWith("//")`) are insufficient because the URL
parser treats `\` as `/`, so `/\evil.com` would escape. Unsafe values fall back
to `/`.

## Browser and transport hardening

Set in `next.config.ts` so statically rendered responses get them too:

| Header | Value / effect |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'` |
| `X-Frame-Options` | `DENY` (clickjacking) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | camera allowed for self; microphone and geolocation denied |
| `Strict-Transport-Security` | production only |
| `X-Robots-Tag` | `noindex, nofollow` on `/admin`, `/inspect`, `/reports`, `/api` |
| `Cache-Control` | `no-store` on `/api/*` |

The CSP uses `'unsafe-inline'` for scripts because Next injects inline bootstrap
scripts. Moving to a nonce-based policy is a worthwhile follow-up but requires
threading a nonce through the proxy and every script tag, with browser tests.

## Demo isolation

`/demo` uses a second connection pool pointed at `DEMO_DATABASE_URL`, never the
real `DATABASE_URL`. The proxy lets `/demo` through without a session because it
cannot read or write production history. When the variable is unset, the demo
pages say so instead of falling back to the real database.

## Logging and error exposure

- API authorization failures return JSON `{ error }` with 401/403.
- Unexpected errors are re-thrown by `guarded()` for the framework to log.
- Entra failures return coarse codes; details stay in server logs.
- The health endpoint reports reachability and counts, not stack traces.

## Known limitations

- The app trusts that an authenticated reporter was physically present; a
  compromised account can submit false observations.
- Reports reflect reported observations, not sensor data.
- The CSP allows inline scripts (see above).
- Session cleanup is operational, not automatic in-request.
- A database superuser can disable the append-only triggers; that is an
  administrative action, not an application bypass.

## Checklist for changes

- [ ] Does the change add a route, page, or action? Add `requirePermission()`.
- [ ] Does it accept an identity from the client? Remove it; use the session.
- [ ] Does it add a capability? Add the key to `PERMISSION_KEYS`, a migration,
      the seed, and the UI, then enforce it server-side.
- [ ] Does it mutate data that should be auditable? Include `logAudit()` in the
      transaction.
- [ ] Does it accept a redirect target? Pass it through `safeInternalPath()`.
- [ ] Does it create a new API response with user data? Ensure `no-store`
      applies and do not leak another user's rows.
