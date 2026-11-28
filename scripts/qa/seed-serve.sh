#!/bin/bash
# seed-serve.sh <queue> [KEY=VAL ...] : start a long-lived seeding device (qa-seed.test.ts in serve mode)
# in the background, one enrolment for the whole run. Queue steps with seed-q.sh <queue> ...;
# stop it with seed-q.sh <queue> stop. Example: seed-serve.sh abepura QA_STORE="Toko Abepura"
source ~/qa-helpers/env.sh
Q=$1; shift; mkdir -p ~/qa-seed-queue-$Q; rm -f ~/qa-seed-queue-$Q/*
cp $H/qa-seed.test.ts apps/desktop/test/qa-seed-$Q.test.ts
cd apps/desktop
( env QA_STEP=serve QA_TIMEOUT=14400000 QA_QUEUE=$HOME/qa-seed-queue-$Q QA_DEVICE_NAME="QA Seeder $Q" "$@" \
    pnpm exec vitest run test/qa-seed-$Q.test.ts > ~/qa-seed-$Q.log 2>&1; rm -f test/qa-seed-$Q.test.ts ) \
  < /dev/null > /dev/null 2>&1 &
disown; echo "serving $Q (log ~/qa-seed-$Q.log)"
