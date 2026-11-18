# syntax=docker/dockerfile:1
#
# Production image for Railway (or any container host).
#
# Stages:
#   deps       every dependency — needed to typecheck and build
#   builder    `next build` output
#   prod-deps  runtime dependencies only (next, react, drizzle-orm, pg)
#   runner     the image Railway runs
#
# Migrations run from this same image via `node db/migrate.mjs` (Railway's
# preDeployCommand). That script uses drizzle-orm's migrator, not drizzle-kit,
# so no dev dependency ships in production.

FROM node:22-bookworm-slim AS base
ENV PNPM_HOME="/pnpm" \
    PATH="/pnpm:$PATH" \
    NEXT_TELEMETRY_DISABLED=1 \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# ---------------------------------------------------------------- dependencies
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

# ------------------------------------------------------------------------ build
FROM deps AS builder
COPY . .
RUN pnpm build

# -------------------------------------------------- production dependencies only
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --prod

# ---------------------------------------------------------------------- runtime
FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0

RUN groupadd --system --gid 1001 nodejs \
 && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=prod-deps --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=builder   --chown=nextjs:nodejs /app/.next        ./.next

# Runtime config, static assets, the startup preflight scripts, and the
# migration files read by the pre-deploy step. Neither directory holds secrets.
COPY --chown=nextjs:nodejs package.json next.config.ts ./
COPY --chown=nextjs:nodejs public ./public
COPY --chown=nextjs:nodejs db ./db
COPY --chown=nextjs:nodejs scripts ./scripts

COPY docker-entrypoint.sh ./docker-entrypoint.sh
RUN chmod +x ./docker-entrypoint.sh

USER nextjs
EXPOSE 3000

ENTRYPOINT ["/app/docker-entrypoint.sh"]
# Apply pending migrations on boot, then serve. The boot-time run makes the
# deployment correct even on plans where Railway's preDeployCommand is not
# executed; migrations are idempotent, so running both is harmless. `exec` keeps
# the server as PID 1 for signal handling.
CMD ["sh", "-c", "node db/migrate.mjs && exec node node_modules/next/dist/bin/next start"]
