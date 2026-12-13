#!/usr/bin/env bash
# bolusi-alert@<unit>.service: tells ALERT_URL that <unit> failed, with its last log lines.
. "$(dirname "$0")/lib.sh"

unit=$1
"$(dirname "$0")/alert.sh" "$unit failed" "$(journalctl -u "$unit" -n 20 --no-pager -o cat 2>&1 | tail -c 1800)"
