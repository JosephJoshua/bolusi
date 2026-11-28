#!/bin/bash
# make-received-po.sh "<part>" "<supplier>" [qty] : add the part and supplier, place an order and
# receive it in full, so the part has stock and the order reads "Diterima".
bash ~/qa-helpers/seed.sh po QA_PART="${1:-LCD Samsung A15}" QA_SUPPLIER="${2:-Toko Sinar}" QA_QTY="${3:-3}"
