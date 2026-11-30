#!/bin/bash
# capture.sh <run> <name> [dump regex] : one capture of the current screen into
# ~/bolusi-qa/qa-artifacts/vps-android/<run>/: <name>.png (full size, for the record and for reviewers),
# preview/<name>.jpg (half size, quick to copy and look at) and dumps/<name>.txt (the uiautomator dump
# with bounds and testIDs, filtered by the regex when given). Prints the dump.
# Bounds are px: at 360 dp (display.sh phone360) 3 px = 1 dp.
source ~/qa-helpers/env.sh >/dev/null
D=$QA_REPO/qa-artifacts/vps-android/$1; N=$2; mkdir -p $D/preview $D/dumps
adb exec-out screencap -p > /tmp/qa-x.png; sleep 1   # the first dump after a change can be stale
adb exec-out screencap -p > $D/$N.png
ffmpeg -loglevel error -y -i $D/$N.png -vf scale=iw/2:-1 -q:v 4 $D/preview/$N.jpg
python3 $H/ui2.py dump "${3:-.}" | grep -v "id= | '' ''" | cut -c1-200 | tee $D/dumps/$N.txt
