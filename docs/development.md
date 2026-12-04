---
title: Development guide
group: Contributing
weight: 1
---

# Development guide

This page covers the local workflow, code conventions, testing, and how this
documentation site is built and published.

## Scripts

| Script | Purpose |
| --- | --- |
| `pnpm dev` | Development server |
| `pnpm build` / `pnpm start` | Production build and server |
| `pnpm typecheck` | `tsc --noEmit` |
| `pnpm lint` | ESLint |
| `pnpm test:e2e` | Playwright browser tests (requires `pnpm build`) |
| `pnpm db:up` / `pnpm db:down` | Start/stop the local PostgreSQL container |
| `pnpm db:generate` | Generate a migration from `db/schema.ts` |
| `pnpm db:migrate` | Apply pending migrations locally |
| `pnpm db:migrate:prod` | Apply migrations with runtime deps only (container) |
| `pnpm db:seed` | Idempotent development seed |
| `pnpm db:import-doors` | Import/update doors from CSV |
| `pnpm db:verify` | Assert tables, indexes, and append-only triggers |
| `pnpm db:studio` | Drizzle Studio |
| `pnpm docs:build` | Generate this site into `docs-site/` |
| `pnpm docs:watch` | Rebuild the site on changes |

## Conventions

### TypeScript and React

- Strict TypeScript; no `any` without a comment explaining why.
- Server Components by default. Add `"use client"` only when browser state or
  event handlers are required.
- Keep business rules in `lib/*.ts`, not in pages, actions, or route handlers.
- Use the `@/` path alias for repository imports.
- Prefer small named helpers over deeply nested JSX conditionals.
- Do not edit `components/ui/*` unless you intend to re-apply the change after a
  shadcn regeneration.

### Naming

| Thing | Convention | Example |
| --- | --- | --- |
| Permission key | `resource:action` | `reports:read` |
| Audit action | `entity.verb` | `door.disable` |
| Server action | verb phrase | `submitInspection` |
| Query helper | `getX` / `listX` | `getDoorReport` |
| Boolean | `isX` / `hasX` | `isActive` |
| SQL table | plural snake_case | `submission_attempts` |

### Time and dates

- Store timestamps as `timestamptz`; let PostgreSQL assign them.
- Never use the browser clock for audit or inspection times.
- Interpret report dates in `SCHOOL_TIMEZONE`.
- Compare session expiry and throttle windows in SQL (`now()`), not JS time, so
  cache components do not read unstable values.

### Security-sensitive changes

- Add `requirePermission()` to every new page, action, and API route.
- Take the actor from the session, never from form data or JSON.
- Put mutations and their `logAudit()` call in one transaction.
- Route redirect targets through `safeInternalPath()`.
- Read [Security](./security.md) before changing auth, sessions, or permissions.

## JSDoc conventions

The API reference on this site is generated from the source comments, so public
symbols should be documented.

````ts
/**
 * One-sentence summary of what the function does.
 *
 * Longer explanation of behavior, invariants, and *why* the rule exists.
 * Mention security properties explicitly when relevant.
 *
 * @param input - Shape accepted by the function.
 * @param executor - Optional transaction or database handle.
 * @returns The result, including the failure cases callers must handle.
 * @throws When the caller violated a precondition that cannot be recovered.
 */
export async function doThing(input: Input): Promise<Result> {
  // ...
}
````

Guidelines:

- Add a block above every exported function, type, constant, component, route
  handler, and server action.
- Document non-obvious internal helpers too; TypeDoc includes them when they are
  referenced by public types.
- Use `@param name - description`, `@returns`, and `@throws`.
- Prefer explaining **why** over restating the signature.
- Use `@see` for related functions and backticks for code identifiers.
- Keep comment lines under roughly 100 characters.
- Do not use `@description`; the leading text is the description.

## Documentation site

### Local build

```bash
pnpm docs:build
```

Output goes to `docs-site/` (git-ignored). Open `docs-site/index.html` directly,
or serve it with any static file server if you want the search index to use HTTP:

```bash
npx serve docs-site
```

`pnpm docs:watch` rebuilds on source changes.

### How it is assembled

- `typedoc.json` lists the entry points (`lib`, `db`, `app`, `components`,
  `tools`, `proxy.ts`) and the Markdown documents.
- The `readme` option points at `docs/index.md`, which becomes the home page.
- `projectDocuments` pulls the guides and existing runbooks into the sidebar.
- Frontmatter in each document sets its `title`, `group`, and `weight`:

```yaml
---
title: Getting started
group: Guides
weight: 1
---
```

- `githubPages: true` emits `.nojekyll` so files beginning with `_` are served.
- `components/ui` and test files are excluded from the generated reference.

### Publishing

`.github/workflows/pages.yml` runs on pushes to `main` that touch documented
source or docs, and can also be started manually:

1. install pnpm and Node 22,
2. `pnpm install --frozen-lockfile`,
3. `pnpm docs:build`,
4. upload `docs-site/` as a Pages artifact,
5. deploy with `actions/deploy-pages`.

One-time setup: **Settings → Pages → Build and deployment → Source: GitHub
Actions**. The site is then available at
`https://jsperry0807-rgb.github.io/door-security/`.

To preview the exact deployed output, run the same build locally; there is no
separate production-only step.

## Testing

### Invariant checks

The `tools/check-*.ts` scripts exercise business rules directly against the
database, with no browser:

```bash
pnpm tsx tools/check-inspection-flow.ts
pnpm tsx tools/check-reports-range.ts
pnpm tsx tools/check-admin-users.ts
pnpm tsx tools/check-doors.ts
pnpm tsx tools/check-dev-auth.ts
pnpm tsx tools/check-safe-redirect.ts
pnpm tsx tools/check-entra.ts
```

Run them after changing the relevant module. They require a migrated, seeded
development database (and some require the dev server).

### Browser tests

```bash
pnpm build
pnpm test:e2e
```

Playwright starts the production server on port 3100 and drives the real sign-in
and inspection flow. Tests write real inspections, so point them at a
development database.

### Before opening a pull request

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm test:e2e          # when the change touches a user flow
pnpm docs:build        # when JSDoc or docs changed
```

## Database changes

1. Edit `db/schema.ts`.
2. Run `pnpm db:generate` and review the generated SQL.
3. Add hand-written SQL for constraints or triggers Drizzle cannot express
   (see `0001_append_only_guards.sql`).
4. Apply with `pnpm db:migrate`.
5. Run `pnpm db:verify`.
6. Update [Data model](./data-model.md) if the public shape changed.

Never edit an applied migration that has shipped. Add a new one.

## Adding a feature

- **New page:** create it under `app/`, add a layout or reuse the shell, call
  `requirePermission()` before any data read.
- **New API route:** add `app/api/**/route.ts`, wrap the body in `guarded()`,
  authorize first, validate input with Zod, return JSON.
- **New capability:** add the key to `PERMISSION_KEYS`, generate a migration,
  seed/describe it, surface it in the admin form, and enforce it server-side.
- **New business rule:** put it in the relevant `lib` module and call it from
  every entry point (action, route, tool).
- **New UI component:** put it in `components/`, not `components/ui/`.

## Troubleshooting the docs build

| Symptom | Cause | Fix |
| --- | --- | --- |
| `docs-site/` is empty | TypeDoc exited before rendering | Read the terminal warnings; usually a missing document path |
| Broken cross-document link | Wrong relative path | Link to `./page.md` relative to `docs/` |
| A module is missing | It is excluded or outside an entry point | Add it under `entryPoints` or remove the matching `exclude` |
| Site 404s on GitHub Pages | Pages source is not "GitHub Actions" | Change it in repository settings |
| Search does not work from `file://` | Browser blocks the index fetch | Serve the folder over HTTP |
