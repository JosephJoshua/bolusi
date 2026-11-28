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
