#!/bin/bash
# register-second-device.sh ["<name>"] [owner PIN] : enrol another device and sign the owner in;
# fails if the PIN is wrong (use it to prove a changed PIN works on a fresh enrolment).
bash ~/qa-helpers/seed.sh device QA_DEVICE_NAME="${1:-QA Seeder}" QA_OWNER_PIN="${2:-314159}"
