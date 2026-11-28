#!/bin/bash
# pin.sh <digits> : wait for the keypad, then tap PIN digits located from the dump; exit 1 if no keypad
source ~/qa-helpers/env.sh >/dev/null; cd - >/dev/null
for i in $(seq 10); do
  d=$(python3 $H/qa-ui.py dump)
  echo "$d" | grep -qE "Button cl=true en=true \| '' '1'$" && break
  sleep 1; d=""
done
[ -z "$d" ] && { echo "pin.sh: no keypad on screen" >&2; exit 1; }
for k in $(echo "$1" | grep -o .); do
  xy=$(echo "$d" | grep -E "Button cl=true en=true \| '' '$k'$" | head -1 | cut -d" " -f1 | tr , " ")
  adb shell input tap $xy
done
