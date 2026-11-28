#!/bin/bash
# fake-xendit-on.sh : QA-only. Patch the lane for integrated QRIS against the local fake Xendit
# (127.0.0.1:3999), then restart lane + fake. Revert with fake-xendit-off.sh. Connect QRIS in the app
# with a made-up key like xnd_development_qafake0123456789abcdef.
source ~/qa-helpers/env.sh
python3 - <<'PY'
import re
p='packages/harness/dist/server.js'; s=open(p).read()
old="...(options?.systemKeyStore === undefined ? {} : { systemKeyStore: options.systemKeyStore }),"
if 'options.qris' not in s: s=s.replace(old, old+"\n            ...(options?.qris === undefined ? {} : { qris: options.qris }),",1)
open(p,'w').write(s)
p='packages/harness/dist/serve-lane.js'; s=open(p).read()
if '__qaSystemKey' not in s: s=s.replace("const [storeId] = provisioned.storeIds;","globalThis.__qaSystemKey = provisioned.systemDevicePrivateKeyB64;\n    const [storeId] = provisioned.storeIds;",1)
open(p,'w').write(s)
p='scripts/harness-serve-lane.mjs'; s=open(p).read()
if 'QA78' not in s:
  s=s.replace("running = await startHarnessServer({ productionAuth: true, wallClock: true, port });",
"""// QA78: integrated QRIS against the local fake Xendit (QA-only patch).
  const { createSecretSealer } = await import('../apps/server/src/qris/seal.ts');
  const { createXenditClient } = await import('../apps/server/src/qris/xendit.ts');
  const { serverCryptoPort } = await import('../apps/server/src/oplog/crypto.ts');
  const qris = { sealer: createSecretSealer(Buffer.alloc(32, 7).toString('base64')), xendit: createXenditClient({ baseUrl: 'http://127.0.0.1:3999' }), publicUrl: 'http://127.0.0.1:3000' };
  const systemKeyStore = { getSystemSigner: () => globalThis.__qaSystemKey === undefined ? undefined : (hash) => serverCryptoPort.sign(hash, Buffer.from(globalThis.__qaSystemKey, 'base64')) };
  running = await startHarnessServer({ productionAuth: true, wallClock: true, port, qris, systemKeyStore });""",1)
open(p,'w').write(s)
PY
grep -c "options.qris" packages/harness/dist/server.js; grep -c __qaSystemKey packages/harness/dist/serve-lane.js; grep -c QA78 scripts/harness-serve-lane.mjs
for p in $(ps -eo pid,args | grep -E "node .*(harness-serve-lane|qa-fake-xendit)" | grep -v grep | awk '{print $1}'); do kill $p; done; sleep 3
nohup node scripts/qa-fake-xendit.mjs > .qa/fake-xendit.log 2>&1 < /dev/null &
nohup node scripts/harness-serve-lane.mjs > .qa/server.log 2>&1 < /dev/null &
for i in $(seq 40); do grep -q "LANE_READY\|ready" .qa/server.log 2>/dev/null && break; sleep 2; done
tail -3 .qa/server.log | cut -c1-200
