---
title: Requirements (v1.0)
group: Reference
weight: 3
---

# Door Security Inspection System

> Historical requirements document, kept for traceability. The implemented
> system is described in the [guides and reference](./index.md); start with
> [Architecture](./architecture.md) and [Security](./security.md).

**Functional and Technical Requirements — Version 1.0 (October 20, 2026)**

> Implementation brief for Codex: Build a secure, responsive web application using vanilla HTML/CSS/JavaScript, Node.js/Express, PostgreSQL, and SVG floor plans. Treat the authorization and acceptance criteria below as mandatory.


## 1. Purpose and Scope

Provide an authenticated web application for staff to inspect doors using door-specific QR codes, record whether each door is secured or not secured, and allow separately authorized personnel to review current status and historical patterns. Administrators manage users, permissions, doors, and floor plans.

The system records reported observations; it does not independently verify physical door security. The latest reported status must be labeled with its inspection time.


## 2. Roles and Access Control

Permissions are independent capabilities, not an implied hierarchy. A reporter does not automatically receive report-viewing access. A viewer does not automatically receive reporting access. Administrators can be granted both.

Implementation: use explicit permissions such as inspections:create, reports:read, reports:export, users:manage, and doors:manage. Enforce every permission on server endpoints, not only by hiding UI links. Default-deny access and do not permit self-escalation.


### Permission matrix

| Capability | Reporter | Viewer | Admin |
| --- | --- | --- | --- |
| Submit inspections | Yes | Optional | Yes |
| View dashboard / history | No | Yes | Yes |
| Export reports | No | Yes | Yes |
| Manage users and permissions | No | No | Yes |
| Manage doors, QR codes, floor plans | No | No | Yes |

**Note:** Export must require `reports:export`; the table describes a viewer who has also been granted export permission. A viewer does not automatically have export access.

## 3. Functional Requirements


### 3.1 Authentication and User Identity

- Require sign-in before submitting inspections or accessing protected screens; support Microsoft Entra ID / school SSO if available.
- Associate each inspection with the authenticated, active user account; do not accept user identity supplied by the browser.
- Deny access to inactive users and provide an appropriate access-denied screen.

### 3.2 QR Code and Inspection Form

- Each door has a stable unique ID and a QR code containing a URL such as /inspect?door=A-101; do not place credentials in the QR code.
- Opening the URL loads a mobile-friendly form with the door preselected in a dropdown and highlighted on an SVG floor plan.
- Provide exactly two mutually exclusive security choices: Secured and Not Secured; require an explicit choice with no default.
- Allow selection of another authorized door from the dropdown; display the selected door clearly and confirm its identity at submission.
- On submit, validate the door ID, selected status, active user, and reporting permission; save the server-generated UTC timestamp.
- Display a success confirmation with door, status, and recorded time; prevent accidental double submission.
- Show clear messages for invalid QR codes, unavailable doors, lost connectivity, and failed submissions.

### 3.3 Reporting Dashboard

- Only users with reports:read may open dashboard, map, history, or report APIs.
- Display latest reported status for each door, the time of that observation, and an explicit Never Inspected / Stale indicator where appropriate.
- Show a floor plan with color-coded door markers and numbers representing unsecured reports during the selected date range.
- Provide preset date filters (7, 30, 90 days) and custom start/end dates; define timezone and inclusive date boundaries consistently.
- Display total inspections, unsecured inspection count, unsecured percentage, and number of doors whose latest status is unsecured.
- Allow users to select a door to inspect its counts, unsecured percentage, latest status, and chronological inspection history.
- Allow filtering and sorting by door, status, and unsecured frequency; support CSV export only for reports:export users.
- Keep latest status separate from historical date-range counts; indicate when the latest inspection is outside the selected period.
- Show both raw counts and percentages to avoid misinterpreting heavily inspected doors as disproportionately problematic.

### 3.4 Administration Dashboard

- Only users with users:manage may access user administration screens and APIs.
- Display a searchable user list with name, email/login identifier, assigned permissions, status, and last sign-in when available.
- Allow administrators to add users by existing organization identity, assign or revoke reporting/viewing/export permissions independently, and disable or reactivate access.
- Allow removal from the application without deleting historical inspection records; preserve inspector identity or a retained audit-safe identifier.
- Require confirmation for disabling/removing a user or changing privileged permissions.
- Prevent the last active administrator from removing their own administrative access.
- Record administrative changes in an audit log: actor, target, action, old/new values, and server timestamp.
- Provide a separate door-management view for adding, editing, disabling, and locating doors on floor plans, and generating/reprinting QR codes.

## 4. Suggested Screens

- Sign-in / access-denied screen
- Mobile inspection form: door dropdown, highlighted map, secured/not secured radio options, submit button
- Inspection confirmation screen
- Reports dashboard: KPIs, date range, numbered SVG map, door details and history
- Admin user dashboard: searchable users, Add User, Edit Permissions, Disable/Remove actions
- Admin door management: door identifiers, room labels, map locations, QR codes

## 5. Data Model

Inspection rows are append-only for ordinary users. Use foreign keys and indexes on inspections(door_id, inspected_at) and inspections(inspected_at). Retain door and user references for historical accuracy.


### Suggested relational tables

| Table | Required fields / notes |
| --- | --- |
| users | id, external_identity_id, display_name, email, is_active, created_at |
| permissions / user_permissions | permission_key; user_id + permission_key (or role-based equivalent) |
| doors | id, label, room, floor_id, svg_marker_id / map coordinates, is_active |
| floors | id, name, floorplan_asset_path, version |
| inspections | id, door_id, user_id, status, inspected_at (UTC, server assigned) |
| audit_events | id, actor_user_id, action, entity_type, entity_id, before/after, occurred_at |

## 6. Technical Architecture

- Frontend: HTML, CSS, vanilla JavaScript; responsive mobile-first inspection screen; SVG floor plans; Chart.js optional.
- Backend: Node.js and Express; REST APIs for doors, inspections, reports, users, and administration.
- Database: PostgreSQL with parameterized queries and migrations.
- Authentication: Microsoft Entra ID / OpenID Connect where supported; server-side validation of identity and authorization.
- Example routes: GET /api/doors; POST /api/inspections; GET /api/reports/summary?from=&to=; GET /api/reports/doors/:id; GET/POST/PATCH /api/admin/users.

## 7. Security and Operational Requirements

- Enforce HTTPS, secure session handling, CSRF protection where applicable, input validation, and appropriate rate limiting.
- Never expose report details or inspector histories to users lacking reports:read, including via API responses or exports.
- Enforce least privilege, log permission changes and sensitive administrative operations, and protect logs against routine modification.
- Use backups, recovery procedures, defined retention periods, and restricted database access.
- Provide accessibility support: keyboard navigation, clear labels, contrast, and non-color status indicators.
- Define what constitutes a stale inspection; show age of last report rather than implying continuous monitoring.
- Treat QR codes as identifiers, not proof of physical presence; assess additional verification if required.

## 8. Acceptance Criteria

- A reporter can scan a valid QR code, submit either status, and receive confirmation; they cannot access report pages or report APIs.
- A viewer without reporting permission can view authorized dashboards and history but cannot submit an inspection.
- A user with both permissions can perform both workflows.
- An administrator can add, disable, reactivate, and change user permissions; changes take effect on subsequent authorized requests.
- Changing a date range recalculates unsecured counts and rates, while latest status remains based on the newest inspection overall.
- Selecting a door updates its detail panel and correctly highlights the SVG map location.
- A disabled user cannot submit or retrieve protected data; historical inspections remain intact.
- An unauthorized direct API request returns 401 (not authenticated) or 403 (not permitted), as appropriate.
- All submitted inspections store the authenticated user, selected door, status, and server timestamp.

## 9. Decisions to Confirm

- Will school Microsoft 365 accounts be used for authentication?
- Should viewers be allowed to export reports by default, or should export require a separate permission?
- How many buildings and floors must be supported?
- How long should inspection and administrative audit records be retained?
- Should Not Secured submissions trigger immediate notifications, and to whom?
- What inspection age should be considered stale?

## 10. Codex Implementation Guidance

- Implement server-side authentication and authorization before exposing any inspection or report endpoints. Never infer access from client-side UI state.
- Create migrations and seed data for a sample building, floor plan, doors, and example inspection records. Seed sample users only for local development; never ship default passwords.
- Provide a `.env.example`, setup instructions, and commands to initialize the database and start the application.
- Provide automated tests for the permission matrix, user deactivation, inspection submission, and date-filtered reporting.
- Never make historical inspections editable or deletable through ordinary reporting or user administration flows.
- Do not interpret a door QR code as authentication or physical-presence verification.
- Prefer an incremental implementation: authentication and permissions; door inspection; reporting dashboard; user administration; door administration; tests and deployment documentation.
