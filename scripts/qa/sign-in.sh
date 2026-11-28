#!/bin/bash
# sign-in.sh "<name>" <PIN> : cold start the app, pick the person on "Siapa yang pakai?", enter the PIN.
source ~/qa-helpers/env.sh >/dev/null
adb shell am force-stop $APP; sleep 1; adb shell monkey -p $APP -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1; sleep 8
bash $H/tapd.sh "Button.*.$1.$" 4 >/dev/null || echo "no person $1"
bash $H/pin.sh $2; sleep 6; bash $H/tapd.sh "Nanti saja" 1 >/dev/null 2>&1; true
