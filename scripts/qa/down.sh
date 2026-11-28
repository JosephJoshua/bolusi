#!/bin/bash
# down.sh : reset the emulator display, stop lane + emulator, release ~/.bolusi-qa.lock.
source ~/qa-helpers/env.sh
adb shell settings put system font_scale 1.0 2>/dev/null; adb shell wm size reset 2>/dev/null; adb shell wm density reset 2>/dev/null
adb shell wm user-rotation free 2>/dev/null
node scripts/qa-mobile.mjs down
ls -d ~/.bolusi-qa.lock 2>/dev/null && echo "lock still held" || echo "lock released"
