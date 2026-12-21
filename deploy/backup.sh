#!/usr/bin/env bash
# Encrypted off-site backup (docs/production.md "Backups"). Daily from bolusi-backup.timer, and
# before every migration from deploy.sh. One archive holds everything a new host needs besides
# the passphrase and the bucket keys: the database, its roles, server.env and the system keys.
# Then the copy that the minute-by-minute history is replayed onto: full once a week, and only what
# changed since on the other days.
. "$(dirname "$0")/lib.sh"
require_root
load_backup_env

work=$(mktemp -d /var/tmp/bolusi-backup.XXXXXX)
trap 'rm -rf "$work"' EXIT
mkdir "$work/b"
stamp=$(date -u +%Y-%m-%dT%H%M%SZ)
key="db/$stamp.tar.gpg"

# Counted before the dump, so the drill can check that the restore holds at least this much.
{
  echo "tenants $(psql_value 'SELECT count(*) FROM tenants')"
  echo "operations $(psql_value 'SELECT count(*) FROM operations')"
  echo "migrations $(psql_value 'SELECT count(*) FROM kysely_migration')"
} > "$work/b/manifest"
as_postgres pg_dumpall --globals-only > "$work/b/globals.sql"
as_postgres pg_dump --format=custom "$DB_NAME" > "$work/b/db.dump"
cp "$ETC_DIR/server.env" "$work/b/server.env"
cp -a "$KEY_DIR" "$work/b/system-keys"

tar -C "$work/b" -cf - . |
  gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$BACKUP_PASSPHRASE_FILE" \
    --symmetric --cipher-algo AES256 -o "$work/backup.tar.gpg"
backup_store put "$work/backup.tar.gpg" "$key"
backup_store prune db/
echo "backed up $key ($(du -h "$work/backup.tar.gpg" | cut -f1)): $(tr '\n' ' ' < "$work/b/manifest")"

full_at=$(pgbackrest_run info --output=json |
  node -e 'const at = JSON.parse(require("fs").readFileSync(0, "utf8")).flatMap((s) => s.backup)
    .filter((b) => b.type === "full").map((b) => b.timestamp.stop); console.log(Math.max(0, ...at))')
type=incr
[ $(($(date -u +%s) - full_at)) -lt $((6 * 86400 + 43200)) ] || type=full
pgbackrest_run --type="$type" backup
echo "history: $type copy made"
