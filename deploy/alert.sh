#!/usr/bin/env bash
# Sends one alert to ALERT_URL (the server's own error alerts go to the same place).
#   alert.sh <title> [body] [priority]
# systemd runs it through bolusi-alert@.service when a unit fails, with the unit's last log lines.
. "$(dirname "$0")/lib.sh"

title=$1
body=${2:-}
priority=${3:-high}
url=${ALERT_URL:-$(env_value ALERT_URL "$ETC_DIR/server.env" 2>/dev/null || true)}
if [ -z "$url" ]; then
  echo "ALERT_URL is not set; alert not sent: $title" >&2
  exit 0
fi
# The body goes on stdin: given as an argument, curl would read a body starting with @ as a file.
printf '%s' "${body:-$title}" | curl -fsS --max-time 15 -o /dev/null \
  -H "Title: Bolusi $(hostname): $title" -H "Priority: $priority" \
  --data-binary @- "$url"
