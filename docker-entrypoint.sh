#!/bin/sh
# Startup guard for the production container.
#
# Fails loudly instead of serving a broken deployment: a missing DATABASE_URL or
# a stray DEV_AUTH=1 is much easier to diagnose here than as a 500 on the login
# page.
#
# Railway runs this image twice: once for the pre-deploy migration
# (`node db/migrate.mjs`) and once for the web process. The public-origin check
# only applies to the web process, so a first deploy can migrate before
# APP_BASE_URL has been configured.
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

if [ "${DEV_AUTH:-0}" = "1" ]; then
  fail "DEV_AUTH=1 enables password sign-in with a plaintext shared password. Refusing to start in production. Set DEV_AUTH=0 or remove it."
fi

if [ -n "${DEMO_DATABASE_URL:-}" ] && [ "${DEMO_DATABASE_URL}" = "${DATABASE_URL}" ]; then
  fail "DEMO_DATABASE_URL points at DATABASE_URL. The demo routes write to their database; refusing to start with them sharing one."
fi

# Only the web server needs a public origin; migrations and one-off commands do
# not.
case "$*" in
  *next*start*|*next*:*start*)
    if [ -z "${APP_BASE_URL:-}" ]; then
      fail "APP_BASE_URL is not set. It is the public origin used in QR codes, e.g. https://doors.your-domain.org"
    fi

    case "${APP_BASE_URL}" in
      https://*) : ;;
      http://localhost*|http://127.0.0.1*) : ;;
      *)
        warn "APP_BASE_URL is not https ($APP_BASE_URL). Session cookies are Secure in production, so sign-in will fail until a TLS origin is used."
        ;;
    esac

    if [ -z "${ENTRA_CLIENT_ID:-}" ] || [ -z "${ENTRA_CLIENT_SECRET:-}" ] || [ -z "${ENTRA_TENANT_ID:-}" ]; then
      warn "Entra ID is not fully configured (ENTRA_CLIENT_ID / ENTRA_CLIENT_SECRET / ENTRA_TENANT_ID). Sign-in will offer no working provider."
    fi
    ;;
  *)
    echo "preflight: database configuration ok (non-server command)"
    ;;
esac

exec "$@"
