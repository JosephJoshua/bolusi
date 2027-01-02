# State machines and user flows

A map of every record that moves through states, who moves it, and where the
screens and the server decide the same thing. Rules (`rules.ts`) are the
transitions; appliers fold what the server accepted. Code is the authority; this
page says where to look and what the shop sees.

## How a state is decided

| Record                             | State held as                                  | Offered on screen by                          | Shared with the rule?                                   |
| ---------------------------------- | ---------------------------------------------- | --------------------------------------------- | ------------------------------------------------------- |
| Servisan                           | `outcome` × `location` columns                 | `ticketActions` (`repair/flows.ts`)           | Yes (`repair/machine.ts`)                               |
| Price line                         | `status` column                                | `ticketActions` (`decidePrice`)               | No                                                      |
| Approval request                   | `status` column, `closed` derived on read      | `approvals/queries.ts`                        | Yes (`requireWaiting`, `basis`)                         |
| Supplier order                     | `status` + stage folded from deliveries        | `orderActions(orderStage)`                    | Yes                                                     |
| Supplier bill / payment            | `status` / `voidedAt`; balances folded         | `payments/balances.ts`                        | Yes                                                     |
| Supplier return                    | folded from settlements (`returns/state.ts`)   | `ReturnState.lines[].open`                    | Yes                                                     |
| Transfer                           | folded (`transfers/state.ts`)                  | `transferActions`                             | Yes                                                     |
| Stock opname                       | `stage` column                                 | `opnameOpen`, `takesCountAt`, `view.ts`       | Yes                                                     |
| Sale                               | `settledAt`, `cancelledAt`                     | `saleAllows(saleStage)` (`sales/machine.ts`)  | Yes                                                     |
| Money entry                        | `voidedBy`, `checkedOutcome`                   | Kas screens (`voidable`)                      | Cash moves: `cashMoveLock`; payments: `paymentVoidLock` |
| Kasbon, repayment, pay, THR, bonus | `voidedAt`; balance folded                     | `kasbonLines`, `payoutUndo`, opening kit      | Yes (`pay/machine.ts`)                                  |
| Order for the cashier              | `takenBy`, `closeWhy`; sold and expired folded | `counterOrderStatus` (`sales/machine.ts`)     | Yes (`sales/machine.ts`)                                |
| Penawaran (quote)                  | `agreedAt`, `cancelledAt`; sold folded         | `quoteLive`, `quoteAllows` (`quote-list.tsx`) | Yes (`sales/machine.ts`, also the order page)           |
| Op sync, sync loop                 | `packages/core/src/state-machines`             | sync status screen                            | Explicit tables with parity tests                       |

Where a fold is shared, a screen cannot offer what the server refuses. The
servisan's steps are one typed table, `repair/machine.ts` (`stepRefusal`): the
rules refuse through it (`requireStep`), and `ticketActions`, `staleStep`, the
approval asks and the demo runtime offer through it. Who may take a step
(permissions, limits, the holder) and facts in other records (photos, the
ledger) stay with the rule. `test/repair-flows.test.ts` still walks every role
and state both ways.

Cancelling pay records is one table too, `pay/machine.ts` (`payCancelRefusal`):
a kasbon only while all of it is still owed, an installment only with its
payout, a commission correction only until a payout counted it, payouts newest
first, and nothing whose drawer was counted and settled after it. A THR or bonus a month's pay took with it goes only after
that pay is cancelled. A payment in Kas stays once its money went back
or its Titipan was spent (`paymentVoidLock`); the rows carry the lock as
`voidLock`, so Kas hides Batalkan where the server would refuse.

## Servisan

Two axes, kept apart so "cancelled, still in the store" is visible.

```mermaid
stateDiagram-v2
  [*] --> received: ticket_opened (counter)
  received --> in_repair: work_started (+before photo, takes it over)
  received --> waiting_for_parts: work_paused
  in_repair --> waiting_for_parts: work_paused
  waiting_for_parts --> in_repair: work_started (resume)
  in_repair --> repaired: marked_repaired (+after photo)
  repaired --> in_repair: work_started (reopen)
  received --> cancelled: ticket_cancelled (owner/Manajer, or approved request)
  in_repair --> cancelled
  waiting_for_parts --> cancelled
  in_repair --> cancelled: unrepairable_marked (its technician, with a photo)
  waiting_for_parts --> cancelled: unrepairable_marked
  repaired --> cancelled: only if never handed over
  repaired --> handedOver: device_returned (paid or Bayar nanti, checks done)
  cancelled --> handedOver: device_returned (fee settled)
  handedOver --> repaired: handover_reversed (24 h, owner/Manajer)
  handedOver --> cancelled: handover_reversed (cancelled one)
  repaired --> released: device_released (owner, past the store's days with a reason, or signed over by the customer, + photo)
  cancelled --> released
  cancelled --> received: ticket_reopened (owner, in store, never handed over, nothing charged)
  cancelled --> in_repair: ticket_reopened (to the outcome before the cancel)
  cancelled --> waiting_for_parts: ticket_reopened
  cancelled --> repaired: ticket_reopened
  received --> lost: device_lost (owner, in store or Tidak ditemukan, reason)
  in_repair --> lost
  waiting_for_parts --> lost
  repaired --> lost
  cancelled --> lost
```

`handedOver` is `location = returned`; the outcome stays `repaired` or
`cancelled`. **Lepas HP** (`location = released`) is final: an owner lets go
of a finished phone that waited the store's not-collected days, or sooner when its
customer gives it to the shop and signs. Parts may then be taken out of it into stock. Nothing is
charged and a DP stays with the store; no step follows it. **HP hilang**
(`location = lost`) is final the same way, for a phone truly gone (stolen,
handed to the wrong person), from any status while it is in the store; it keeps
the outcome it had, and ends the Tidak ditemukan flag. Nothing is charged: the
server takes off a charge a handover taken back left, and a DP is owed back
(Kas Lebih bayar), unlike Lepas HP. **Buka lagi**
(`repair.ticket_reopened`) takes a cancel back to the outcome before it, from
history, clearing the cancel and its fee. Every work step needs `location = in_store` and not cancelled
(`requireOpen`).

**Servis di luar** is a third fact, `out_at`: a phone sent out for repair elsewhere
(`repair.device_sent_out`) keeps `location = in_store`, since it is still this store's to answer for,
and becomes `in_repair`. Until `repair.device_came_back` nothing done to the phone itself is
accepted (`atHand` in `machine.ts`). It is out while its history holds more trips out than back, so
the order they arrive in does not matter. A return names the trip it ends, so two devices recording
the same one offline end one trip. A return from a device that had not heard the phone was recorded
lost stands too: the trip ends and gets its row, and the servisan stays `lost`.

Each trip back is a row in `repair_outside_jobs` with the price asked, or none yet. Its stage is worked
out, never stored: `unpriced`, `owed` (price above what the standing store costs that name it paid),
`settled`, or `overpaid`. `repair.outside_priced` sets the price; `money.cash_moved` with `outsideJob`
pays, and stands flagged when the server has no such row, since the cash is gone;
`money.cash_move_voided` takes a payment back.

A repair by another store of the business is one row in `repair_store_jobs`, held by both stores. Each op
fills only its own columns, so the order they arrive in does not matter: sent (`repair.store_job_sent`,
with the trip out), taken (`repair.store_job_taken`, with the other store's intake), returned
(`repair.store_job_returned`, with that servisan's handover, at what it came to) and closed
(`repair.store_job_closed`, when the first store has the phone again or records it lost). An intake
written offline before the close, or at any time for a phone recorded lost, still stands. A returned
bill stands over any `repair.outside_priced`. After the handover the server alone keeps the row true
(`storeJobFollowUp`, `system-writes.ts`): it writes `returned` again when the bill changes, and
`repair.store_job_withdrawn` when that handover is taken back or the phone is lost, which clears the
bill.

| Step                    | Server rule demands                                                                                                            | Screen offers it when                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Ambil (claim)           | open; not already yours; v2 names whom it takes from                                                                           | open, not yours, not repaired              |
| Ganti teknisi           | open; new person holds `repair.work`                                                                                           | open + assign                              |
| Mulai / Lanjut / Buka   | received, waiting or repaired; holder is the author; a before photo                                                            | same three outcomes                        |
| Tunggu sparepart        | received or in repair; a named part (v2) is on the business's list                                                             | same                                       |
| Servis di luar          | received, in repair or waiting, not out already; the counter or its holder; a photo                                            | same                                       |
| HP sudah kembali        | out; the counter or any technician                                                                                             | same                                       |
| Selesai                 | in repair; an after photo since the last start; author holds it (takes over); a claim's reason                                 | in repair                                  |
| Ubah alasan kembali     | a warranty claim, repaired; owner or Manajer; a failed part is one the earlier repair took                                     | same                                       |
| Ubah harga / usul harga | open; owner permission for anything lowering the bill                                                                          | open; counter changes, technician proposes |
| Batalkan                | open; never handed over; fee below the store's (a finished phone's price) counts against the limit                             | open, never handed over                    |
| Serah terima            | repaired or cancelled; no undecided proposal (repaired); paid or allowed                                                       | same                                       |
| Batalkan serah terima   | handed over; within 24 h of the first handover; no warranty claim; no limit                                                    | same                                       |
| Ubah biaya batal        | cancelled; fee not below what was charged; only a lower fee counts against a limit                                             | cancelled + cancel permission              |
| Lepas HP                | in the store, repaired or cancelled, waited the store's days or signed over by the customer, not another store's phone; owners | same (Lama belum diambil)                  |
| HP hilang               | in the store (any status, Tidak ditemukan too); owners only; reason                                                            | same                                       |
| Buka lagi               | cancelled, in the store, never handed over, nothing charged; cancel unlimited                                                  | same                                       |
| Batalkan (undo toast)   | own last status/technician change, nothing since, within 2 min                                                                 | the toast after that change                |

A phone is finished for a cancel's limit from its Selesai until an undo takes
that Selesai back, even when its work is started again (`finishedRepair`).

Flags read from the record, never stored as a state: **Lama belum diambil**
(finished, in the store, waited the store's days), **Tidak ditemukan** (the
latest Cek HP missed it), **Kualitas lain** (a part in a grade the customer did
not agree to). The server also flags, in Perlu dicek until an owner marks them
checked (`sync/repair-conflicts.ts`): **Harga di bawah daftar** (a price below
the price list's), **Harga tanpa jenis perbaikan** (Selesai on a priced
servisan with no repair type, which the list never judged, or the first price
of a finished one; once while one waits), **Biaya pembatalan lebih rendah** (a
cancel or Ubah biaya charging less than the store's fee in force when it was
cancelled, or than a finished servisan's price, while the store's fee recorded
beside it does not show that cut; once while one waits), and **Kelengkapan dihapus** (Ubah data took an accessory off intake's
list, so the handover no longer asks for it; who removed what is in the
history). Tunggu sparepart may name the part awaited from Barang: the servisan
shows it while it waits, and its technician gets a `part` push when it comes into
the store's stock (`repair/awaited-part.ts`). One op carries one flag, so a correction that also leaves the price
below the list is flagged below the list. So is a **Beli + pasang sparepart** finished with parts that cost more than its sparepart lines charge, by their Jual price, or repriced below them after that. A **warranty claim** is a new servisan linking to a repaired one
that went home; it runs the same machine. Its reason (`claim-reason.ts`) is read from its history: the last
Selesai or correction not taken back. **Belum masuk Rusak** flags a Selesai blamed on a part
while the claim put nothing into Rusak. **Sering rusak** flags the part, or its supplier,
once claims blamed on it and pieces dead before they served are far more than usual (`apps/server/src/reports/often-faulty.ts`).

**Servisan tanpa nota:** a customer's report or a phone Cek HP found without a slip waits, then is
**Benar** or **Tidak terbukti**, and "Periksa lagi" or the toast's Batalkan puts it back. The main owner
alone, online (`apps/server/src/routes/missed-repairs.ts`).

**Price lines:** `intake` at opening; a technician's proposal or a counter
change waiting for the customer is `proposed`, then `applied` or `declined`.
Lines with the same `choice_id` are prices the customer picks one from: applying one declines the
others, and declining one declines them all.
A proposal holds back the handover of a repaired phone, not of a cancelled one.
A `proposed` line also says whether the customer was asked about it (`asked_at`) or
an automatic message about it failed (`ask_failed`); asking them clears the failure.

**Automatic WhatsApp** (`whatsapp_automatic`, one row per message): claimed before it
is sent, then `told` or `failed` as WhatsApp reports, either of which later news can
turn into the other, or `dropped` when a new try replaces it. `told` is recorded on
the servisan as if staff had told the customer; `failed` puts them in Perlu dikabari.

## Approval request

```mermaid
stateDiagram-v2
  [*] --> waiting: requested (asker holds the action or may ask)
  waiting --> approved: approved (not the asker, within limit; runs the action)
  waiting --> rejected: rejected (not the asker)
  waiting --> withdrawn: withdrawn (asker only)
  approved --> withdrawn: permit not used yet (asker only)
  waiting --> closed: target changed (derived on read)
```

Kinds: repair discount, cancel, cancel fee, charged cancel fee, Bayar nanti, DP
fix; money void, refund, cash out, reduce charge; pay kasbon; a forgotten clock
or leave (only for oneself; approving adds it to Absensi). One waiting request
per decision and record. `closed` is not stored: a waiting request whose record
moved on reads as closed and the server refuses answering it. So does one whose
decision can never be made any more (a handover undo after its day, or once a claim
is open); one only held up (the phone is sent out) stays waiting, with why
(`ApprovalRow.held`). An approval and what it decides are accepted or refused
together. A permit (cash out,
Bayar nanti) decides nothing when approved; its asker can still take it back
until it is used (`openPermit`), so an unused cash-out leaves Kas.

## Buying, bills and returns

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> ordered: Pesan
  draft --> cancelled
  ordered --> partial: a delivery, something still to come
  partial --> received: everything came
  ordered --> received
  partial --> over: everything came, a line over its quantity
  ordered --> over
  ordered --> cancelled: nothing more to wait for
  partial --> cancelled
```

`partial`, `received` and `over` are folded from deliveries (`orderStage`); two
phones receiving offline never clash. An order stays `partial` while anything is
still to come, even when another line already came over (`cameOver` flags it). A delivery a phone counted in before it heard of a cancel still counts; one dated after the cancel is flagged as extra (`receiptMakesOrderOver`). A Kiriman arrival crossing a cancel stands the same way and reads `over`.
A part that was never ordered (2026-12-26) comes into stock with the delivery and is listed apart
(`unordered`): it never moves the order's stage or stands in for an ordered part.
A delivery that brings such a part, or one above the order, is flagged by the server
(`purchasing:order_over`) and waits in Perlu dicek until marked checked; the
order offers "Retur kelebihan", a return prefilled with the extra.
Whoever receives deliveries (Kasir, Manajer) sees suppliers, orders and their
nota photos and counts a delivery in; prices, nota reading and every other order
step stay with whoever buys.

- **Into Rusak:** a put-back as Rusak needs a note or a photo
  (`rusakNeedsProof`). The server flags every move into Rusak
  (`inventory.into_rusak`) for Perlu dicek until an owner marks it checked; its
  author cannot. Every move into Rusak also says why (`rusakCause`: `supplier`
  or `store`), and the server refuses one without it; only an owner changes it
  afterwards (`inventory.rusak_cause_changed`). Moves recorded before causes
  were asked, and opname corrections, carry none.
- **Claimable:** nothing is stored. `claimableLots` (`purchasing/claims/claimable.ts`)
  works it out on read: Rusak pieces with cause `supplier`, less what later
  returns took (oldest first) and what an owner brought back. The deadline is the
  part's last delivery before the move plus the part's own warranty days, else
  the supplier's; no days means no deadline. "Siap diklaim" and Perlu dicek read
  this one answer. Perlu dicek reminds from 2 days before a deadline until 3 days
  after it, and of a return still open 14 days after it was sent.
- **A delivery and its stock:** `purchasing.order_received` and each part's
  `inventory.stock_received` are one unit, and the server refuses it unless every
  line of the delivery is in stock (`inStockUnit`, `notInStock`). A Kiriman
  arrival and a cancelled Kiriman stand only with their stock the same way.
- **Price of a delivery:** a buyer types it, a bill save writes its landed
  cost, or the server records the bill's price itself, over a typed price that
  differs, whichever of delivery, price and bill reaches it last
  (`packages/modules/src/system-writes.ts` `stockPricingFollowUp`, signed by the
  system device; `stockCostedRule` accepts the system author only at that price;
  the source's `systemCostWins` lets it replace a set price). A replaced price is
  kept on the cost row and flagged `purchasing.bill_repriced`.
- **Modal awal:** counted stock with no cost in its store gets one price
  from whoever reads costs, on its first count (`inventory.opening_cost_set`);
  refused once the part has any cost there, except to correct the one typed before.
- **Voiding a delivery:** an owner ("Batalkan penerimaan barang") voids any
  standing delivery whose parts are all still in stock, with a reason: one `inventory.receipt_reversed` per
  part first, then `purchasing.receipt_voided`, whose rule requires every
  reversal (`notReversed`) and a reason. The reversals and the void are one
  unit: the server takes them together or refuses them all. It stays in the history, no longer
  counts toward the order's stage, and its price leaves the average (the fold
  treats it as never priced) and no longer blocks Modal awal. Refused
  (`stockMovedOn`) while the store holds fewer than it brought, then or now, and
  once counts since it came lowered that part there (a stok opname still open
  counts too): the missing pieces already left with the count. The same check
  (`requireReversible`) judges an arrival's void and an undone supplier answer.
- **Bill:** `open` → `void` (owner). Payments on a voided bill become the
  supplier's credit, which pays their next bills by due date.
- **Supplier payment:** recorded → voided (refused once a later count of its
  drawer was settled).
- **A refund to a customer:** `money.refund_paid`; final. One made offline while another phone had
  already given the same money back stands too (`rules.ts` `unheardOn`), and the server flags it
  (`MONEY_CONFLICT_KEY.refundedTwice`).
- **A penawaran:** sold by the one sale naming it (`quoteHeld`). One sold on two devices offline
  keeps both sales, and the server flags the second (`SALES_CONFLICT_KEY.quoteSoldTwice`).
- **An order for the cashier:** waiting, opened by one cashier (put back, it waits again), then sold by the
  sale naming it, or closed: the customer left (`cancelled`), the cashier typed it in (`typed`), or its
  sender took it back to change it (`changed`). Past its store day it is `expired`. One sold on two devices
  offline keeps both sales, and the server flags the second.
- **A loan's instalment:** none, or a day and an amount (`money.loan_due_set`, the latest stands).
  Which due dates are still to pay is read from the payments (`loan-due.ts`), never stored.
- **A month's PPh final:** to pay, or paid by one standing `tax_paid` entry of the owners' book
  (`money.book_recorded` with `taxMonth`, at any store); cancelling that entry makes it to pay again.
- **Money back from a supplier:** `money.supplier_refunded` (into a drawer) or
  `money.owner_supplier_refunded` (into a bank account, the owners' book), then
  `purchasing.supplier_refunded` under one id, one unit; final. Each book refuses
  the other's (`wrongBook`). Refused above the
  supplier's credit (`aboveCredit`) by the judging side's own balances.
- **Return:** parts leave at once; each part is settled `replaced`, `refused`,
  `credited` or `unbilled` (sent back before a bill counted it, so nothing is owed or
  credited) until nothing is still out. The last two need the bills permission. An
  owner undoes `unbilled` alone, and `replaced` or `refused` (`purchasing.return_answer_voided`), in
  one unit with its pieces leaving stock or Rusak again (`inventory.receipt_reversed`).
  A return recorded by mistake is `cancelled` whole, in one unit with its parts back at the cost they
  left at (`return_cancelled`), while nothing of it is answered; final.
  Sending needs "Belanja sparepart" or the returns permission
  (`requireMaySendReturn`); settling stays with returns. Courier, resi and a resi
  photo are noted when sent or later (`purchasing.return_tracked`, latest wins).
  Shipping is a store cost in Kas, category transport, linked to the return by
  `purchasing.return_shipping_paid`. The cost names its return
  (`money.cash_moved` v4 `shippingOfReturn`) and the two are one unit: the
  server takes both or neither. One cost links to one return once, and a cost
  cancelled in Kas drops off the return.

## Transfers between stores

Folded per part: sent − arrived − back − written off + found − broken borne by the sender. Parts written off or taken
back can still be counted in when they turn up. Stage:
`sent` → `partial` → `done`, `cancelled` (only while untouched), or `over`
(more accounted for than sent, after an offline arrival crossed a cancel or a
settlement; settled as arrived it reads `done`, also when cancelled). The receiving store receives; only the sending owner settles
`missing` (back on the shelf or written off) and `over` (arrived after all).
`over` transfers are listed in Perlu dicek for whoever settles them.
An arrival is priced by the server at the sender's average when the part left
(`transfers/sources.ts` `arrivalCost`, written by `packages/modules/src/system-writes.ts`
`stockPricingFollowUp`), on arrival or, while still unpriced, once the sender's
part gets a price.
An owner of the receiving store can void an arrival with a reason
(`inventory.receipt_reversed` first, then `inventory.transfer_arrival_voided`): it no
longer counts as arrived, so the transfer goes back to `sent` or `partial` (a
cancelled one too, when its arrival had already been settled), and
its parts leave stock; refused once they moved on, as a delivery's void.

Pieces that came in broken are reported instead (`transfers/damage.ts`): `open` until the store that
reported them withdraws the report, or the sending owner decides per part with a settlement outcome
`damaged` (the sender pays) or `charged` (the receiver pays). A decision counts pieces, not reports:
it answers the oldest report first, and one answered even in part can no longer be withdrawn. The
Kiriman stays `partial` while any is open. A report that crosses a cancel stands, as an arrival does:
the Kiriman reads `over`, and the owner decides who pays, then settles what came back as arrived. The decision moves no stock itself: the server writes it (`brokenPiecesFollowUp`), into the
sender's Rusak or as an arrival into the receiver's, which nobody there can void.
A Kiriman with `place` `rusak` takes broken parts back to a Gudang, from Rusak into Rusak.

## Stock opname

```mermaid
stateDiagram-v2
  [*] --> counting: started (one open per store)
  counting --> submitted: counting ended (no recount waiting)
  submitted --> counting: recount asked (anyone may make it; Periksa says when it is who counted first)
  counting --> rejected: Batalkan opname
  submitted --> rejected
  submitted --> approved: approved by an owner
```

A count made offline before submit still lands while `submitted`. The loss is
valued at average cost. Approval posts
one `stock_adjusted` per changed part; an approved opname missing some shows as
"belum diterapkan" in Perlu dicek.

## Money

Entries are facts; corrections are new entries. A payment is `live` → `voided`
(owner or Manajer within their limit, drawer user), and a non-cash one is
ticked `matched` or `missing` in Cocokkan mutasi (re-tickable). A card machine's
settlement (`card_settled`) books nothing: it is `live`, correctable only by who
recorded it, until ticked the same way, for every card payment between it and the
settlement before it. Voided by an owner, its payments wait for the next one. A
cash move is
voided until a later count of its drawer is settled; the same lock
(`settledCountsThrough`, `countSettledSince`) hides Batalkan on Kas, Gaji and supplier or Gudang
payments, so a cancel is never offered for a refusal. A count records what was
counted. A blind count is saved when it is checked; while that check is off
(also as its counter's device saw it: a change synced later can move it unseen),
unexplained and unsettled, the next count of the drawer that store day must name
it (`checkedCount`, kept in `related_entry_id`) and keeps its figure as
`first_counted` where it differs, so leaving the form never hides it. An owner's
adjustment settles a count once. A drawer is `unopened` → `open` → `closed` each store
day (money/drawer-shift.ts), by the `count_shift` of its latest count: `open`, `close`, or
`handover`, which closes for one cashier and opens for the next. Opening is a count of its own:
the closing never follows its check. One left open overnight goes to `open` again with the next
count; cash moved while `unopened` means opening was skipped. Only an owner changes a payment tick an owner
made. Kasbon, its repayments,
a month's pay and a supplier payment each post with their record under the same
id and are voided as a pair. The money goes first and its record's rule requires
it (same amount, account and author; a cancel needs the money's cancel), so a
record pushed alone is refused; the money alone is held to the record's
permission and limit. A month's pay and the installment held back from it go
the other way: the record first, and the money only as it says.
A deposit ticked `missing` is `open` → `settled` by an owner, once: a loss
(`money.deposit_loss_recorded`) or a kasbon for its depositor
(`money.kasbon_granted`, `pay.advance_granted` and `money.deposit_kasbon_recorded`,
one unit). The settling entry names the deposit in `related_entry_id`; while it
stands, the deposit leaves Cocokkan mutasi and refuses a new tick or a cancel
(`depositSettled`). Cancelling that kasbon opens it again. Cash handed to the owner
(`cash_moved` / `withdrawal` out of a drawer) runs through the same states: an owner who did not
record it answers `matched` or `missing` in Perlu dicek, and a missing one is settled the same way,
off `owner_draw` instead of a bank. A bank deposit is
outside the day limit, which is on store costs alone.

A month of a monthly cost (Biaya rutin) is settled by the store cost recorded in the same
command, at most the next month it falls due in, or skipped by an owner. A cost paid
every 3, 6 or 12 months falls due only in those months. The server also flags for Perlu
dicek (`sync/money-conflicts.ts`): the second cost recorded for a month already paid, or
skipped by someone else; a payment cancelled after it or its settlement was ticked
`matched`; a count that shrinks an unsettled difference, also when the earlier count
comes in later; and a cash store cost dated before a day its device had already reached, once
the costs that came in from that person that day are above the store's limit.

## Platform

- **Op sync:** `local` → `synced` or `rejected` (terminal); a refused change
  shows to its author until "Tandai sudah dicek". See
  `core/src/state-machines/op-sync-status.ts`.
- **Sync loop:** `idle` → `pushing` → `pulling` → `idle`, `backoff` on transport
  failure (`sync/loop-machine.ts`). Three token refusals over 10 min:
  `device_unrecognised`, re-enrol offered.
- **Device:** `active` → `revoked` (Blokir; deactivating someone revokes their
  personal phone). A revoked device erases itself on its next `DEVICE_REVOKED`.
- **Store:** `open` → `closed` once nothing is left there (`identity/store-closing.ts`),
  → `open` again with "Buka lagi"; one never used is removed. By the main owner, online.
- **Person session:** PIN unlock on the device; owner extras pulled after the
  server's PIN check and dropped on lock, switch or close.

## Who does what (preset roles)

| Place       | Kasir                                                       | Teknisi                                | Manajer                                         | Owner                                   |
| ----------- | ----------------------------------------------------------- | -------------------------------------- | ----------------------------------------------- | --------------------------------------- |
| Servisan    | intake, assign, price, handover; asks to cancel or discount | claim, work, propose price, take parts | everything, drops within limits                 | everything                              |
| Kas         | take payments, move and count own drawer                    | –                                      | + income, refunds, voids, Bayar nanti in limits | + settle counts, accounts               |
| Barang      | see stock, take parts, receive deliveries and transfers     | see stock, take parts                  | + count, correct, send, opname                  | + buy, bills, returns, settle transfers |
| Perlu dicek | –                                                           | –                                      | requests and counts they may act on             | everything                              |
| Gaji        | own statement                                               | own statement                          | + kasbon                                        | everything                              |

Each employee can do the whole job on a phone or a PC: every place above has a
phone screen (`<module>/screens`) and a PC page (`<module>/desktop`) over one
shared hook.

## Flow decisions (2026-12-01)

Put to Joseph after this map was drawn; he agreed to 1, 2, 4 and 5.

1. Selesai on a servisan someone else holds takes it over, so the commission
   goes to whoever finished it. Since 2026-12-09 it stays with whoever first
   finished it: reopening a finished repair and finishing it again takes none
   (`repair/paid-work.ts`).
2. A phone never collected gets an owner-only end state besides handover
   (Lepas HP, above).
3. Not wanted: warranty claims stay at the store that did the repair.
4. The Kasir preset receives supplier deliveries and transfers.
5. An order that came over its quantity waits in Perlu dicek until checked.
