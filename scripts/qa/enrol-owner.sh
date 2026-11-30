#!/bin/bash
# enrol-owner.sh ["HP%sKasir%s1"] [pin] : on a fresh install, register this phone as a store device
# with the lane owner account, pick Pemilik, enter the PIN, skip permissions + paper setup, land on
# the board. QA_OWNER_CHIP=Saya makes it the owner's personal phone. Lane defaults: login gudang-selatan / harness-otp-password-201b, owner PIN 314159.
source ~/qa-helpers/env.sh
NAME=${1:-HP%sKasir%s1}; PIN=${2:-314159}
adb shell am force-stop $APP; adb shell monkey -p $APP -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 8
bash $H/fill.sh "Nama akun" gudang-selatan
bash $H/fill.sh "Kata sandi" harness-otp-password-201b
bash $H/tapd.sh "Button.*Masuk" 8 >/dev/null
bash $H/tapd.sh "RadioButton.*Toko Utama" 1 >/dev/null 2>&1   # only when the lane has 2 stores
# QA_OWNER_CHIP=Saya registers the owner's personal phone ("HP siapa?": Pribadi, then the person);
# default is the store. The choices are radio buttons; a miss would silently enrol a store device.
if [ -n "$QA_OWNER_CHIP" ]; then
  bash $H/tapd.sh "RadioButton.*'Pribadi'" 2 >/dev/null &&
  bash $H/tapd.sh "RadioButton.*'$QA_OWNER_CHIP'" 2 >/dev/null ||
    { echo "ENROL: no '$QA_OWNER_CHIP' choice on the device screen"; exit 1; }
fi
bash $H/fill.sh "Nama HP" "$NAME"
bash $H/tapd.sh "Button.*Daftarkan ke" 10 >/dev/null
bash $H/tapd.sh "Button.*Lanjut" 5 >/dev/null
bash $H/tapd.sh "Button.*.Pemilik.$" 3 >/dev/null
bash $H/pin.sh $PIN; sleep 8
adb shell pm grant $APP android.permission.CAMERA; adb shell pm grant $APP android.permission.POST_NOTIFICATIONS 2>/dev/null
for b in Lanjut Lanjut Mulai; do bash $H/tapd.sh "Button.*.$b.$" 5 >/dev/null || break; done
bash $H/tapd.sh "Nanti saja" 2 >/dev/null 2>&1
adb exec-out screencap -p > /tmp/qa-x.png; python3 $H/qa-ui.py dump | grep -m1 -oE "'Servisan' ''" && echo ENROLLED || echo "ENROL: not on the board, check a screenshot"
