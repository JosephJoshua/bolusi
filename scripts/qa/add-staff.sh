#!/bin/bash
# add-staff.sh "<Name>" <role-key> <PIN> : owner adds a person with that role and sets their first PIN.
# Role keys: technician, cashier (see staff.list). Example: add-staff.sh "Yosep Rumbiak" technician 246813
bash ~/qa-helpers/seed.sh staff QA_NAME="$1" QA_ROLE="${2:-technician}" QA_PIN="${3:-246813}"
