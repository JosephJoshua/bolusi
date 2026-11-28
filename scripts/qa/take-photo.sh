#!/bin/bash
# take-photo.sh "<photo slot button regex>" : tap a photo slot, shoot with the in-app camera, use it.
# The emulator camera gives a black still; grant CAMERA first on a fresh install.
source ~/qa-helpers/env.sh >/dev/null
xy=$(python3 $H/qa-ui.py dump | grep -E "Button.*$1" | head -1 | cut -d" " -f1 | tr , " "); adb shell input tap $xy; sleep 4
for i in $(seq 12); do
  d=$(python3 $H/qa-ui.py dump)
  if echo "$d" | grep -q "While using the app"; then python3 $H/qa-ui.py tap "While using" >/dev/null
  elif echo "$d" | grep -qi "Pakai Foto Ini"; then xy=$(echo "$d" | grep -iE "Button.*Pakai Foto Ini" | head -1 | cut -d" " -f1 | tr , " "); adb shell input tap $xy; sleep 3; echo shot; exit 0
  elif echo "$d" | grep -qi "Button cl=true en=true | .. .Ambil Foto."; then xy=$(echo "$d" | grep -iE "Button cl=true en=true \| .. .Ambil Foto." | head -1 | cut -d" " -f1 | tr , " "); adb shell input tap $xy
  fi; sleep 3
done; echo "shot FAILED"; exit 1
