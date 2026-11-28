#!/bin/bash
# open-servisan.sh <number|customer> : from anywhere in the app, back to the board, search, open it.
source ~/qa-helpers/env.sh >/dev/null
for k in 1 2 3 4; do adb exec-out screencap -p > /tmp/qa-x.png; python3 $H/qa-ui.py dump | grep -qE "Servisan baru|Menu akun" && break
  adb shell input keyevent 4; sleep 2; python3 $H/qa-ui.py dump | grep -q "Keluar tanpa" && bash $H/tapd.sh "Button.*.Keluar.$" 2 >/dev/null; done
bash $H/tapd.sh "Button.*Hapus pencarian" 1 >/dev/null 2>&1
bash $H/fill.sh "Cari" "$1"; sleep 2
bash $H/tapd.sh "Button .*$1" 3 >/dev/null || echo "NOTFOUND $1"
