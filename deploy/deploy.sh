#!/usr/bin/env bash
# Deploys a git ref of JosephJoshua/bolusi (docs/production.md "Deploy"):
#   deploy.sh <tag, branch or commit> [--build-only]
# Builds the server, the customer web page and the back office, backs up, migrates, installs the units and the
# Caddyfile from this checkout, restarts the server and waits until it answers. --build-only
# stops after the build (a fresh host restoring a backup needs the tools before the database).
. "$(dirname "$0")/lib.sh"
require_root
ref=${1:?usage: deploy.sh <git ref> [--build-only]}

# Builds run as root in the root-owned checkout, with root's own caches: nothing the server user
# can write ever ends up in code root runs.
as_app() {
  (cd "$APP_DIR" && env HOME=/root "$@")
}

# The deployed commit's own scripts do the rest, so a fix in them counts from its first deploy.
if [ -z "${BOLUSI_DEPLOY_COMMIT:-}" ]; then
  echo "== fetching $ref"
  as_app git fetch --quiet --tags --force origin
  commit=$(as_app git rev-parse --verify "origin/$ref^{commit}" 2>/dev/null ||
    as_app git rev-parse --verify "$ref^{commit}") || die "no such ref: $ref"
  as_app git checkout --quiet --detach "$commit"
  BOLUSI_DEPLOY_COMMIT=$commit exec "$APP_DIR/deploy/deploy.sh" "$@"
fi

echo "== installing and building $(as_app git log -1 --format='%h %s')"
as_app deploy/build.sh
if [ "${2:-}" = --build-only ]; then
  echo "built $(as_app git log -1 --format='%h %s')"
  exit 0
fi

echo "== installing units and the Caddyfile"
install -m 0644 "$APP_DIR"/deploy/systemd/* /etc/systemd/system/
install -m 0644 "$APP_DIR/deploy/Caddyfile" /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --quiet bolusi-server.service bolusi-backup.timer \
  bolusi-history-check.timer bolusi-restore-drill.timer
systemctl start bolusi-backup.timer bolusi-history-check.timer bolusi-restore-drill.timer
systemctl reload-or-restart caddy

# The bucket takes every change from here on. One restored from a nightly archive starts a history of
# its own there; any other database the bucket does not know must not take the old one's place.
if grep -q '^BACKUP_S3_BUCKET=.' "$ETC_DIR/backup.env" 2>/dev/null; then
  load_backup_env
  write_pgbackrest_conf
  if [ -e "$RESTORED_MARK" ]; then
    pgbackrest_run stanza-create 2>/dev/null || pgbackrest_run stanza-upgrade
  else
    pgbackrest_run stanza-create ||
      die "cannot keep this database's changes in the backup bucket. If it holds another server's backups, restore them first (restore.sh latest) or name an empty bucket"
  fi
fi

tables=$(psql_value "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
if [ "$tables" != 0 ]; then
  grep -q '^BACKUP_S3_BUCKET=.' "$ETC_DIR/backup.env" 2>/dev/null ||
    die "no backup bucket in $ETC_DIR/backup.env: refusing to migrate a database without a backup"
  echo "== backing up before migrating"
  systemctl start bolusi-backup.service
fi

echo "== migrating"
(cd "$APP_DIR/packages/db-server" &&
  runuser -u postgres -- env DATABASE_URL="postgresql://postgres@/$DB_NAME?host=/var/run/postgresql" \
    ./node_modules/.bin/kysely migrate latest)

# Devices synced past the end of the backup: the server tells them what to send again
# (docs/architecture.md "A restored server").
if [ -e "$RESTORED_MARK" ]; then
  echo "== marking the log as restored"
  psql_value "SELECT record_log_restore($(date -u +%s%3N))" > /dev/null
  rm "$RESTORED_MARK"
fi

# The server's own login (bolusi_app exists once the first migration ran): a password is set and
# DATABASE_URL written the first time only.
if [ -z "$(env_value DATABASE_URL "$ETC_DIR/server.env")" ]; then
  password=$(openssl rand -hex 24)
  # On stdin, so the password never shows in the process list.
  echo "ALTER ROLE bolusi_app PASSWORD '$password'" | as_postgres psql -Xq -v ON_ERROR_STOP=1 -d "$DB_NAME"
  sed -i "s#^DATABASE_URL=.*#DATABASE_URL=postgres://bolusi_app:$password@127.0.0.1:5432/$DB_NAME#" "$ETC_DIR/server.env"
  grep -q '^DATABASE_URL=.' "$ETC_DIR/server.env" || die "server.env has no DATABASE_URL line"
fi

echo "== restarting the server"
systemctl restart bolusi-server.service
for _ in $(seq 1 60); do
  if curl -fsS --max-time 2 -o /dev/null http://127.0.0.1:3000/v1/public/health; then
    echo "deployed $(as_app git log -1 --format='%h %s')"
    if [ ! -e "$PGBACKREST_CONF" ]; then
      echo "warning: $ETC_DIR/backup.env names no bucket, so nothing is backed up yet" >&2
    elif ! has_history; then
      echo "== first copy for the minute-by-minute history"
      systemctl start bolusi-backup.service
    fi
    exit 0
  fi
  sleep 1
done
journalctl -u bolusi-server.service -n 40 --no-pager
die "the server did not answer within 60 s"
