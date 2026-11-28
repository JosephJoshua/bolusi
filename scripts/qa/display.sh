#!/bin/bash
# display.sh phone360 | phone360-big | tablet | reset : set the emulator viewport.
#   phone360     1080x2400 at density 480 = 360 dp wide, font_scale 1.0
#   phone360-big same, font_scale 1.3
#   tablet       2560x1600 landscape at density 320 (relaunch the app after)
#   reset        physical size/density, font 1.0, rotation free
source ~/qa-helpers/env.sh >/dev/null
case "$1" in
  phone360) adb shell wm size reset; adb shell wm density 480; adb shell settings put system font_scale 1.0;;
  phone360-big) adb shell wm size reset; adb shell wm density 480; adb shell settings put system font_scale 1.3;;
  tablet) adb shell wm size 2560x1600; adb shell wm density 320;;   # landscape; relaunch the app after
  reset) adb shell wm size reset; adb shell wm density reset; adb shell settings put system font_scale 1.0; adb shell wm user-rotation free;;
  *) echo "usage: display.sh phone360|phone360-big|tablet|reset"; exit 1;;
esac
adb shell wm size; adb shell wm density; adb shell settings get system font_scale
