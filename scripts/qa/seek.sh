#!/bin/bash
# seek.sh "<regex>" [tap] : scroll the page until an element matching the regex sits between y 380 and SEEK_MAX (1960)
# (clear of the header and the fixed footer); print its line, and tap it when asked.
source ~/qa-helpers/env.sh >/dev/null
for dir in up down; do
  for k in 1 2 3 4 5 6 7 8; do
    adb exec-out screencap -p > /tmp/qa-x.png
    line=$(python3 $H/qa-ui.py dump | grep -E "$1" | head -1)
    if [ -n "$line" ]; then
      y=$(echo "$line" | cut -d" " -f1 | cut -d, -f2)
      if [ $y -ge 380 ] && [ $y -le ${SEEK_MAX:-1960} ]; then
        echo "$line" | cut -c1-140
        [ "$2" = tap ] && adb shell input tap $(echo "$line" | cut -d" " -f1 | tr , " ") && sleep 3
        exit 0
      fi
      [ $y -lt 380 ] && adb shell input swipe 540 900 540 1300 400 || adb shell input swipe 540 1500 540 1100 400
    else
      [ $dir = up ] && adb shell input swipe 540 1500 540 700 400 || adb shell input swipe 540 700 540 1500 400
    fi
    sleep 1.5
  done
done
echo "NOTFOUND $1"; exit 1
