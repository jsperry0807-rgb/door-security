---
title: Features and workflows
group: Guides
weight: 3
---

# Features and workflows

This page describes what the product does from a user's point of view, and the
rules the implementation enforces for each screen.

## Roles are capability sets

There are no role names in the database. Each account holds any combination of
five independent permissions:

| Permission | Grants |
| --- | --- |
| `inspections:create` | Submit door status observations |
| `reports:read` | View dashboards, door history, and JSON summaries |
| `reports:export` | Download the CSV report |
| `users:manage` | Add users, change permissions, disable/remove, read audit |
| `doors:manage` | Add/edit/disable doors, place markers, print QR labels |

A reporter does not implicitly get reporting access, and a viewer does not
implicitly get export. Every capability is checked on the server.

## Home page

`/` is public. It contains:

- a hero explaining what the product is (and what it is not),
- entry cards for reporting, reports, and administration,
- a live hallway preview built from the real floor plan and each door's newest
  reported status,
- a status strip with system health and record counts.

The preview is server-rendered; there is no client JavaScript needed to see the
dots. A database failure removes the preview gracefully rather than failing the
whole page.

## Inspection flow

### Entry

QR labels encode `<APP_BASE_URL>/inspect?door=CODE`. Opening the link preselects
that door and highlights it on the plan. A person can choose a different door
from the dropdown if the label is wrong or the code does not match.

### Rules

| Rule | Behavior |
| --- | --- |
| Door must exist and be active | Unknown or disabled doors are rejected with an explanation |
| Exactly one status | `secured` or `not_secured`; there is no default and the form blocks submission without a choice |
| Identity from session | The reporter id never comes from the form |
| Server timestamp | `inspected_at` is assigned by PostgreSQL |
| Idempotency | A unique `submission_id` makes a double submit a no-op; the stored row is returned |
| Rate limit | At most 20 submissions per user per rolling minute |
| Append-only | A successful inspection cannot be edited or deleted through the app |

The confirmation screen at `/inspect/submitted?id=...` re-reads the inspection
from the database and only shows it to the signed-in reporter who owns it. It
displays the door code, status, and server-recorded time.

### Offline and failure handling

The form detects `navigator.onLine` and disables submission with an explanatory
banner while offline. Failed submissions keep the chosen door so the user does
not have to select it again.

## Reports dashboard

`/reports` requires `reports:read`.

### Date ranges

Presets are 7, 30, and 90 days, plus a custom start and end. Both endpoints are
inclusive **local dates** in `SCHOOL_TIMEZONE`. The implementation resolves local
midnight to a UTC instant with a DST-aware offset, so a day may be 23, 24, or 25
hours and no inspection is lost at a boundary.

Invalid or missing parameters fall back to the default seven-day window ending
today. A reversed range (`from > to`) is swapped rather than rejected.

### KPIs

| Metric | Definition |
| --- | --- |
| Inspections in range | All observations whose `inspected_at` falls inside the range |
| Unsecured reports | Range observations with status `not_secured`, plus the percentage |
| Doors unsecured now | Doors whose newest observation overall is `not_secured` |
| Never inspected | Doors with no observations at all |
| Stale | Doors whose newest observation is older than `STALE_AFTER_HOURS` |

Raw counts and percentages are always shown together so a small sample cannot
look more meaningful than it is.

### Latest versus range

Per-door counts are filtered by the selected dates. "Latest status" comes from a
separate query that ignores the dates. Changing the range therefore cannot
change the current-state numbers, and a door whose newest inspection falls
outside the range is labelled **outside range**.

### Plan and table

The numbered floor plan shows unsecured reports inside the range, with markers
that link to the door detail. Selected and alert markers differ by shape and
text, not colour alone. The table shows only decision-relevant columns: door,
unsecured count, rate, current status, and last report.

### CSV export

`/api/reports/export` requires `reports:export` and returns `no-store` CSV with:

- one row per door,
- a filename containing the range,
- every cell quoted,
- spreadsheet formula injection neutralised (cells beginning with `=`, `+`,
  `-`, or `@` are defused).

## Door detail

`/reports/doors/[id]` requires `reports:read`. It shows range counts, the latest
status, current marker location, and the complete append-only inspection history
with pagination. Unknown ids return 404.

## User administration

`/admin/users` and `/admin/audit` require `users:manage`.

| Action | Rules |
| --- | --- |
| Add user | By organization email; no password is stored |
| Change permissions | Saving replaces the whole set; the audit row records grants and revocations |
| Disable | Destroys the account's sessions immediately; refused for your own account |
| Reactivate | Restores sign-in but not previously destroyed sessions |
| Remove | Soft delete (`deleted_at`); the row and its inspection history remain |
| Last admin | The last active administrator cannot be demoted, disabled, or removed |

The last-admin guard locks active administrator rows inside the transaction, so
two administrators cannot race each other into zero. Removed accounts are hidden
behind a "Show N removed" control so the working list stays clean.

Every change writes an audit row in the same transaction, with actor, action,
target, and before/after values.

## Door administration

`/admin/doors`, `/admin/doors/[id]`, and `/admin/doors/print` require
`doors:manage`.

| Capability | Rules |
| --- | --- |
| Create/edit | Code format `[A-Za-z0-9][A-Za-z0-9._-]{0,31}`, unique case-insensitively |
| Placement | Click the plan to set normalized `marker_x`/`marker_y` (0..1), with zoom and clear |
| Disable | Never deletes; inspections keep their door reference and scans are refused with an explanation |
| QR code | `GET /api/doors/[id]/qr` returns SVG encoding `<APP_BASE_URL>/inspect?door=CODE` |
| Print | `/admin/doors/print` renders every active door as a cut-out label |

Changing a door code invalidates previously printed labels; the edit screen says
so explicitly. QR codes are identifiers, never credentials, and are gated on
`doors:manage`.

## Demo showcase

`/demo` and `/demo/inspect` are public and use **only** `DEMO_DATABASE_URL` when
it is configured. They never write to the production database. When the variable
is unset, the pages explain that the demo is not configured instead of failing.
The demo layout also sets `noindex`.

## Login

`/login` offers:

- **Microsoft Entra ID** when `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET`, and
  `ENTRA_TENANT_ID` are configured;
- the **development password** form when `DEV_AUTH=1`.

Accounts are not auto-provisioned. An unknown Entra identity is refused; an
administrator must add the email first. The Entra object id (`oid`) is stored on
first sign-in so a later email change cannot take over the account.

## Accessibility and UX basics

- A skip link jumps to `#main`.
- Focus rings are visible on every interactive element.
- Reduced-motion preferences are respected.
- The status choice uses a native `fieldset` with a screen-reader-only legend.
- Errors use `role="alert"`; text and shape accompany colour cues.
- The inspect form puts the confirmation line directly above the submit button so
  a phone user does not have to scroll past the map.

## Related reading

- [Security](./security.md) explains the controls behind these rules.
- [API reference](./api.md) lists the HTTP endpoints.
- [Data model](./data-model.md) shows the tables and constraints.
