# Shared by the deploy scripts (docs/production.md). Sourced, never run.
set -euo pipefail
shopt -s inherit_errexit

APP_DIR=/srv/bolusi/app
ETC_DIR=/etc/bolusi
KEY_DIR=/var/lib/bolusi/system-keys
DB_NAME=bolusi
PG_DATA=/var/lib/postgresql/16/main
APP_USER=bolusi
# Left by restore.sh until deploy.sh has told the restored database that it is one.
RESTORED_MARK=/srv/bolusi/restored

die() {
  echo "error: $*" >&2
  exit 1
}

require_root() {
  [ "$(id -u)" = 0 ] || die "run as root (sudo $0)"
}

# Postgres as its superuser over the local socket (peer auth): migrations, dumps, restores. A clean
# environment, so the bucket keys in ours never reach the postgres user's processes.
as_postgres() {
  (cd / && runuser -u postgres -- env -i PATH=/usr/bin:/bin LANG=C.UTF-8 "$@")
}

psql_value() {
  as_postgres psql -XAtq -v ON_ERROR_STOP=1 -d "${2:-$DB_NAME}" -c "$1"
}

# The off-site bucket CLI (apps/server/src/cli/backup-store.ts); needs BACKUP_S3_* in the env.
backup_store() {
  node "$APP_DIR/apps/server/dist/cli/backup-store.js" "$@"
}

# BACKUP_S3_* and BACKUP_PASSPHRASE_FILE, for backup.sh and restore.sh.
load_backup_env() {
  [ -r "$ETC_DIR/backup.env" ] || die "$ETC_DIR/backup.env is missing"
  set -a
  . "$ETC_DIR/backup.env"
  set +a
  [ -s "${BACKUP_PASSPHRASE_FILE:-}" ] || die "BACKUP_PASSPHRASE_FILE in $ETC_DIR/backup.env names no passphrase"
}

# pgBackRest keeps every change of the database in the backup bucket, about a minute behind
# (docs/production.md "Backups"). Run as postgres, which reads the log files it sends.
STANZA=bolusi
PGBACKREST_CONF=/etc/pgbackrest/pgbackrest.conf
pgbackrest_run() {
  as_postgres pgbackrest --stanza="$STANZA" "$@"
}

# Its configuration, from backup.env and the passphrase: written again at every deploy and restore.
write_pgbackrest_conf() {
  install -d -m 0750 -o root -g postgres "$(dirname "$PGBACKREST_CONF")"
  (umask 077 && sed 's/^    //' > "$PGBACKREST_CONF.new") <<EOF
    [global]
    repo1-type=s3
    repo1-path=/pgbackrest
    repo1-s3-uri-style=path
    repo1-s3-endpoint=${BACKUP_S3_ENDPOINT#https://}
    repo1-s3-region=$BACKUP_S3_REGION
    repo1-s3-bucket=$BACKUP_S3_BUCKET
    repo1-s3-key=$BACKUP_S3_ACCESS_KEY_ID
    repo1-s3-key-secret=$BACKUP_S3_SECRET_ACCESS_KEY
    repo1-cipher-type=aes-256-cbc
    repo1-cipher-pass=$(cat "$BACKUP_PASSPHRASE_FILE")
    # The database is thousands of small files: sent one by one, a copy takes minutes.
    repo1-bundle=y
    # Two weekly full backups and every change since the older one.
    repo1-retention-full=2
    compress-type=zst
    start-fast=y
    # With the bucket out of reach for long, the shop's disk comes first: the unsent changes are
    # dropped and the next nightly backup starts the history again.
    archive-push-queue-max=8GiB
    log-level-console=warn
    log-level-file=off

    [$STANZA]
    pg1-path=$PG_DATA
EOF
  chown root:postgres "$PGBACKREST_CONF.new"
  chmod 0640 "$PGBACKREST_CONF.new"
  mv "$PGBACKREST_CONF.new" "$PGBACKREST_CONF"
}

# Whether the bucket holds a full copy to replay the changes onto.
has_history() {
  pgbackrest_run info --output=json | grep -q '"type":"full"'
}

# One value from a KEY=VALUE env file, empty when unset.
env_value() {
  sed -n "s/^$1=//p" "$2" | tail -n 1
}
