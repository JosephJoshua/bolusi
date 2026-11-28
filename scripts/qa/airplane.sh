#!/bin/bash
# airplane.sh on|off : take the emulator offline / back online.
source ~/qa-helpers/env.sh >/dev/null
[ "$1" = on ] && adb shell cmd connectivity airplane-mode enable || adb shell cmd connectivity airplane-mode disable
