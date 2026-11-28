#!/bin/bash
# tapd.sh "<regex>" [wait] : fresh screencap + dump, tap first match (retries 3x), sleep wait (default 3)
source ~/qa-helpers/env.sh >/dev/null; cd - >/dev/null
export PATH=$HOME/Android/Sdk/platform-tools:$PATH
for k in 1 2 3; do
  adb exec-out screencap -p > /tmp/qa-x.png
  xy=$(python3 $H/qa-ui.py dump | grep -E "$1" | head -1 | cut -d" " -f1 | tr , " ")
  [ -n "$xy" ] && break; sleep 2
done
if [ -z "$xy" ]; then echo "NOTFOUND $1"; exit 1; fi
adb shell input tap $xy; echo "tap $xy"; sleep ${2:-3}
