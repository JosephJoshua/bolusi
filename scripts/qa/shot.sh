#!/bin/bash
# shot.sh <run> <name> : screenshot to ~/bolusi-qa/qa-artifacts/vps-android/<run>/<name>.png and print a
# compact dump (uiautomator sometimes returns the previous screen: run it twice if it looks stale).
source ~/qa-helpers/env.sh >/dev/null
D=$QA_REPO/qa-artifacts/vps-android/$1; mkdir -p $D
adb exec-out screencap -p > $D/$2.png
python3 $H/qa-ui.py dump | grep -vE "\\\\U000" | cut -c1-140
