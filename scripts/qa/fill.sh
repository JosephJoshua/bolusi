#!/bin/bash
# fill.sh "<EditText desc regex>" "<text with %s>" : focus field (fresh dump), select all, replace, hide kb
source ~/qa-helpers/env.sh >/dev/null; cd - >/dev/null
export PATH=$HOME/Android/Sdk/platform-tools:$PATH
adb exec-out screencap -p > /tmp/qa-x.png
xy=$(python3 $H/qa-ui.py dump | grep -E "EditText.*$1" | head -1 | cut -d" " -f1 | tr , " ")
[ -z "$xy" ] && { echo "NOFIELD $1"; exit 1; }
adb shell input tap $xy; sleep 1
adb shell input keycombination 113 29; sleep 0.3; adb shell input keyevent 67
[ -n "$2" ] && adb shell input text "$2"
sleep 0.5
adb shell dumpsys input_method | grep -q "mInputShown=true" && adb shell input keyevent 111
sleep 1
