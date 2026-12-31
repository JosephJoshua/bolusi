#!/usr/bin/env bash
# Runs a server CLI as the server user, with server.env, from the system key directory, so
# provision-tenant writes the new business's key where the server reads it:
#   run.sh provision-tenant --tenant-name "..." --store-name "..." --owner-name "..." --owner-login ...
#   run.sh import-old-repairs <file> ...   (docs/production.md, "Old servisan")
#   run.sh load-phone-catalog <file>   (needs the owner URL; see docs/development.md)
. "$(dirname "$0")/lib.sh"
require_root
cli=${1:?usage: run.sh <cli name> [args]}
shift
script="$APP_DIR/apps/server/dist/cli/$cli.js"
[ -f "$script" ] || die "no such CLI: $cli"
cd "$KEY_DIR"
runuser -u "$APP_USER" -- bash -c 'set -a; . "$0"; set +a; exec node "$@"' \
  "$ETC_DIR/server.env" "$script" "$@"
# A new business has a key of its own, which only the nightly archive holds.
if [ "$cli" = provision-tenant ]; then systemctl start --no-block bolusi-backup.service || true; fi
