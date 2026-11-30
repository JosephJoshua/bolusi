#!/bin/bash
# t.sh <testID or part of it> [n] [wait] : tap the n-th element whose testID (uiautomator resource-id) matches, then wait (default 2 s)
source ~/qa-helpers/env.sh >/dev/null
adb exec-out screencap -p > /tmp/qa-x.png
python3 $H/ui2.py tapid "$1" ${2:-0}; sleep ${3:-2}
