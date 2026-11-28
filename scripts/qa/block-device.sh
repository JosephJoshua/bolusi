#!/bin/bash
# block-device.sh "<device name>" [owner PIN] : the owner blocks a registered device by name from the
# second device (e.g. the emulator "HP Kasir 1"); that phone erases itself on its next sync.
bash ~/qa-helpers/seed.sh block QA_DEVICE="$1" QA_OWNER_PIN="${2:-314159}"
