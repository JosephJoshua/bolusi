#!/usr/bin/env bash
# Fails, and so alerts, when the changes of the last 15 minutes are not reaching the backup bucket
# (docs/production.md "Backups"). Hourly from bolusi-history-check.timer.
. "$(dirname "$0")/lib.sh"
require_root
[ -e "$PGBACKREST_CONF" ] || die "$ETC_DIR/backup.env names no bucket: nothing is backed up"
late=$(psql_value "SELECT format('%s files of changes wait, the last one sent at %s: %s',
    (SELECT count(*) FROM pg_ls_archive_statusdir() WHERE name LIKE '%.ready'),
    COALESCE(last_archived_time::text, 'never'), last_failed_wal)
  FROM pg_stat_archiver
  WHERE last_failed_time > COALESCE(last_archived_time, '-infinity')
    AND now() - COALESCE(last_archived_time, stats_reset) > interval '15 minutes'")
[ -z "$late" ] || die "the bucket does not take the latest changes ($late)"
