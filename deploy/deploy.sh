#!/usr/bin/env bash
# Deploys a git ref of JosephJoshua/bolusi (docs/production.md "Deploy"):
#   deploy.sh <tag, branch or commit> [--build-only]
# Builds the server and the customer web page, backs up, migrates, installs the units and the
# Caddyfile from this checkout, restarts the server and waits until it answers. --build-only
# stops after the build (a fresh host restoring a backup needs the tools before the database).
. "$(dirname "$0")/lib.sh"
require_root
ref=${1:?usage: deploy.sh <git ref> [--build-only]}

as_app() {
  (cd "$APP_DIR" && runuser -u "$APP_USER" -- env HOME=/var/lib/bolusi COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    ELECTRON_SKIP_BINARY_DOWNLOAD=1 "$@")
}

echo "== fetching $ref"
as_app git fetch --quiet --tags --force origin
commit=$(as_app git rev-parse --verify "origin/$ref^{commit}" 2>/dev/null ||
  as_app git rev-parse --verify "$ref^{commit}") || die "no such ref: $ref"
as_app git checkout --quiet --detach "$commit"

echo "== installing and building $(as_app git log -1 --format='%h %s')"
# Only what the server, its migrations and the web page need: no phone or PC app dependencies.
as_app pnpm install --frozen-lockfile --config.engine-strict=false \
  --filter bolusi --filter '@bolusi/server...' --filter '@bolusi/db-server...' --filter '@bolusi/web...'
as_app pnpm exec tsc -b apps/server/tsconfig.build.json packages/ui-web/tsconfig.build.json
as_app pnpm --filter @bolusi/web build
if [ "${2:-}" = --build-only ]; then
  echo "built $(as_app git log -1 --format='%h %s')"
  exit 0
fi

tables=$(psql_value "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
if [ "$tables" != 0 ] && [ -s "$ETC_DIR/backup.env" ] && grep -q '^BACKUP_S3_BUCKET=.' "$ETC_DIR/backup.env"; then
  echo "== backing up before migrating"
  systemctl start bolusi-backup.service
fi

echo "== migrating"
(cd "$APP_DIR/packages/db-server" &&
  runuser -u postgres -- env DATABASE_URL="postgresql://postgres@/$DB_NAME?host=/var/run/postgresql" \
    ./node_modules/.bin/kysely migrate latest)

# The server's own login (bolusi_app exists once the first migration ran): a password is set and
# DATABASE_URL written the first time only.
if [ -z "$(env_value DATABASE_URL "$ETC_DIR/server.env")" ]; then
  password=$(openssl rand -hex 24)
  psql_value "ALTER ROLE bolusi_app PASSWORD '$password'" > /dev/null
  sed -i "s#^DATABASE_URL=.*#DATABASE_URL=postgres://bolusi_app:$password@127.0.0.1:5432/$DB_NAME#" "$ETC_DIR/server.env"
  grep -q '^DATABASE_URL=.' "$ETC_DIR/server.env" || die "server.env has no DATABASE_URL line"
fi

echo "== installing units and the Caddyfile"
install -m 0644 "$APP_DIR"/deploy/systemd/* /etc/systemd/system/
install -m 0644 "$APP_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --quiet bolusi-server.service bolusi-backup.timer bolusi-restore-drill.timer
systemctl start bolusi-backup.timer bolusi-restore-drill.timer
systemctl reload-or-restart caddy

echo "== restarting the server"
systemctl restart bolusi-server.service
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 -o /dev/null http://127.0.0.1:3000/v1/public/health; then
    echo "deployed $(as_app git log -1 --format='%h %s')"
    exit 0
  fi
  sleep 1
done
journalctl -u bolusi-server.service -n 40 --no-pager
die "the server did not answer within 60 s"
