#!/bin/bash
# fake-xendit-off.sh : revert fake-xendit-on.sh (serve script via git, dist edits by hand) and stop the
# lane server + fake it started (qa-mobile down does not stop that server).
source ~/qa-helpers/env.sh
git checkout scripts/harness-serve-lane.mjs
python3 - <<'PY'
p="packages/harness/dist/server.js"; s=open(p).read(); s=s.replace("\n            ...(options?.qris === undefined ? {} : { qris: options.qris }),",""); open(p,"w").write(s)
p="packages/harness/dist/serve-lane.js"; s=open(p).read(); s=s.replace("globalThis.__qaSystemKey = provisioned.systemDevicePrivateKeyB64;\n    ",""); open(p,"w").write(s)
PY
for p in $(ps -eo pid,args | grep -E "qa-fake-xendit|harness-serve-lane" | grep -v grep | awk '{print $1}'); do kill $p; done
grep -c "options.qris" packages/harness/dist/server.js; grep -c __qaSystemKey packages/harness/dist/serve-lane.js; git status --short | grep -v "^??"
