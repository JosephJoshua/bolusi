#!/bin/bash
# make-open-servisan.sh "<Customer>[,…]" [amount] : open servisans with no technician ("Baru masuk").
bash ~/qa-helpers/seed.sh open QA_NAME="${1:-Petrus Rumbiak}" QA_AMOUNT="${2:-150000}"
