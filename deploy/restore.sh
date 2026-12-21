#!/usr/bin/env bash
# Restores a backup (docs/production.md "Backups").
#   restore.sh drill    the newest backup into a scratch database, checked against its manifest,
#                       then dropped; fails when the newest backup is over 26 hours old.
#                       Weekly from bolusi-restore-drill.timer.
#   restore.sh latest | <key>
#                       disaster recovery onto a fresh host after setup-host.sh and
#                       `deploy.sh <ref> --build-only`: the database (which must be empty),
#                       server.env and the system keys. Then run deploy.sh <ref>.
. "$(dirname "$0")/lib.sh"
require_root
mode=${1:?usage: restore.sh drill | latest | <key>}
[ -f "$APP_DIR/apps/server/dist/cli/backup-store.js" ] || die "build first: deploy.sh <ref> --build-only"
load_backup_env

work=$(mktemp -d /var/tmp/bolusi-restore.XXXXXX)
DRILL_DB=bolusi_drill
cleanup() {
  rm -rf "$work"
  if [ "$mode" = drill ]; then as_postgres dropdb --if-exists "$DRILL_DB" || true; fi
}
trap cleanup EXIT

# Downloads, decrypts and unpacks <key> into $work/b (readable by postgres for pg_restore).
fetch() {
  backup_store get "$1" "$work/backup.tar.gpg"
  mkdir "$work/b"
  gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$BACKUP_PASSPHRASE_FILE" \
    --decrypt -o "$work/backup.tar" "$work/backup.tar.gpg" ||
    die "$1 does not open with $BACKUP_PASSPHRASE_FILE"
  rm "$work/backup.tar.gpg"
  tar -C "$work/b" -xf "$work/backup.tar"
  rm "$work/backup.tar"
  for part in manifest globals.sql db.dump server.env system-keys; do
    [ -e "$work/b/$part" ] || die "$1 has no $part"
  done
}

manifest() {
  sed -n "s/^$1 //p" "$work/b/manifest"
}

if [ "$mode" = drill ]; then
  key=$(backup_store latest db/)
  taken=$(echo "$key" | sed -E 's#^db/([0-9-]+)T([0-9]{2})([0-9]{2})([0-9]{2})Z.*#\1 \2:\3:\4 UTC#')
  age_h=$(( ($(date -u +%s) - $(date -u -d "$taken" +%s)) / 3600 ))
  [ "$age_h" -le 26 ] || die "the newest backup, $key, is $age_h hours old"
  fetch "$key"
  as_postgres dropdb --if-exists "$DRILL_DB"
  as_postgres createdb "$DRILL_DB"
  as_postgres pg_restore --exit-on-error --no-owner --role=postgres -d "$DRILL_DB" < "$work/b/db.dump"
  for table in tenants operations kysely_migration; do
    name=$table
    [ "$table" = kysely_migration ] && name=migrations
    want=$(manifest "$name")
    got=$(psql_value "SELECT count(*) FROM $table" "$DRILL_DB")
    [ "$got" -ge "$want" ] || die "$key restored $got $name, the manifest says $want"
  done
  live=$(psql_value 'SELECT count(*) FROM kysely_migration')
  [ "$(manifest migrations)" -le "$live" ] || die "$key has more migrations than the live database"
  keys=$(find "$work/b/system-keys" -name 'system-device-*.key' | wc -l)
  [ "$keys" -ge 1 ] || [ "$(manifest tenants)" = 0 ] || die "$key holds no system keys"
  summary="$key restored: $(tr '\n' ' ' < "$work/b/manifest")system keys $keys, ${age_h}h old"
  echo "$summary"
  "$(dirname "$0")/alert.sh" "restore drill passed" "$summary" low || true
  exit 0
fi

key=$mode
[ "$key" = latest ] && key=$(backup_store latest db/)
tables=$(psql_value "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
[ "$tables" = 0 ] || die "database $DB_NAME is not empty ($tables tables); restore only onto a fresh host"
[ -z "$(ls -A "$KEY_DIR")" ] || die "$KEY_DIR is not empty"
fetch "$key"
# Roles (bolusi_app and friends, with their passwords) first; the ones that exist already say so.
as_postgres psql -Xq -d postgres < "$work/b/globals.sql" 2>&1 | grep -v 'already exists' || true
as_postgres pg_restore --exit-on-error -d "$DB_NAME" < "$work/b/db.dump"
install -m 0640 -o root -g "$APP_USER" "$work/b/server.env" "$ETC_DIR/server.env"
cp -a "$work/b/system-keys/." "$KEY_DIR/"
chown -R "$APP_USER:" "$KEY_DIR"
find "$KEY_DIR" -type f -exec chmod 0600 {} +
touch "$RESTORED_MARK"
echo "restored $key: $(tr '\n' ' ' < "$work/b/manifest")"
echo "next: deploy.sh <the git ref that was live>"
