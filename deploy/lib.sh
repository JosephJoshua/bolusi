# Shared by the deploy scripts (docs/production.md). Sourced, never run.
set -euo pipefail

APP_DIR=/srv/bolusi/app
ETC_DIR=/etc/bolusi
KEY_DIR=/var/lib/bolusi/system-keys
DB_NAME=bolusi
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

# One value from a KEY=VALUE env file, empty when unset.
env_value() {
  sed -n "s/^$1=//p" "$2" | tail -n 1
}
