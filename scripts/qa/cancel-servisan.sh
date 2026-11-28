#!/bin/bash
# cancel-servisan.sh "<customer or number>" : the owner cancels the first match from the second device.
# With the phone offline and an edit made there first, this forces a "Ditolak server" refusal.
bash ~/qa-helpers/seed.sh cancel QA_NAME="$1"
