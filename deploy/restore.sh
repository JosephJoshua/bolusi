#!/usr/bin/env bash
# Restores a backup (docs/production.md "Backups").
#   restore.sh drill    the newest nightly archive into a scratch database, checked against its
#                       manifest, and the history up to this minute into a scratch server, checked
#                       against the live database; both are then dropped. Fails when the newest
#                       archive is over 26 hours old. Weekly from bolusi-restore-drill.timer.
#   restore.sh latest   disaster recovery onto a fresh host after setup-host.sh and
#                       `deploy.sh <ref> --build-only`: the database (which must be empty) up to
#                       the last change that reached the bucket, server.env and the system keys.
#                       Then run deploy.sh <ref>.
#   restore.sh <key>    the same from one nightly archive, without the changes after it.
. "$(dirname "$0")/lib.sh"
require_root
mode=${1:?usage: restore.sh drill | latest | <key>}
[ -f "$APP_DIR/apps/server/dist/cli/backup-store.js" ] || die "build first: deploy.sh <ref> --build-only"
load_backup_env

work=$(mktemp -d /var/tmp/bolusi-restore.XXXXXX)
DRILL_DB=bolusi_drill
DRILL_DATA=/var/lib/postgresql/bolusi-drill
PG_BIN=/usr/lib/postgresql/16/bin
cleanup() {
  rm -rf "$work"
  if [ "$mode" = drill ]; then
    as_postgres dropdb --if-exists "$DRILL_DB" || true
    [ ! -e "$DRILL_DATA/postmaster.pid" ] || as_postgres "$PG_BIN/pg_ctl" -D "$DRILL_DATA" -m immediate stop
    rm -rf "$DRILL_DATA"
  fi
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

# The history replayed to its last change in a second server, reachable only by its own socket.
drill_history() {
  local live got
  live=$(psql_value 'SELECT count(*) FROM operations')
  # Sends the change file being written now and waits until the bucket has it.
  pgbackrest_run check
  rm -rf "$DRILL_DATA"
  install -d -m 0700 -o postgres -g postgres "$DRILL_DATA"
  # Never sends its own changes to the bucket.
  pgbackrest_run --pg1-path="$DRILL_DATA" --archive-mode=off restore
  cat > "$DRILL_DATA/postgresql.conf" <<EOF
include '/etc/postgresql/16/main/conf.d/bolusi.conf'
archive_mode = off
listen_addresses = ''
unix_socket_directories = '$DRILL_DATA'
shared_buffers = 128MB
EOF
  echo 'local all postgres peer' > "$DRILL_DATA/pg_hba.conf"
  : > "$DRILL_DATA/pg_ident.conf"
  chown postgres: "$DRILL_DATA"/*.conf
  as_postgres "$PG_BIN/pg_ctl" -D "$DRILL_DATA" -l "$DRILL_DATA/drill.log" -t 3600 -w start > /dev/null
  wait_replayed "$DRILL_DATA"
  got=$(as_postgres psql -XAtq -h "$DRILL_DATA" -d "$DB_NAME" -c 'SELECT count(*) FROM operations')
  [ "$got" -ge "$live" ] || die "the history restored $got operations, the live database had $live"
  echo "history up to this minute: $got operations"
}

# Until the server on socket <dir> (the main one without it) has replayed the last change.
wait_replayed() {
  local at=()
  [ -z "${1:-}" ] || at=(-h "$1")
  for _ in $(seq 1 3600); do
    [ "$(as_postgres psql -XAtq "${at[@]}" -d "$DB_NAME" -c 'SELECT pg_is_in_recovery()' 2>/dev/null)" != f ] || return 0
    sleep 1
  done
  die "the changes are still being replayed after an hour; see /var/log/postgresql"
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
  history=$(drill_history)
  summary="$key restored: $(tr '\n' ' ' < "$work/b/manifest")system keys $keys, ${age_h}h old; $history"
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
if [ "$mode" = latest ]; then
  write_pgbackrest_conf
  has_history || die "the bucket holds no history; restore the nightly archive: restore.sh $key"
  # The cluster's own unit: postgresql.service returns before it has stopped.
  systemctl stop postgresql@16-main
  # Over the new host's empty database, up to the last change the bucket has.
  pgbackrest_run --delta restore
  systemctl start postgresql@16-main
  wait_replayed
  upto=$(psql_value "SELECT to_char(to_timestamp(max(received_at) / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS') FROM operations")
  restored="every change up to $upto UTC"
else
  # Roles (bolusi_app and friends, with their passwords) first; the ones that exist already say so.
  as_postgres psql -Xq -d postgres < "$work/b/globals.sql" 2>&1 | grep -v 'already exists' || true
  as_postgres pg_restore --exit-on-error -d "$DB_NAME" < "$work/b/db.dump"
  restored="$key: $(tr '\n' ' ' < "$work/b/manifest")"
fi
install -m 0640 -o root -g "$APP_USER" "$work/b/server.env" "$ETC_DIR/server.env"
cp -a "$work/b/system-keys/." "$KEY_DIR/"
chown -R "$APP_USER:" "$KEY_DIR"
find "$KEY_DIR" -type f -exec chmod 0600 {} +
touch "$RESTORED_MARK"
echo "restored $restored"
echo "next: deploy.sh <the git ref that was live>"
