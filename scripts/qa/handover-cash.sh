#!/bin/bash
# handover-cash.sh <number> : open a "Selesai" servisan, tick the checks, pay the full bill in cash,
# take the handover photo and signature, Serahkan HP (confirms large change if asked). Ends on Cetak nota.
source ~/qa-helpers/env.sh >/dev/null
bash $H/open-servisan.sh $1
bash $H/tapd.sh "Button cl=true en=true .*.Serahkan HP.$" 4 >/dev/null
for c in "Sudah dicoba" "Bagian yang"; do bash $H/tapd.sh "CheckBox.*$c" 1 >/dev/null; done
adb shell input swipe 540 1400 540 700 600; sleep 2
adb exec-out screencap -p > /tmp/qa-x.png; bash $H/take-photo.sh "Foto serah terima"
adb exec-out screencap -p > /tmp/qa-x.png; bash $H/tapd.sh "Button.*Tanda tangan pelanggan" 3 >/dev/null
adb shell input swipe 300 900 800 1200 500; adb shell input swipe 300 1200 800 900 500; sleep 1
bash $H/tapd.sh "Button.*.Simpan.$" 3 >/dev/null
bash $H/tapd.sh "Button cl=true en=true .*.Serahkan HP.$" 6 >/dev/null
bash $H/tapd.sh "Button.*Sudah benar" 6 >/dev/null 2>&1
adb exec-out screencap -p > /tmp/qa-x.png; python3 $H/qa-ui.py dump | grep -m1 -oE "Cetak nota" || echo "handover: not on Cetak nota"
