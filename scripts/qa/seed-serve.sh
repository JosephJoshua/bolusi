#!/bin/bash
# seed-serve.sh [queue] [KEY=VAL ...] : start a long-lived seeding device (qa-seed.test.ts in serve mode)
# in the background, one enrolment for the whole run. While it serves, seed.sh and the make-*.sh helpers
# run their steps on it (queue "main" by default; QA_SEED_QUEUE picks another). seed-q.sh <queue> stop
# ends it. Waits until the device is enrolled and signed in. Example: seed-serve.sh abepura QA_STORE="Toko Abepura"
source ~/qa-helpers/env.sh
Q=${1:-main}; shift; D=~/qa-seed-queue-$Q
if [ -f $D/pid ] && kill -0 "$(cat $D/pid)" 2>/dev/null; then echo "already serving $Q"; exit 0; fi
mkdir -p $D; rm -f $D/*
cp $H/qa-seed.test.ts apps/desktop/test/qa-seed-$Q.test.ts
cd apps/desktop
( env QA_STEP=serve QA_TIMEOUT=14400000 QA_QUEUE=$D QA_DEVICE_NAME="QA Seeder $Q" "$@" \
    pnpm exec vitest run test/qa-seed-$Q.test.ts > ~/qa-seed-$Q.log 2>&1; rm -f test/qa-seed-$Q.test.ts $D/pid ) \
  < /dev/null > /dev/null 2>&1 &
echo $! > $D/pid; disown
# The first queued step is picked up once the device has signed in: a no-op step proves it is ready.
bash $H/seed-q.sh $Q noop >/dev/null && echo "serving $Q (log ~/qa-seed-$Q.log)" || { echo "seed-serve $Q failed, see ~/qa-seed-$Q.log"; exit 1; }
