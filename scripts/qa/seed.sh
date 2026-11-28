#!/bin/bash
# seed.sh <step> [KEY=VAL ...] : run qa-seed.test.ts (a second, owner-enrolled device in a worker)
# against the running lane. Copies the test into apps/desktop/test, runs it, removes it again.
set -o pipefail
source ~/qa-helpers/env.sh
cp $H/qa-seed.test.ts apps/desktop/test/qa-seed.test.ts
cd apps/desktop
env QA_STEP=$1 "${@:2}" pnpm exec vitest run test/qa-seed.test.ts 2>&1 | grep -E "QA_|✓|✗|FAIL|Error|passed|failed" | cut -c1-300
status=$?
rm -f test/qa-seed.test.ts
exit $status
