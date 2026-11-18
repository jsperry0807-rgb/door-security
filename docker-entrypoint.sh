#!/bin/sh
# Startup guard for the production container.
#
# Fails loudly instead of serving a broken deployment: a missing DATABASE_URL or
# a stray DEV_AUTH=1 is much easier to diagnose here than as a 500 on the login
# page.
#
# Railway runs this image twice: once for the pre-deploy migration
# (`node db/migrate.mjs`) and once for the web process. The public-origin check
# only applies to the web process, so a first deploy can migrate before a domain
# exists. The origin comes from APP_BASE_URL, falling back to Railway's
# injected RAILWAY_PUBLIC_DOMAIN.
#
# Set SKIP_PREFLIGHT=1 to bypass.

set -eu

if [ "${SKIP_PREFLIGHT:-0}" = "1" ]; then
  echo "preflight: skipped (SKIP_PREFLIGHT=1)"
  exec "$@"
fi

fail() {
  echo "FATAL: $1" >&2
  exit 1
}

warn() {
  echo "WARN: $1" >&2
}

if [ -z "${DATABASE_URL:-}" ]; then
  fail "DATABASE_URL is not set. On Railway, reference the Postgres service: DATABASE_URL=\${{Postgres.DATABASE_URL}}"
fi

case "${DATABASE_URL}" in
  postgres://*|postgresql://*) : ;;
  mysql://*|mysql2://*|mariadb://*)
    fail "DATABASE_URL points at MySQL/MariaDB. This app is PostgreSQL-only (node-postgres driver, SQL migrations, append-only triggers). Add a Postgres service to the project and use \${{Postgres.DATABASE_URL}}."
    ;;
  *)
    warn "DATABASE_URL does not start with postgres:// or postgresql://; the connection will probably fail."
    ;;
esac

if [ "${DEV_AUTH:-0}" = "1" ]; then
  fail "DEV_AUTH=1 enables password sign-in with a plaintext shared password. Refusing to start in production. Set DEV_AUTH=0 or remove it."
fi

if [ -n "${DEMO_DATABASE_URL:-}" ] && [ "${DEMO_DATABASE_URL}" = "${DATABASE_URL}" ]; then
  fail "DEMO_DATABASE_URL points at DATABASE_URL. The demo routes write to their database; refusing to start with them sharing one."
fi

# Time configuration is used by every report page. A malformed value 500s the
# page (bad SCHOOL_TIMEZONE) or silently disables staleness (NaN
# STALE_AFTER_HOURS), so refuse to boot instead.
node scripts/check-env.mjs

# Only the web server needs a public origin; migrations and one-off commands do
# not. Railway injects RAILWAY_PUBLIC_DOMAIN for services with a public domain,
# so APP_BASE_URL is only needed when a custom domain is in front of the app.
case "$*" in
  *next*start*|*next*:*start*)
    public_origin="${APP_BASE_URL:-}"
    if [ -z "$public_origin" ] && [ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]; then
      public_origin="https://${RAILWAY_PUBLIC_DOMAIN}"
    fi

    if [ -z "$public_origin" ]; then
      fail "No public origin. Generate a Railway domain (Settings → Networking) so RAILWAY_PUBLIC_DOMAIN is injected, or set APP_BASE_URL."
    fi

    case "${public_origin}" in
      https://*) : ;;
      http://localhost*|http://127.0.0.1*) : ;;
      *)
        warn "Public origin is not https ($public_origin). Session cookies are Secure in production, so sign-in will fail until a TLS origin is used."
        ;;
    esac

    if [ -z "${ENTRA_CLIENT_ID:-}" ] || [ -z "${ENTRA_CLIENT_SECRET:-}" ] || [ -z "${ENTRA_TENANT_ID:-}" ]; then
      warn "Entra ID is not fully configured (ENTRA_CLIENT_ID / ENTRA_CLIENT_SECRET / ENTRA_TENANT_ID). Sign-in will offer no working provider."
    fi

    echo "preflight: public origin ${public_origin}"
    ;;
  *)
    echo "preflight: database configuration ok (non-server command)"
    ;;
esac

exec "$@"
