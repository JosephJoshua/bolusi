#!/bin/bash
# make-ready-servisan.sh "<Customer>[,<Customer>…]" [amount] : open a servisan per name (6 photos,
# one Jasa line), claim, start and mark repaired as the owner. It shows under "Siap diambil".
bash ~/qa-helpers/seed.sh ready QA_NAME="${1:-Maria Kambu}" QA_AMOUNT="${2:-250000}"
