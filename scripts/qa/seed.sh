#!/bin/bash
# seed.sh <step> [KEY=VAL ...] : run one seeding step against the running lane.
# When a seeding device is serving (seed-serve.sh; queue QA_SEED_QUEUE, default "main"), the step runs
# on it: no new enrolment, and it already holds the business's parts and suppliers. Otherwise a one-off
# device is enrolled for this step (qa-seed.test.ts copied into apps/desktop/test, run, removed again).
set -o pipefail
source ~/qa-helpers/env.sh
Q=${QA_SEED_QUEUE:-main}; P=~/qa-seed-queue-$Q/pid
if [ -f $P ] && kill -0 "$(cat $P)" 2>/dev/null; then exec bash $H/seed-q.sh $Q "$@"; fi
cp $H/qa-seed.test.ts apps/desktop/test/qa-seed.test.ts
cd apps/desktop
env QA_STEP=$1 "${@:2}" pnpm exec vitest run test/qa-seed.test.ts 2>&1 | grep -E "QA_|✓|✗|FAIL|Error|passed|failed" | cut -c1-300
status=$?
rm -f test/qa-seed.test.ts
exit $status
