#!/bin/bash
# build-and-start.sh <tag> <git ref> : check out the ref (detached), install, clean prebuild, build the
# lane server and a release APK, uninstall the old app and start fresh (emulator + lane + proxy).
# Set QA_TWO_STORES=1 for a second store. Run in the background and poll ~/build-<tag>.done for "UP done" (takes ~4-6 min warm).
# qa-mobile.mjs takes ~/.bolusi-qa.lock itself; down.sh releases it.
source ~/qa-helpers/env.sh
T=$1; R=$2; rm -f ~/build-$T.done
cp $H/qa-mobile.mjs $H/qa-proxy.mjs $H/qa-fake-xendit.mjs scripts/ 2>/dev/null   # untracked QA tools
node scripts/qa-mobile.mjs down
bash $H/killgradle.sh >/dev/null 2>&1          # leaked gradle daemons can hang a build for an hour
git checkout -q --detach $R || { echo "CHECKOUT_FAILED $R" >> ~/build-$T.done; exit 1; }
git log --oneline -1 >> ~/build-$T.done
pnpm install --frozen-lockfile > ~/build-$T-install.log 2>&1; echo "INSTALL $?" >> ~/build-$T.done
# QA_TWO_STORES=1: the lane provisions a second store ("Toko Abepura") for transfer checks.
# Source and built dist are both edited; both are restored once the lane has started.
PROV="packages/harness/src/harness-provision.ts packages/harness/dist/harness-provision.js"
if [ "$QA_TWO_STORES" = 1 ]; then
  for f in $PROV; do [ -f $f ] && sed -i 's/storeNames: \[LANE_STORE_NAME\]/storeNames: [LANE_STORE_NAME, "Toko Abepura"]/' $f; done
  echo "TWO_STORES $(cat $PROV 2>/dev/null | grep -c '"Toko Abepura"')" >> ~/build-$T.done
fi
rm -rf apps/mobile/android
adb uninstall $APP >/dev/null 2>&1
date +%s > ~/build-$T.start
node scripts/qa-mobile.mjs up android > ~/build-$T.log 2>&1
echo "QA_UP_EXIT $? after $(( $(date +%s) - $(cat ~/build-$T.start) ))s" >> ~/build-$T.done
if [ "$QA_TWO_STORES" = 1 ]; then
  git checkout -q packages/harness/src/harness-provision.ts
  sed -i 's/storeNames: \[LANE_STORE_NAME, "Toko Abepura"\]/storeNames: [LANE_STORE_NAME]/' packages/harness/dist/harness-provision.js 2>/dev/null
fi
echo "UP done" >> ~/build-$T.done
