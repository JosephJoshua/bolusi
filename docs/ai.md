# AI features

Agreed with the owner on 2026-11-28. The full proposal, with the research behind it,
is the Claude Doc "AI assistant and AI features: design proposal".

## What AI may do

- AI reads and drafts; it never saves. A draft is the normal command input, shown
  as the filled screen (one record) or a before/after preview (many). The person
  presses the usual button, their device signs the command, and the server judges
  it with the same permissions, rules and approvals as typed work. Batalkan undoes it.
- Money going out, cancellations, refunds, and role or PIN changes always open the
  normal screen, never a bulk confirm.
- Numbers come from server queries, never from the model. Answers link to the
  records behind them.
- Owners and Manajer use the assistant. AI scanning of paper is a per-role switch,
  on for owners and Manajer, off for Kasir and technicians.
- IMEI and KTP are read on the device (barcode, then on-device text recognition,
  then Luhn and NIK checks), never by a cloud model. The intake's IMEI field scans
  the box or *#06# barcode with the phone camera; the counter PC takes a USB
  scanner or a paste. No screen asks for a KTP yet, so KTP reading waits for the
  screen that will.
- Findings about a specific staff member go to owners only.
- Every store job works without AI and without internet; scans taken offline wait
  in the media queue.

## Budgets and models

All model calls go through the gateway in `apps/server/src/ai`. The owner's limits
are monthly, in rupiah, for the business (default Rp 500.000), a store, a person
or a feature; months start at midnight WIT. Each call reserves its worst-case cost
under a per-business lock and settles at the provider's token counts. Scans keep
20% of the business limit for themselves. Past 80% of any limit a feature uses
its cheaper models; at 100% it stops until the owner raises the limit.

Models and prices per feature are in `apps/server/src/ai/models.ts`; a price that
changes on a known date is listed with that date. A model that fails three times in
a row is skipped for a minute. Providers are switched on by setting their keys
(`AI_GEMINI_API_KEY`, `AI_QWEN_API_KEY`, `AI_DEEPSEEK_API_KEY`) with
`AI_RP_PER_USD`; with no key, AI is off.

## Reading paper

`POST /v1/ai/read/nota` reads a supplier's nota from a photo the store already
uploaded. It needs the role switch "Baca kertas dengan AI" (`platform.ai_scan`),
on for owners and Manajer. The model only copies lines and numbers as written and
marks lines it could not read clearly; the server then checks each line's
quantity times price and the lines against the total. Matching lines to the
store's items happens on the device. A photo is read once: the reading is kept in
`ai_reads`, so asking again costs nothing.

In Terima barang, "Isi dari foto nota" keeps the photo on the order first
(`purchasing.nota_photographed`, so one taken offline uploads with its op), then
asks the server to read it every few seconds for two minutes; a form opened later
picks up a photo taken since the last delivery. `purchasing/nota-match.ts` matches
each line to one part of the order with the search's fuzzy match, in both
directions. The form is only filled: a part on no nota line drops to 0, and a
loose match, an unsure line, a line whose sums are off or a total that does not
add up is marked "Cek lagi". Lines on no part of the order are listed apart.
Nothing is saved until the person saves the receipt.

Each supplier's own words are learned from receiving. When a receipt is saved from
a nota, each part's nota line is kept, folded by `notaWord`, as that supplier's word
for the part (`purchasing.supplier_words_kept`, table `purchasing_supplier_words`);
a later receipt that takes the same words as another part moves them. A nota line
written so is that part outright on the next nota. A part the nota seems to miss
offers the nota lines no part took, so the person can put one on it, and that pick
is kept the same way.
