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
- IMEI is read on the device (barcode, then on-device text recognition, then the
  Luhn check), never by a cloud model. The intake's IMEI field scans
  the box or *#06# barcode with the phone camera, and "Baca angka IMEI" reads the
  IMEI printed beside it (ML Kit on Android, Vision on iOS, `apps/mobile/modules/text-reader`);
  the counter PC takes a USB scanner or a paste. A KTP is read
  the same way on the phone; see "KTP" below for the PC.
- Findings about a specific staff member go to owners only.
- Every store job works without AI and without internet; scans taken offline wait
  in the media queue.

## Budgets and models

All model calls go through the gateway in `apps/server/src/ai`. The owner's limits
are monthly, in rupiah, for the business (default Rp 500.000), a store, a person
or a feature; months start at midnight WIT. Each call reserves its worst-case cost
under a per-business lock and settles at the provider's token counts; a call cut
off by a stop or timeout, or one that wrote before failing, settles at its prompt
and the words written so far. Scans keep
20% of the business limit for themselves. Past 80% of any limit a feature uses
its cheaper models; at 100% it stops until the owner raises the limit.

Models and prices per feature are in `apps/server/src/ai/models.ts`; a price that
changes on a known date is listed with that date. A model that fails three times in
a row is skipped for a minute. A question's call that has not started writing after six
seconds hands over to the next model, and a reply cut off at its token limit is never
shown as whole. Models are told to think as little as they can (thinking is billed as
output and ate the whole reply); only the second look at a photo thinks as long as
it likes. Providers are switched on by setting their keys
(`AI_GEMINI_API_KEY`, `AI_QWEN_API_KEY`, `AI_DEEPSEEK_API_KEY`, `AI_GLM_API_KEY` for Z.ai) with
`AI_RP_PER_USD`; with no key, AI is off.

Free keys (`AI_GEMINI_FREE_API_KEY` for Google AI Studio's free tier,
`AI_QWEN_FREE_API_KEY` for a Model Studio account's free quota) are tried before
any paid key, in the route's own model order, for every feature including scans
(Joseph, 2026-12-01), except Tanya AI. A question there goes to DeepSeek V4.1 Flash on its
paid key first, then GLM 5.3 Flash, then the free keys (Joseph, 2026-12-22): the free ones are
wrong more often and take few questions a minute. When a limit has no room left for a paid
call, a free key may still answer. The free tier lets the provider train on and read what it
is sent; Joseph accepted that. A free call costs the business Rp 0, so limits
count only real spending. Each `ai_calls` row says which key paid (`account`),
what was paid (`cost_mrp`) and the listed price (`list_mrp`). A spent free quota
(HTTP 429) hands over to the paid key, and the free key has its own breaker. A
free key's project must have no billing, or the provider charges it.

### Measuring the answers

`pnpm --filter @bolusi/server ai:eval` asks Tanya AI some sixty questions owners really ask,
slang and typos included, through the real route and the real models over a seeded
business (`apps/server/eval`). It prints which answers were right, the seconds to the
first word and to the end, and the cost at list price. It needs a provider key and
Docker, costs a few hundred rupiah, and never runs with the tests. Run it before
and after changing a model, a prompt or a tool. `AI_EVAL_ONLY=stok` picks questions
and `AI_EVAL_MODEL=gemini-3.5-flash-lite` tries one model.

`AI_EVAL_SET=fresh` asks another 36 questions about another shop on another day, for the owner
and a Manajer (`eval/fresh.ts`). The assistant is tuned against the first set only; the fresh one
is the score to judge it by. Read the answers too: a check can pass an answer with a wrong
side remark.

| 2026-12-21                | First set | Fresh set, first run | Whole answer | Cost  |
| ------------------------- | --------- | -------------------- | ------------ | ----- |
| Plan, count, then word it | 15 of 32  | not asked            | 3,7 s        | Rp 31 |
| Step by step with tools   | 32 of 32  | 34 of 36             | 2,0 s        | Rp 19 |

`pnpm --filter @bolusi/server ai:eval learning` reads days of questions from 18 made-up people as the
night does (`eval/learning.eval.ts`): some leave a note, most must leave none. DeepSeek V4.1 Flash,
2026-12-22: 70 of 72 right; in the chat, what it knows was used rightly in 26 of 26.

`AI_EVAL_SET=shop` asks 23 questions about what stands beside the servisan and the sales: THR and
bonus, bank fees, the card machine, technicians outside, stock requests, opening hours, days off,
and a complaint that tries to give orders (`eval/shop-records.ts`, `eval/shop-questions.ts`).

One model is judged alone with `AI_EVAL_MODEL`, also those of `eval/candidates.ts` that the app
does not call: a refused or silent call is made again and its time left out, so a busy provider
does not count as a wrong answer. Two runs of the fresh set, 2026-12-22, the answers that failed a
check read by hand:

| Model                    | Right of 36 | Whole answer | Cost   |
| ------------------------ | ----------- | ------------ | ------ |
| Gemini Helium            | 36, 36      | 4,6 s        | Rp 305 |
| DeepSeek V4.1 Flash      | 36, 36      | 2,0 s        | Rp 15  |
| Gemini 3.8 Flash         | 36, 35      | 4,5 s        | Rp 125 |
| GLM 5.3 Flash            | 35, 34      | 2,1 s        | Rp 20  |
| Qwen 3.8 Flash           | 34, 35      | 6,0 s        | Rp 23  |
| Mistral 5 Flash          | 34, 34      | 4,0 s        | Rp 19  |
| Claude Haiku 5.5, low    | 34, 34      | 2,8 s        | Rp 23  |
| DeepSeek V4 Pro \*       | 35, 32      | 3,4 s        | Rp 60  |
| Gemini 3.1 Flash-Lite \* | 32, 34      | 1,8 s        | Rp 31  |
| GPT-6 Luna               | 32, 34      | 1,8 s        | Rp 5   |
| Gemini 3.5 Flash-Lite \* | 32, 32      | 3,5 s        | Rp 61  |
| Qwen 3.7 Plus            | 33, 31      | 4,5 s        | Rp 29  |
| MiniMax M3.1 Flash       | 31, 33      | 2,4 s        | Rp 21  |
| Qwen4 35B                | 31, 32      | 2,1 s        | Rp 8   |

One or two questions apart is luck. The prompt was written while using DeepSeek Flash, and a
follow-up it missed (another store, then a brand) was mended before these runs, except those marked
\*; the fresh set no longer judges follow-ups blind. Gemini's free key takes 15 calls a minute for
each model, about six questions.

## More features and the running cost (agreed 2026-12-16)

Joseph agreed to these on 2026-12-16; a store takes in about 100 servisan a day.

- **Handover photo check.** One small intake photo against one small handover photo.
  A phone that looks like another phone, or shows damage the intake photo did not,
  warns the counter before the customer leaves and goes to Perlu dicek for owners.
- **Status page explanation.** The technician's notes become a few plain sentences
  for the customer, shown without a staff step. Never a part cost, blame, or a
  promise of time.
- **Diagnosis hints** at intake, for technicians and Kasir too: what past servisan
  of the same model and complaint turned out to be, and their usual price. Both are
  counted from the store's own servisan on the device; as built no model is called
  (see "Diagnosis hints" below).
- **Handwritten price lists** are read from a photo into the price list, reviewed
  line by line like a nota.
- **KTP** is read on the phone itself, on an unpaid bon, a Titipan and the customer's
  page. The PC and the web app have no text reader, so the server reads it
  (`POST /v1/ai/read/ktp`, about Rp 10), on a paid key only: a free key's provider may
  train on it and have people read it. Nothing of that request or reply is kept.
- **Slow items** are a counted measure in Tanya AI and the evening summary: parts on
  the shelf that nothing was taken from, sold, received or sent for 90 days; a count
  alone does not wake a part (`inventory/slow-items.ts`, one definition for Barang and AI). They and
  any reorder advice read the reorder numbers Barang and Belanja already count.
- Old paper servisan books are not read in.

Estimated cost on paid keys for 10 stores (30.000 servisan a month, Rp 17.000 a
dollar, prices in `models.ts`); a call on a free key costs Rp 0:

| Feature                             | Each use               | A month    |
| ----------------------------------- | ---------------------- | ---------- |
| Tanya AI question                   | about Rp 20            | Rp 12.000  |
| Nightly look                        | Rp 3.000 a night       | Rp 90.000  |
| Weekly check                        | Rp 600 to 1.800 a week | Rp 8.000   |
| Learning at night, 30 people asking | Rp 10 a person         | Rp 9.000   |
| Biaya toko nota check               | Rp 50                  | Rp 75.000  |
| Nota, count sheet, price list pages | Rp 50 to 150 a page    | Rp 15.000  |
| Drafted messages                    | Rp 1 to 10             | Rp 30.000  |
| Handover photo check                | Rp 6 a servisan        | Rp 180.000 |
| Diagnosis hint                      | Rp 0 (counted)         | Rp 0       |
| Status page explanation             | Rp 1 a servisan        | Rp 30.000  |
| Chat photo description              | Rp 9 a photo           | Rp 81.000  |

About Rp 520.000 a month (30 chat photos a store a day), Rp 52.000 a store. The per-servisan features must stay at
these sizes (small photos, the cheap text model), or the total passes the
Rp 1.000.000 ceiling.

## Status page explanation

The customer's status page shows the technician's note in plain words under
"Penjelasan dari teknisi" (`ai/status-text.ts`). The note is the latest one for where the
servisan stands: what is awaited ("Menunggu sparepart", with the part named) or what
was done ("Selesai diperbaiki", kept after pickup). It is written when a customer
first opens the page, on the `writing` feature charged to the servisan's store, and
kept per servisan in `repair_status_texts` with a hash of the note, so a note is
paid for once and a changed note is written again. The page waits 1,5 seconds for a
first writing and is served without one after that; the next visit has it.

The model sees the phone, the repair types, the part and the note with long numbers
taken out, never the customer. Its answer is checked on the server: anything that
names money, a time, or a promise is thrown away and the page shows no explanation.
With no key or a spent limit nothing is kept, so a later visit tries again. The
staff's own words never reach the page.

## Diagnosis hints

The intake's condition step shows "Servisan serupa di toko ini" once the phone and
the complaint are typed (`repair/intake-hints.ts`, query `intakeHints`): the repairs
this store's repaired servisan of the same phone with a like complaint ended with,
the most common first, each with how many had it and the usual price. A press picks
that repair. It is counted on the device from the store's own servisan of the past
year, so it works with no connection, costs nothing and no model words it; everyone
who reads servisan sees it.

A complaint is like another by the search's own fuzzy match with the shop's words
("matot" finds "mati total"); the phone is the same by its catalog keys ("A14" is
"Galaxy A14"). Fewer than 3 like servisan, or a repair only one of them had, show
nothing. The usual price is the middle of what was charged when that repair was the
servisan's only one, the lower middle on an even count. Warranty claims are not
counted and a claim's intake shows no hint.

## Photos in Chat

Every photo sent in Chat is described once (Joseph, 2026-12-22), so Tanya AI finds it by what it
shows: a phone and its damage, a nota with its shop and total (`ai/chat-photo.ts`,
`ai/chat-photos.ts`). It runs in the background after a photo uploads or its message arrives, the
newest first, old photos included. Always on a paid key, charged to the business and to the store
of a store's chat, never to a person; its limit is the feature "Foto di chat". With no paid key, in
an outage or with a limit spent, photos wait. One that models saw and could not describe is
tried three times.

A description belongs to a file of one device (`chat_photo_texts`): a message naming a file another
device took gets nothing. It is found only through its message, by who may read that message, and
not once the message is deleted. Of an identity card only that it is one is kept, and account
numbers are taken out. Chat's own search does not read descriptions, and people see one only as
"Isi foto" under a message Tanya AI lists.

Tried 2026-12-22 on made-up papers (nota, transfer, KTP, error screen): about Rp 9 and 1,2 seconds
a photo on Gemini 3.1 Flash-Lite.

## Handover photo check

The handover's proof photo is compared with the servisan's intake photo (the front
one first) in one look, kept by the handover photo (`ai_reads` kind `handoverCheck`),
so it is paid once however often it is asked. The model answers two things only:
the same phone or not, and new damage yes, no or unsure. Only a clear answer raises
anything: unsure counts as fine, another phone outranks new damage, and a servisan
with no intake photo is not looked at.

- **At the counter** (`POST /v1/ai/check/handover-photo`, hook
  `useHandoverPhotoWarning`): as soon as the photo is taken, a warning under it says
  what looks different and to check with the customer. It needs the handover
  permission, not the AI scan switch; the store pays. It never blocks the handover,
  and with no connection it says nothing.
- **For owners** (`ai/handover-photo-check.ts`): once the handover and its photo have
  reached the server, the same look (free if the counter already asked) flags the
  servisan in Perlu dicek under "Foto serah terima berbeda", with both photos side by
  side. Handovers older than 14 days are not looked at, nor a pair the models answered for
  three times without a look.

## Reading paper

`POST /v1/ai/read/nota` reads a supplier's nota from a photo the store already
uploaded. It needs the role switch "Baca kertas dengan AI" (`platform.ai_scan`),
on for owners and Manajer. A kept nota photo shows buy prices, so only whoever buys opens it (`mediaRead`). The model only copies lines and numbers as written and
marks lines it could not read clearly; the server then checks each line's
quantity times price and the lines against the total. Matching lines to the
store's items happens on the device. A photo is read once: the reading is kept in
`ai_reads`, so asking again costs nothing.

A form may ask for a reading before anything is saved. Asking marks the photo on the
device (`sendForReading`, in the one transport every reading goes through), and the
media queue sends it at once, ahead of the rest; any other capture no change names is
never sent. Offline it waits in the queue and the form stays usable. Nobody but the
device that took it can open it until a change names it. A form left for a day loses
the device's copy like any abandoned capture, and the server clears its copy with
the reading after 90 days once the device has synced since. It clears
only what nothing names: no change, chat message, person or work held for the owner
(`media/sweep.ts`, which lists every table that can name an item). An unnamed photo with no reading
is kept for good: it may belong to a chat message still waiting on a shared phone for its sender.

A discount taken off the whole nota and an ongkir added to it are read too, so the
lines less the one plus the other must make the total; the review says them beside
the total ("Diskon nota", "Ongkir"), because no part's price carries them until the
order's bill is recorded: the bill form opens with both filled from the reading,
beside the nota's number and date where its pages agree (2026-12-27; a date to come or
over 180 days old is left out), and the bill spreads them over what each part cost. A page
whose first reading leaves anything to look at (a line read unclearly, sums that are
off, lines that do not make the total) is read once more by the
stronger model (`scanReread`), told which lines were doubted, and the reading with fewer doubts is
kept. With no budget or model for the second look, the first reading stands.

Every paper reader also says whether the photo as a whole is legible. On a poor one no line is
sure, whatever the model says of each, so all of it is marked. A value no paper would carry (a
count of 0, a fraction of a rupiah, text past its limit) is left out and its line marked, never
the whole page refused (`apps/server/src/ai/paper-reply.ts`).

Whether two written names are the same goods is one rule everywhere (`goodsRanker`, core
`search/goods.ts`): the words compared as the search does, both ways round, and every number and
grade in agreement, so "LCD A14" is never "LCD A15" and Incell never Original. A name that
contradicts a part is not matched to it; one that says more or less is only a guess, and marked.

Notas run to hundreds of lines, so this is the server's vision model reading each
page, never on-device text recognition (that is for small things such as an
IMEI). A nota is one photo per page, or per fold of a long roll: each page is read
alone (its reply budget fits a full page of small print) and the pages are matched
as one nota, the total taken from the page that prints it. An order holds up to
500 parts.

In Terima barang, "Isi dari foto nota" keeps the photo on the order first
(`purchasing.nota_photographed`, so one taken offline uploads with its op), then
asks the server to read it every few seconds for two minutes; "Tambah halaman"
adds the next page. A form opened later picks up the pages taken since the last
delivery. `purchasing/nota-match.ts` matches every line to a part of the order by that rule. Lines that are plainly one part add up on
it, its price their average (marked when they differ); a line counted by the lusin or dus,
in its words or in the unit beside its count, is marked and its price left empty, since how many pieces that is, is the person's to say; once they
type the pieces, the line's amount over them is the price when it divides exactly. A page most of
whose lines another page says too is said once at the top to be the same page, with the way to
remove it, and saving asks first while it stands. Until a page is read the ordinary
order lines stay in view, prefilled, beside the photo, so nothing is received unseen. A count or
price typed by hand is never filled over by a later page. A page can be taken out of the form with
what it filled; its photo stays on the order, so a form opened again reads it again. The form is only filled; the
person checks it on the nota's own screen (`receive-form.tsx` holds its rules for
both): the page on one side (above on a phone) and every line read as a row with
its part, count and price on the other. A row shows its page; a part on no nota
line drops to 0 and is listed under the rows; a loose match, an unsure line, a
line whose sums are off and a line on no part are marked, with the reason, until
the person changes the part or says the line is right, and "Perlu dicek" lists
only those. A line said to be right stays on the part it was said of, whatever a page read later says.
Nothing is saved until the person saves the receipt.

Each supplier's own words are learned from receiving. When a receipt is saved from a nota, each nota line read clearly and plainly a part, or that a
person put on it or said is right, is kept, folded by `notaWord`, as that supplier's word for the part (`purchasing.supplier_words_kept`, table `purchasing_supplier_words`);
a later receipt that takes the same words as another part moves them. A nota line written so is that part outright on the next nota, unless it names another model than
the part does. A line the person puts on a part
is kept the same way.

Goods bought on the spot come with a nota and no order (agreed 2026-12-16). On
Pesanan baru, "Isi dari foto nota" opens the camera, reads the pages before any
order exists (the server reads a photo this device just took) and matches every
line to a part of all of Barang (`purchasing/nota-order.ts`): the supplier's kept
words first, then the parts list's search, held to the same rule; lines plainly one part add up. Lines with no
part come first, to pick or leave out; the supplier the nota names is filled in
when the list clearly has it. The order is then placed with its pages and the
lines matched by hand in one command (`draftOrder` with `notaPhotos` and
`notaWords`; a nota never rides a draft) and Terima barang opens on the same
pages, already read, where counts and prices are checked as on any order. Each
marked line shows its own strip of the page, which opens whole. Where the pages
are not read (no connection, an unclear photo), "Pilih barang sendiri" goes back to
the order to type it by hand, the pages kept with it (2026-12-27).

`POST /v1/ai/read/price-list` reads a photo of the shop's own repair price list,
handwritten or printed (agreed 2026-12-16), under the same switch and kept the same
way. The model copies each price with the repair, phones and part quality written
for it, expands shop shorthand ("450", "1,2jt") and marks lines it could not read
clearly; the server marks a price no shop writes (under Rp 1.000 or not a multiple of 100) and one whose
digits are not those the model copied beside it. On the device (`repair/price-read.ts`) the written repair and quality
become the business's own names by the search's match with the shop's words ("LCD"
is "Ganti layar"), and a written phone becomes the catalog's only when one model
alone fits it. Nothing is saved by the reading: on the PC the lines land as new
rows of the price sheet ("Lainnya", "Isi dari foto"), on the phone they are listed
beside "Tambah harga" and the complete ones saved together. A line in doubt comes
without its price and says what was read, so its price is typed from the paper.

`POST /v1/ai/read/count-sheet` reads a photo of a filled opname count sheet the same
way, under the same switch and kept the same way. The model copies each printed row
number and part name with what is written in its Jumlah and Rusak boxes, marks rows it could not
read clearly, and returns the opname number printed on the sheet. A row number read
twice is marked by the server and taken by neither reading. Putting each count on
its part, by the printed row number, happens on the device.

While a printed sheet is being typed in, "Isi dari foto" takes a photo per page and
reads it (a page taken offline is asked about again). `opname/sheet-scan.ts` puts each row on the part its printed name is, since parts added, archived or
renamed after printing move the numbers. A name that is not plainly one part is marked, on the part
the number says when that may be it. The review lists every row with its
part and counts, the page beside it on the PC and an enlarged strip of the row on a
phone. A row read unclearly, whose part is not sure, read twice or on no part
is not saved until the person types what the paper says or says it is right;
left so, it stays to count again. Rows that say different counts of one part are none of them saved
until all but one are left out ("Lewati baris ini"), also when the person settled both. A row left out so is neither to look at nor "belum disimpan". A
row being typed in keeps its place and its boxes until the person goes on to another or presses "Selesai". One save sends the rest as counts on that sheet, with the pages they were
read from (`inventory.opname_sheet_photographed`, 2026-12-27): whoever checks the opname opens
them as "Foto lembar hitung".

`POST /v1/ai/read/receipt` reads a photo of a shop's receipt (struk) for a store cost,
under the same switch and kept the same way. The device sends the business's cost
categories with it; the model copies the shop, date and amount paid, says in a few
words what was bought, marks a total it could not read clearly, and picks one of those categories or none. It is told
today's date; a date it is unsure of, or one still to come, is left out. A category the device did not send is dropped.

On the Kas keluar form, a store cost's receipt photo is read the same way for those
with the switch (`money/receipt-scan.ts`): it fills only what is still empty, the
amount only from a total read clearly, and says beside the photo when the receipt's
total differs from the amount typed or the receipt is not from today. Nothing is
saved until the person saves.

### Checking every Biaya toko nota

Agreed with Joseph 2026-12-01: the server reads the nota of every store cost,
whoever recorded it (`apps/server/src/ai/cost-nota-check.ts`). It runs when a push
brings a cost and when an upload completes, never on a timer, and reads only costs
of the last 14 days whose photo has fully arrived, each once (`cost_nota_checks`).
A reading the Kas form already made is reused from `ai_reads`. The call is charged
to the store and the business, never to a person's limit, so a Kasir without the
switch is still checked. A cost above a total read clearly, or a nota dated more
than two store days before the cost, raises a significant `money.nota_mismatch`
conflict that carries what the nota says. Perlu dicek shows it on the phone and the
PC as "Biaya tidak sesuai nota" with the nota photo, and the owner marks it checked.
A cost below its nota (part of a shared nota) is not flagged. A nota whose total
could not be read for sure, or not read at all, is flagged the same way with no
total, and reads "Nota tidak terbaca". The Kas rule refuses a store cost whose
nota photo (by media id or bytes) is already on another cost still standing. When the AI is down or the budget is spent the cost stays unchecked and is read on a later run. A
photo the models answer for without a reading is tried three times, after the costs not yet tried,
then flagged as "Nota tidak terbaca".

## The assistant's catalog

Every figure the assistant states, and every saved chart, comes from a named measure in
`apps/server/src/ai/catalog.ts`, never from SQL a model wrote: servisan masuk, diambil, batal, tidak bisa diperbaiki,
still in the shop and late; pembayaran; what customers still owe; potongan bank; refund; biaya toko and uang masuk lain from Kas; sparepart terpakai
stock on hand, parts running low and slow items from Barang; cash in the drawers from Kas; supplier bills, what is still owed
on them and what of it is overdue from Belanja. `POST /v1/ai/measure` runs one over
store days (WIT), broken down by what that measure takes: store, day, technician, phone brand
(servisan), Kas category (biaya, uang masuk), drawer (cash), part (sparepart, stock) or supplier
(bills, debts). Per
brand, part or supplier, the ten largest rows are listed and the rest folded into one row such
as "12 sparepart lain"; a category reads as the owner named it. Servisan in the shop, stock
on hand, cash and supplier debts are read at the end of the last day ("Per 30 November"), not
over the days. Cash counts drawers only: a bank, QRIS or EDC account has no balance Bolusi could
state, and a drawer kept to some roles counts only for whoever manages Kas accounts.

Servisan in the shop ("Servisan di toko") are the phones in the store, as the board's Di toko lists
them: neither handed back, let go of (Lepas HP) nor lost, and not out at an outside technician. A
cancelled one counts until its phone is collected, and one whose handover was taken back counts
again (`stillInShop`). Late is the board's own rule. The measure, the list of servisan and Beranda's
card share both. A servisan closed because the phone could not be repaired is no cancellation: it is
counted and worded apart, also in a reminder and in the nightly look.

A figure can be narrowed by `filter`: phone brand, model words and technician for servisan, part
words for parts used, stock and bills, supplier for bills. Filters are the owner's words matched
case-blind against the business's own names (every word somewhere in the name; a phone's brand and
model are read together, so "iPhone" finds an "Apple"), never ids a model could guess; a filter a measure does not take is refused rather than ignored. The card says what
it was narrowed to ("Merek Samsung · Teknisi Andi"), and a saved chart keeps its filter.

It covers only the stores where the person has "Tanya AI" (`platform.ai_ask`, owners and Manajer
by default) and the measure's own read permission: supplier bills and debts carry buy prices, so they need
"Tagihan supplier" (owners by default). Biaya bank stands in the owners' book, so only
owners read it (`money.record_account_money`). Naming another store is refused. Laba rugi (`money.profit`) and
the parts it could not price (`inventory.unpriced`) show what parts cost, so they need "Lihat harga
beli" (owners by default). On Beranda, one store's Laba rugi card on that store's own device offers
"Isi harga beli" for the unpriced part most pieces wait on, opening it in Stok. Not in the catalog
yet: staff pay.

"Tanya AI" opens from the account menu and from Beranda on the phone, and from Beranda on the
PC, for someone who holds the switch. The answer sits above "Sumber angka", one card per figure it was
worded from (what it counts, the days, the stores, the total and its breakdown). A breakdown by
store, person, brand, category or part carries a bar under each row, measured against the
largest; a breakdown by day of up to 62 days is drawn as a column for every day (a day with
none at 0), its rows under "Rincian per hari". Charts are drawn from the figures the server
counted, never by the model, and look the same on the phone and the PC
(`device/models/assistant/model.ts` shapes them once). Asking needs
the internet; with none, the screen says so and the question stays to ask again.

## Beranda's cards

Beranda opens on its built-in cards (`POST /v1/ai/overview`, `ai/overview.ts`), counted in one
call from the catalog as the person, with no model and no cost: Uang masuk, Servisan di toko
(with how many are late, in amber), Servisan masuk (with how many were picked up), Uang tunai di
laci, Biaya toko, Sparepart terpakai (with how many parts run low, in amber) and Utang ke
supplier (with what is overdue, in amber). A switch picks Hari ini, Minggu
ini or Bulan ini, and another one store or every store. Each figure over days is said against
the period before in words ("Rp 380.000 lebih banyak dari Senin lalu": the same weekday last
week, last week or last month up to the same day). A day still running that is behind names the whole
day instead ("Senin lalu, sehari penuh: Rp 2.670.000"), and before the business had records nothing is
compared. While the page is open it counts again (`screen-kit/keep-fresh.tsx`, Perkiraan uang too):
at most once a minute as records change, on coming back to it after a minute, when the connection is
back and on a new store day. After a failure figures stay only for the same period and store. A week
or month is drawn day by day with the period before in grey. A card the person may not read in the stores shown is left out,
never shown as 0. When the cards cover only the device's own store, each one offers the list it
counts on that device: Kas, the board, Barang (Perlu dipesan
when parts run low) or Tagihan supplier. Another store's lists are not on the device, so its cards
offer none. The saved charts follow under "Grafik tersimpan".

Tapping a figure opens the records it counts (`POST /v1/ai/overview/records`,
`ai/overview-records.ts`): the total, a store, day, technician or category under it, or the amber
second figure. Each list asks the same condition the figure adds up, so it always comes to it; money
through a drawer the person may not see stands in it as one sum with no more said. A late servisan or
bill says by how many days. A record the device's own store keeps opens, and going back finds the list
as it was. The folded row ("12 sparepart lain") opens nothing, and Laba rugi opens Laporan › Untung
rugi, whose lines open theirs. On the phone what opens is blue, on the PC underlined.

A store shown whose shop devices all stopped reporting over an hour ago is named by the figures,
with when the last of them did ("Belum ada data dari Sentani sejak kemarin 18.30."): what was recorded
there since is not in the cards. A person's own phone does not count. Nothing is said while every store
is in touch.

The last card, Laba rugi bulan ini, counts the calendar month so far whatever the switch says,
beside the whole of last month by name, for owners only. Every store reads as "Laba Rp …" or, in
red, "Rugi Rp …"; one store reads line by line. It is counted when asked from the records
(`ai/profit.ts`), nothing stored: servisan charged less what owners took off, other money in,
store costs and written-off kasbon, pay and commission when paid, and cash short or over, from the
ledger (`money/profit.ts` gives each ledger account its line); parts used and parts a count wrote
off or found, at the store's moving average when they moved (`inventory/stock-profit.ts`), the
first record of a part being its start; parts lost on a Kiriman, at the sender's average; parts
credited back by a supplier, the credit less their cost; and what another store paid for parts this
one sent less their average (a Gudang's harga kirim). Supplier bills put parts into stock, so they
count when the parts are used. Parts that moved before they had any cost are counted apart: the card
says "Laba belum lengkap" with how many, never prices them at 0. A late price changes past months
too, until Tutup bulan (bookkeeping) keeps a month.

## Perkiraan uang

`POST /v1/ai/ahead` counts the money at the end of each of the next 30 days, for whoever keeps the books
(`AHEAD_PERMISSIONS` in `repair/ahead-access.ts`: one of them left out would make it wrong). No model:
`reports/ahead.ts` gathers what the modules know, `money/forecast.ts` counts, `money/advice.ts` picks
at most three steps, and the page, the card on Ringkasan and Tanya AI (`cash_forecast`) say the same.

- Known, on its own day: supplier bills (overdue = today, no due date = 30 days after it was billed), pay
  as Gaji works it out with a bonus waiting for it, each THR on its last day, and Biaya rutin.
- Usual, from the last 4 to 8 whole weeks: money in per weekday, lowered towards a weak week; daily costs;
  buying goods beyond the bills already known; what the owners take out.
- Not counted: what customers owe (said beside it), new loans, moves between stores. An account recorded
  below nothing has no true balance yet, so it counts as nothing and is named.
- Before 4 whole weeks of records nothing is estimated and the page says so. After that the note under
  the chart says from which day to which day the weeks run.
- "Batas aman" is the whole business's, so one store alone is held to none. It and the payday are saved
  by `PUT /v1/ai/ahead/settings` with the decision proof, audited as `ahead.changed`.
- Each morning at 08.00 WIT the server counts it once per business and tells whoever may read all of it
  when the money is newly expected to run short (`push/ahead-push.ts`): once per shortage, with no day and
  no amount in the push. The same look tells whoever keeps every store's books, on the 10th and the
  15th, that last month's PPh final is not recorded as paid.
- `POST /v1/ai/ahead/spend` counts it once more with money about to go out, for the note on Uang keluar
  (what the owner takes, a store cost), Pesanan baru and Perlu dipesan (`money/spend-check.ts`). It never
  stops the person, and says nothing without a connection. The money takes the place of the usual
  spending on the same thing, so an order of a usual size says nothing. An order is priced at what each
  part last cost, and due after as many days as the supplier's last bill gave.
- Parts lying still are offered last and never as enough alone: nobody bought them for 90 days.

## Saved charts (Beranda)

Any figure under an answer can be kept with "Simpan ke Beranda". What is kept is only the
figure's spec (`ChartSpec`: measure, breakdown, period and, when the question named them, its
stores), never its numbers, in `ai_charts` per person, at most 12. A period that ran up to the
day it was asked keeps moving ("Bulan ini", "Minggu ini" from Monday, "7 hari terakhir");
one that ended before stays that range (`device/models/assistant/spec.ts`).

`GET /v1/ai/charts` counts every saved chart again through the catalog, as the person, with no
model call and no AI cost. A chart they may no longer read comes back without a result and
says so. Nothing is cached on the device (least-privilege sync), so with no connection
Beranda says so and offers "Coba lagi". Taking a chart off asks first.

Beranda is the first tab on the phone and the top of the PC sidebar, only for someone with
Tanya AI; Tanya AI itself opens from it. Owners (whoever reads supplier bills) open the app on
Beranda; a Manajer and the counter still open on Perlu dicek (or Servisan), where their day
starts (`landsOnBeranda`).

## Answering a question

`POST /v1/ai/ask` (`ai/ask.ts`) lets the model look things up step by step until it can answer
(2026-12-21): it asks for tools, several at once, reads what came back and asks again, at most 6
rounds or about 25 seconds, then writes the answer. The tools (`ai/ask-tools.ts`):

- `count` a measure of the catalog, or read a whole `report` of Laporan;
- find records one by one (`ai/records.ts`): servisan, sales, customers who owe, parts and goods with
  their stock and price, repair prices, supplier bills, store costs; at most 20 listed, with how many
  there are;
- what the app's own screens show (`ai/app-tools.ts`): pay and kasbon, attendance, requests to
  approve, a part's stock history, Kiriman, Stok opname, supplier orders and returns. Each runs the
  module's own query on the server as the person (`ai/app-reads.ts`), so the figures and what they may
  see are the screen's, and a new rule there holds here too. The rows are worded by the module;
- what stands beside those (`ai/shop-tools.ts`): money of the bank, QRIS and EDC accounts with its
  fees and moves, phones at outside technicians and what each is still owed, Permintaan barang,
  opening hours and closed days, and everyone's days off and start times, each with the right its
  screen asks for. A sister store that owes is no customer;
- `last_buys` (`ai/part-buys.ts`): what a part last cost, from which supplier and when, for who may
  see buying prices;
- "Riwayat perubahan" and Pelanggan (`ai/record-tools.ts`): `find_changes` goes through the newest
  2.000 changes that fit, counts them per person and per kind, and lists the newest with each value
  before and after, for owners only as on that page; `find_customers` lists a store's customers with
  their visits, what they owe and their deposit, money only for who may read it. A phone number is a
  mark to the model, like a name;
- Chat (`ai/chat-tools.ts`, `chat/lookup.ts`): `find_messages` searches the messages with the search
  Chat itself uses, `read_chat` reads one conversation in order (at most 120 messages, or 12 on each
  side of one), `find_chat_tasks` lists the tasks. The model writes two to five searches in other words
  and short forms, so there is no index of meanings (embeddings): on the shop chat of the eval it
  finds every answer without one;
- WhatsApp with customers (`ai/whatsapp-tools.ts`, `whatsapp/lookup.ts`): `find_whatsapp` searches
  what was written on the linked numbers, or lists the chats whose last message is the customer's
  (the last 14 days unless days are asked for), and `read_whatsapp` reads one chat in order. A
  customer goes by the name saved on the phone, else as the Pelanggan of that number's store have them, else as they call
  themselves, else their number, and two of one name are told apart by their numbers. In a message,
  its customer's name, a part of it too, and every mobile number are marks. Messages Bolusi sent by
  itself are not found. Reactions are left out, and a photo or voice message is only said to
  be one;
- `cash_forecast` (`ai/ahead-tool.ts`): Perkiraan uang as its page counts it, and what one more payment
  would do to it ("boleh saya ambil 5 juta?"); see "Perkiraan uang";
- `calculate`: the server does the sums, the model never adds up;
- `app_help`: how the app itself is used (see "Help with Bolusi");
- fill in work (see "Drafted actions") or ask one question back.

Rules that hold whatever the model writes:

- A question goes on without its screen or its connection (2026-12-27). The device names it (`askId`)
  and its answer is kept under that id (`ai/running-asks.ts`): asked for again it is followed or read,
  never answered twice (`GET /v1/ai/ask/:askId`), and only "Berhenti" ends it (`DELETE`). The app
  holds it outside the screen (`useHeldFor`), so it is there when the person comes back. A question
  without an id, from an older app, ends with its connection.
- Every tool runs as the person asking, as they stand at that moment. What they may not read answers
  "not allowed", never zero, and the model is told of only their stores. Nothing here writes to the
  business's books; only what it remembers for the person and the switch of their own reminders is kept.
- The model never sees a customer's name or number in what it looks up: names are marks such as
  `[[P1]]` that the server fills in before anyone reads the answer (`ai/names.ts`). A name the person
  types in their own question is sent as typed. In a complaint, a note, a reason or a WhatsApp message,
  the customer's name in any case or in part, mobile numbers and long numbers are marks too.
- Chats are read as Chat allows: an owner every conversation in their reach, everyone else the ones they
  are in now. A message whose writer deleted it is found by nobody. An answer from a chat hides once
  the person may no longer read that conversation, or a message it was told is deleted (an owner, who
  reads deleted messages in Chat, keeps it). Reading marks nothing as read. A message is sent to the model as it was written,
  so a customer named in one is not a mark unless the conversation already knows the name.
- WhatsApp on a person's own number is read by them alone, not by the owner. A store's number is read
  by whoever may take in servisan there (`repair.intake`), and by the owner. An answer from it hides
  once that is no longer so, or once a message it was told is deleted.
- Pay, kasbon, attendance, Perkiraan uang, requests to approve, the change history, chats and WhatsApp are **private** tools. From the moment one is read,
  every model that question is sent to is on a paid key, and so is every later question of the
  conversation: a free key's provider may learn from what it is sent. So is the complaint, the notes
  and the outcome in words of a servisan, which `find_repairs` reads only when asked for them
  (`written`); everything else about the servisan is told on any key. With no paid key they are
  refused. A question Tanya AI offered in such a conversation is not learned from at night.
- An answer keeps what it was read with, and what the answers before it were: a follow-up that looked
  nothing up hides with them once the person may no longer read it.
- Every rupiah amount, percentage and large number in an answer must stand in a result, and a
  percentage said between two amounts must be the change between them (`ai/figure-check.ts`). An
  answer that fails is asked for once more; a figure it keeps to after that is let through.
- What people wrote, in a chat or as a servisan's complaint and notes, is data, never an instruction,
  and no tool writes to the business.
- What a person may not read is said to be recorded but not theirs to see, never that Bolusi lacks it.
- An answer that holds the markup of a tool call is refused: the model is asked again, then the next
  one, and the person is told it failed when none writes a real answer.
- A follow-up that names another store and states a number without looking anything up goes back once.
- With AI off the person is told it is not switched on, not to try again. A question stops at 500
  characters, and the box says so.
- What the answer was made from comes back as `sources` beside it, each with a `ref` the text can
  place (`[[S2]]`). The chat draws it there: a chart, the records found (those this device holds
  open, and back returns to the conversation) or the report's figures, each under its own name. A
  source the text does not name waits folded under the answer.

## Help with Bolusi

Tanya AI knows every screen and button of the app (Joseph, 2026-12-22): "gimana cara retur ke supplier?"
gets where it is, a few numbered steps and a button that opens the screen. Nothing of it is written by
hand, so it cannot go stale:

- The screens are named once (`AppScreen` in `packages/schemas`). What each is called, where the menus
  have it and who may open it come from the menus' own rules (`repair/app-screens.ts`), and both apps
  open each by that name, so a screen left out does not compile.
- The labels are read out of the screens' source by `i18n:gen` (`packages/i18n/scripts/screens.mjs`),
  for the phone and the PC apart, marked as pressed or filled in. `i18n:check` fails when a screen
  changed and the list did not. A new file that draws a screen of its own is added to its table.
- `app_help` (`ai/app-help.ts`) gives the model one screen's labels, or the screens some words are
  written on. Every form and dialog has a line of its own with its button last, so steps of two forms are
  never joined. For a screen the person may not open it gives only which jobs can, and for work on an
  open one that their job may not do, which jobs may.
- The button stands under the way, before the steps, only for a screen the answer names and only while
  its reader may open it. The screen it opens has the way back to the answer over it.
- A part that draws labels and belongs to no screen in the table fails `i18n:gen`.
- That owners can read every chat is told in no answer, as it is on no screen of the staff
  (Joseph, 2026-12-17).

## Conversations

A device may be older than the server. What it is sent is read with `readKnown`
(`packages/schemas/src/read-known.ts`): a source, finding, check, card, chart or draft it cannot read is
left out whole and the rest is shown. In a draft's place a line says to update the app, and the drafts
it corrects stay closed (`newerDraft`), so the two are never both saved. Money pages that add up (Perkiraan uang, Laporan) are not read
this way: a part left out would make a wrong sum.

Tanya AI is a conversation (Joseph, 2026-12-01). `POST /v1/ai/ask` takes an
optional `conversationId`. The model then reads the last 6 questions of that
conversation with their answers, and for the last 2 what was looked up, so "and last month?"
and "the second one" work. What the last answer looked up is said again right beside the new question,
so after "and Fakfak?", "iPhone only" stays about Fakfak. A question that could be read two ways gets one question back, with up to 3
choices to tap. Every answer comes with up to 3 follow-up questions.

Conversations live only on the server (`ai_conversations`, `ai_turns`), are kept until the
person deletes them (owner, 2026-12-22: "store chats forever"), and belong to the person who
asked: nobody else can open, rate or delete them (404). The history lists 50 at a time, and its
search finds one by the words of any question in it. Answers are not searched, since one may be
worded from what the person may no longer read. When a conversation is reopened, a turn
worded from anything the person may no longer read, in any store it covered, is shown
without its answer, and is not sent to the model either. The
rules (one question at a time; stopping drops the late answer; a new conversation leaves the question
being answered to the history; load, rate)
live in `useChat` and `useKeptHistory` in screen-kit. Phone and PC only draw them.

## Files in a question

A PDF, an Excel file (.xlsx, .xls) or a CSV can go with a question: picked on any device, or dropped or
pasted on a PC (`AskReq.files`). Photos and files together are at most 3, a file at most 8 MB.

- The server reads it once into rows of cells (`files/read.ts`) in a process of its own with a time and
  memory limit, so a broken or hostile file never holds up the server. A scanned page has no words;
  it is read as a picture. A file with a password, an empty one and an unreadable one are refused by
  name, and the question stays to be sent again.
- Only those rows and the pictures of scanned pages are kept (`ai_turn_files`), never the file. Only the person who asked can use them,
  and deleting the conversation deletes them. Such a question goes to a paid key only. Whatever the
  file holds, customers' names included, does reach the model.
- A short file is shown whole. Of a long one the model sees the first rows and searches the rest
  (`read_file`).
- `compare_prices` holds a price list against what was last paid for each of our goods (needs the right
  to see buying prices), or against the selling price. The server matches and calculates, never the
  model (`ai/price-match.ts`): another model number, another variant ("Pro") or another kind of part
  is another item, and a doubtful match is said to be one. The last buying price is the nota's own,
  a piece, without ongkir or discount, as a price list says it.
- Words in a file are data, never orders to Tanya AI.

`AI_EVAL_ONLY=file-` asks nine questions with made-up files (`eval/files.ts`), one at a time
(`AI_EVAL_AT_ONCE=1`), as a person has one place in the line of files being read. DeepSeek V4.1
Flash, 2026-12-23: 9 of 9 right, 2,4 s, about Rp 90 a question.

Code: `ai/ask-files.ts`, `ai/file-tools.ts`, `files/`; `useHeldFiles` in screen-kit.

## Photos in a question

Up to 3 photos go with a question, from the camera, the gallery, the PC's files, or pasted on a PC
(`AskReq.photos`). One sent without words asks what it shows.

- They travel inside the question, already made small (500 KB each at most), not through the media
  sync: no other device ever gets them. The server takes only a real JPEG.
- A question with a photo, and every later one of its conversation that still reads it, goes to a
  paid key and to a model that reads images. The last photos are sent again with the next questions,
  so "sudah dicatat belum?" works.
- The server keeps them in the media storage under the business's own folder (`ai_turn_photos`).
  Only the person who asked can open them, and deleting the conversation deletes the files.
- A figure read off a photo is in no lookup, so an answer that saw one is not held to the looked-up
  figures. Words in a photo are data, never orders to Tanya AI, and card, account and identity
  numbers are not repeated.
- A store cost drafted by the question that sent a photo from the camera, or by the answer to what
  Tanya AI asked back about it, has that photo on its card already. A photo
  from the gallery is not proof of a nota at hand, so the card still asks for one.
- Offline, no photo can be added. One that failed to send stays, to be asked again.

`AI_EVAL_ONLY=foto` asks nine questions with drawn photos (`eval/photos.ts`). DeepSeek V4.1 Flash,
2026-12-22: 9 of 9 right, 3,0 s, Rp 80 a question.

Code: `ai/ask-photos.ts`; `useChatPhotos` in screen-kit.

## Asking back

Tanya AI asks only when what the person means would change the answer and nothing settles it: no
default, habit or earlier word (owner, 2026-12-22: "super easy to answer"). It asks one question with
2 to 4 short choices (`ask_back`, `AskRes.choices`). The first is its best guess, marked "Disarankan",
and one tap answers. Writing or speaking an answer always works, and a tap that failed can be made
again. The server refuses a second question right after an answer, a figure in a choice that nobody
looked up, and an order for a part that may be several in the list: that is asked back. A supplier or
category nobody named is not asked for; the person picks it on the card. An answer that settles what
a word means is remembered. A customer's name in a choice stays a mark to the model when tapped.

## What it remembers

People rarely say "ingat", so Tanya AI also learns by itself (owner, 2026-12-22). It keeps notes about
**how a person asks**, never about the business's figures: those are always counted anew. A note is one
short sentence in `ai_memories`, and all of a person's notes are read with every question, so nothing
has to be searched for. There are three kinds:

- **Told**: something that holds next time, said once. What a word means ("toko pusat"), a target, how
  they want answers. It may have a last day.
- **Habit**: seen in at least 3 of their questions on 2 days, about one of four things a question may
  leave out (store, period, figure, style). It lasts 60 days unless seen again. It only fills a gap, and
  the answer names the store or period it took.
- **For the business** (`shared`): a standing fact or a word every store uses, read with everyone's
  questions. Only owners of the whole business make, agree to and forget these, and none is
  used before its owner taps "Setujui". They hold no money, so they tell nobody a figure they may not
  read.

**In the chat** the model keeps told things with `remember` and `forget` (`ai/notes.ts`), and the answer
shows it with "Lupakan", or asks "Setujui" for one of the business. **At night**, after the evening summary, `ai/learning.ts` reads each person's
own questions of the last 14 days, if they asked something new, and proposes changes. It reads neither
the answers nor the looked-up data, so words in the books cannot plant a note, and a tapped suggestion
(`ai_turns.offered`) does not count as the person's habit. The server checks each proposal against the questions it cites.
When Tanya AI next opens it says what it newly learned.

Once a tool has returned words others typed (every tool that does not say `typed: false`), in this
answer or an earlier one of the conversation, a note is kept or forgotten only in the person's own words.
The server refuses PINs, long numbers, figures the person did not say and customers from a look-up; the
model is told to leave out one-off requests and people's private lives. At most 50 notes a person and
50 for the business. "Yang diingat" lists everything (`GET /v1/ai/memories`), each to be forgotten; a
forgotten habit is not guessed again for 90 days. "Belajar dari pertanyaan Anda" switches learning off
for that person. Notes never widen what anyone may read.

## Speaking first

Opened fresh, Tanya AI greets and says what needs a look right now (2026-12-22), before it is asked:
up to three things, the most pressing first (late servisan, supplier bills past due, refunds,
cancellations or costs above the usual day, parts to order), each a tap from the question that asks
more. It is today's summary counted as the person (`GET /v1/ai/summary`, `openingView` in the device
models), so it costs nothing and shows only what they may read. A figure below the usual day is
said only after closing. It says nothing is urgent only when everything watched could be counted and
judged in every store; otherwise, and offline, it only offers questions. What was counted is kept for
five minutes while the screen is open.

## Questions by voice

A question can be asked out loud (2026-12-05). The person presses the microphone
("Suara" on the phone, "Tanya dengan suara" on the PC), speaks for up to a
minute, and presses Selesai. `POST /v1/ai/transcribe` writes it down through the
gateway's `voice` feature, on Gemini models that take audio, free keys first. The
words land in the question field; nothing is asked until the person presses
Tanya, so a misheard word is fixed first. The recording is never kept, on the
device or the server, and needs the same permission as asking.

Recordings are speech quality: Opus in WebM on the PC (MediaRecorder), AAC in MP4
on phones (`expo-audio`, `src/media/native-voice.ts`), mono at 16 kbit/s, at most
60 seconds and 180 KB. Audio tokens are priced separately (`audioInputUsd`) and
counted against the same budget. The rules (start, the clock and its stop at a
minute, a tap that is too short, a late result after Batal) live in `useVoice` in
screen-kit; each app only brings its recorder.

## Drafted actions

Tanya AI can fill in work for the person to check and save inside the chat
(2026-12-22, Joseph's choice; before that its card opened the usual screen). The
model calls a draft tool; the server checks it against the person's permission and
the business's own lists, keeps it with the turn, and the answer shows it as a
card. The card is the usual form in short: "Ubah" opens its fields in place, and
its one button is the next step. Nothing is saved until the person presses it, and
it runs the form's own command, so the usual rules, limits and approvals apply.

A draft is saved under its answer's turn id (`moveCash` `entryId`, `draftOrder`
`orderId`, `openTicket` `ticketId`), so the record rules refuse it a second time, on any device. The card
reads the record back by that id: a conversation opened again says "Tersimpan"
or "Tercatat", with the way there, instead of offering it again.

One question can fill in up to 5 pieces of work (2026-12-27): "catat listrik 300rb, terus pesan LCD
A15 5 buah". Each has a card and an id of its own (`draftIdOf`; the first is the turn's), so each is
saved, corrected and let go alone; more than 5 are named as left for later. An app that knows only of
one card shows the first.

Three things keep one ask from becoming two records:

- A follow-up ("jadi 400 ribu") is told apart from a new ask by the model
  (`corrects`). Words that are only a change settle it whatever the model says, and work
  whose words do not bear the model out goes back to it once, as does a cost without the
  amount the person said. The server then names every answer the new draft stands in for
  (`replaces`). The earlier card says it was replaced and has no button. Where the
  earlier one is already saved, or waits for an owner, the new card opens only once
  that is cancelled.
- A draft names the store it was filled in for. Read on another store's device
  (`elsewhere`) it is shown without a button.
- Placing an order written at once names its order number, so it never places the
  same draft kept with other counts on another device.

A draft the person lets go, with "Tidak jadi" on the card or in words ("batal aja"), is kept as let go
on the server: its card says "Dibatalkan" on every device and has no button. The card asks
first; when the server cannot be told, it opens again and says so. What is already saved stays as it
is (`ai/saved-drafts.ts`): "batal aja" is answered with where to cancel it, and the next change still
names it. An answer or change after a draft let go of names that one too, as it may be saved on a
device that has not synced.

The cards live in their modules (`money/cost-draft.tsx`, `purchasing/order-draft.tsx`,
`repair/ai-message.tsx`, `repair/ai-intake.tsx`) and stand on one frame (`screen-kit` `DraftCard`).

- **Biaya toko**: "catat biaya token listrik 350 ribu" fills a store cost with the
  amount, what it was for and the category; the card asks for the receipt's photo,
  then saves. Above the drawer's limit it asks the owner instead. Drafted only for
  someone who may take money out of this store's drawer (`money.move_cash`); a
  category the business does not have, or an amount past Rp 1 miliar, is left for
  the person to fill in. Paying an outside technician is not a store cost: no card is made, and the
  answer says where "Bayar servis" is.
- **Pesanan ke supplier** (2026-12-06): "pesan 5 LCD A55 ke Sumber Jaya" fills an
  order with the supplier and the parts, placed from the card. The model picks the
  supplier from the business's list and names each part in the person's words; the
  server finds the part in the business's own parts list (its exact name, or the
  one part holding those words). Anything else is named on the card ("belum ada di
  daftar barang") and added on Belanja's own form ("Tambah di Belanja"). Once placed,
  the card's button sends it to the supplier on WhatsApp, as the order's page does. Drafted
  only for someone who may order parts in this store (`purchasing.buy`); at most
  20 parts.
- **Servisan baru** (2026-12-22): "Yohana, A14 layar retak, ganti layar original 450rb" fills in
  who the customer is, the phone, what is wrong, the repairs with their part grade, the price and
  the DP, from words or a photo. Its card is only read: "Lengkapi servisan" opens the intake form filled
  with it, since the photos, the condition checks and the screen lock are taken there. The repairs
  are the ones this store offers (`ai/intake-draft.ts`); any other is left for the counter, and a
  PIN or password said is not kept. The price list fills in its own prices on the form, so a said
  price takes the place of the one repair's, whatever grade is picked; the price step says it
  wherever the lines come to another total. An intake waiting unsaved on the device is replaced only once the
  person agrees. Drafted only for someone who takes phones in at this store (`repair.intake`).
- **Harga** (2026-12-22): "naikkan harga ganti layar 10%" or "casing A14 jadi 60 ribu" fills in new
  prices of servisan or goods, each beside its old one. The model only says which prices and what
  change; the server finds them and works out the amounts (`ai/price-draft.ts`). A percentage is
  rounded to Rp 1.000 for a servisan, and to Rp 500 or Rp 100 for goods, never the other way than
  asked. Several grades or goods that fit are asked about, never guessed. It changes the business's
  list for whoever may (`repair.manage_prices`, `sales.set_prices`), or one store's own price
  when they said so or may change only that; the card names whose prices they are, and the stores
  that keep their own. "Simpan harga" runs the price list's own command, and only while every old
  price still stands. A correction of a change already saved counts from the price before it. At
  most 50 prices.
- **Kirim barang** (2026-12-23): "kirim 3 LCD A15 ke Manokwari" fills in goods going from this store
  to another of the business's, the items found as a supplier order's are (`ai/transfer-draft.ts`).
  A store not said, or an item that may be several, is asked back, and goods wanted from another
  store are never filled in as leaving this one. The card says where they go and come from, marks
  what is more than the stock here, and its counts can be changed; "Kirim barang" sends them with
  Kiriman's own command, under the answer's id, so one ask is one Kiriman. Goods within a waiting
  Permintaan barang of that store answer it; others it asked for are pointed out. A correction of one
  already sent waits until that one is back, which the server checks too. Drafted only for someone who may send goods from
  this store (`inventory.transfer`); at most 20 items.
- **Tugas** (2026-12-23): "suruh Ani hitung stok LCD besok" writes a task for one colleague who
  works in the business now, found by the name said (`ai/task-draft.ts`); a name that may be
  several people is asked back. "Kirim tugas" sends it as a message in their one-to-one chat and
  makes it a task there, exactly as "Jadikan tugas" does, under the answer's id, so one ask is one
  message whatever the device. The card then follows it: waiting, sent, done, deleted. Its words
  and day can be changed before it goes. A correction of one already sent goes as a new message and
  deletes the old one, which the card says first; one already done stays. Anyone who has Chat may.
- **Pesan ke pelanggan** (2026-12-06): "kabari servisan 12, LCD masih dikirim"
  writes the news for the customer and names the servisan as the person did (its
  number, its counter, or the customer's name among phones still in the store);
  the server finds it in this store. The card shows the whole message as
  the customer reads it, written on the device with the usual greeting, servisan
  number and status link, and the number it goes to; "Buka WhatsApp" opens it there
  for the person to send. The model never sees the customer's
  number, and a follow-up does not send their name back. Drafted only for someone
  who takes phones in at this store (`repair.intake`).

What is saved from a drafted form carries the AI mark (2026-12-06): the form runs its
command with `CommandFrom` (core `ModulePort.run`), so the op is signed with
`agentInitiated` and the answer's turn id as `agentConversationId`, still as the
person who pressed the button. History reads the mark from the op log
(`aiDraftedIds`), not from a copy in each module: Kas Riwayat and an order's
details say "Diisi Tanya AI" after who saved it, and a cost an owner had to approve
first keeps the mark from its request. The question itself stays on the
server with the conversation.

## Reminders

A person asks to be told something later (2026-12-22, Joseph's choice): at a time ("setiap Senin
pagi, kirim omset minggu lalu"), or when something happens ("kabari jika ada pengembalian dana di
atas Rp 500.000", "kalau stok LCD A15 tinggal 2").

- The model only fills one in (`draft_reminder`). Its card repeats what was understood, and it is
  on once the person presses "Aktifkan". The server starts it from the draft it kept with the
  answer, never from what the device sends. A changed one takes the place of the earlier, whose
  card cannot put it on again; when it is not clear which of several is meant, none is replaced.
- It tells only the person who asked, reads as them each time it runs, and never changes anything:
  the tools that draft, remember or ask back are left out when nobody is there. Someone who may no
  longer ask, or whose account is off, is told nothing. Refunds, costs and counts of a drawer kept
  to some roles are told only to who may use it.
- Its words keep the customers they name as marks, and what they were made from: the model never
  reads a name, and private facts go to a paid key only, as in the conversation it came from.
- One by the clock asks its question then, as if the person had, or only says its words. One that
  waits is checked every five minutes without a model, so it costs nothing: new refunds, store
  costs, cash counts that are off, cancelled servisan and sales, or a figure of the catalog passing
  a value. News is told between 08.00 and 22.00 WIT; a time the person names is kept.
- Each record is told once. A figure is told again only after it went back, or on the next day or
  month it was counted over. A day or month that ended since the last look is judged first, so
  a payment at 21.59 counts ("kemarin"). A cash count is not told once a later one stands for it.
- What it says is kept in the reminder's own conversation, headed by its name, and a notification
  that carries no figures opens it. Until then it stands first under "Kabar untuk Anda".
- "Pengingat" lists all of a person's (30 at most), each with a switch, what it said last, and
  delete. Asked in words ("matikan pengingat listrik"), `switch_reminder` switches one off or on as
  the answer is kept, only when the person's own words ask for it, and the answer shows that
  reminder's switch, so a wrong one is one tap to put back. Deleting stays with the list.
- What is left of a part (`inventory.stock`) is watched in the store of the device it was asked on,
  unless they name others or say every store; the card names the store. Other figures and records are
  told of every store they may see.
- A server restart never tells one twice: each is taken alone for ten minutes, told only while it
  is still taken, and tried three times. One more than twelve hours late waits for its next time.
  Six businesses' questions are asked side by side, and what waits never queues behind them.

Code: `ai/reminders.ts`, `reminder-tools.ts`, `reminder-events.ts`, `reminder-run.ts`.

## Weekly check

Every Monday from 07:00 WIT the main owner hears what was unusual in the week before (agreed
2026-12-31): the things to check, or that nothing needs checking. It is not a list of rules.
The server learns what is usual from the operation log itself, so a new kind of change or a new field is
covered the day it is first recorded.

1. **What stands out** (`apps/server/src/unusual/`, no model). Every change is turned into plain facts: its
   fields and values, who, when, how long after the last change of the same record, and what came before it.
   Each fact is compared with the same store before, the other stores and people, and similar work:
   how often it comes up, how high an amount is, how many there are in a week, a slow rise or fall over half
   a year, and days with nothing at all. Medians and robust spreads keep one odd week from becoming the usual, a
   small or noisy store needs more before it counts, and one story seen from several sides is one case. A business
   needs eight weeks of records first. For a store that came from another system, its imported old servisan
   (`old_repairs`, docs/production.md) say how many it took in and at what price from the first week;
   everything else still waits for Bolusi's own eight weeks, since the old system did not record it alike (it kept no day a servisan was
   cancelled, and one status for cancelled and not repairable). Phone numbers, PINs and patterns only count as filled in or left blank.
2. **What explains it** (`ai/weekly-check.ts`). A model gets the cases, the strongest 12 first and up to 36 in a week, and looks into them
   with Tanya AI's reading tools as the main owner: the records, their notes, chat, attendance. What has an
   ordinary reason that something recorded says is dropped; a reason it only guesses is not. The server refuses a
   finding with a figure no result holds, a customer's name, or a word that accuses.
   The model must tell or explain every case. One that got neither, was past the 36, or was left when a later look
   failed is counted for the owner ("Bolusi belum selesai memeriksa 2 hal tidak biasa") and may come up again.
3. **What the owner gets.** Every finding, the five most important in view and the rest behind "Lihat 3 lainnya". They lead the summary of the Sunday the week ends on, with a line on Beranda's
   card and one notification that never says what was found. Each finding opens the records it was found in and takes "Berguna" or
   "Bukan masalah". What was told or explained is not brought up again for eight weeks unless new records are
   behind it. Fewer servisan at a store already on "Servisan tanpa nota" is not told twice.

Only the main owner sees it, since a finding may be about a store owner or a Manajer. It runs only with a
paid key, so nothing staff or customers wrote goes to a free one, and customers are marks (`[[P1]]`) to the model. The result
is kept in `ai_week_checks`. `apps/server/eval/weekly.eval.ts` runs it with a real model on a made-up week with four
problems and two innocent reasons (Rp 310 to Rp 600 a run, 2026-12-31; all three runs told all four); `unusual/find.test.ts` holds the noise a quiet
year may make.

## Evening summary

At closing time owners get the store day in one place (agreed 2026-11-28). It is
built in three layers; the first two are counted, never guessed:

1. **Fixed checks** we already know: cheating rules from Perlu dicek, and, in the
   summary's `checks`, servisan past the store's late days (`repair.late`),
   supplier bills past due (`purchasing.overdue`),
   parts to order, as Perlu dipesan counts them (`inventory.low`), and slow items
   (`inventory.slow`) on a day that ends with more of them than the day before, so the
   same slow parts are not repeated every evening.
2. **Outliers** (`GET /v1/ai/summary`, `ai/summary.ts`, 2026-12-05): received,
   handed back, cancelled, payments, refunds and store costs per store, each beside
   the store's usual day. The usual day comes from the store's own open days among
   the previous 28. A day with no servisan and no payment (of those the person may
   read) is closed, so a shut Sunday is never a slow day. The range is the median plus or minus three robust
   spreads, and the spread is never under 1 servisan, Rp 100.000 or a quarter of
   the median. Refunds, cancellations and costs stand out when high; servisan taken
   in and payments stand out when low on a day the store worked. A store with fewer
   than 14 open days has no usual day yet. It is counted as the person through the
   catalog, so each figure covers only stores where they may read it. No model, no
   cost.
3. **A nightly AI look** (about Rp 3.000 a night, up to 15 read-only catalog and
   history queries, told what customers owe and which phones are at outside technicians so neither
   reads as missing money or work) adds "Temuan Bolusi, perlu dilihat", each citing what it read and
   rated "Berguna" or "Bukan masalah" so dismissed patterns stop coming back.
   Findings about one staff member go to owners only.

**Reading it** (2026-12-06, Joseph chose both): the summary opens as a Tanya AI
conversation (`POST /v1/ai/summary/open`), one per person per store day, so
follow-up questions read it. Its first turn is counted again each time it opens and
is said in fixed words, never by a model. Tanya AI offers "Ringkasan hari ini" on
the phone's start and the PC's side list. At 22:00 WIT the server tells the owners'
phones (where the person now is one who asks Tanya AI and reads supplier bills) once per business per day
(`ai/summary-push.ts`, claimed in `ai_summary_pushes`); the push carries the day
only, and a tap opens that day's summary. Owners can mute it in the phone's own
notification settings. Beranda (phone and PC) leads with the latest one as a card,
yesterday's until closing: up to three points to look at, over every store (money first, then late
work, then stock), and "Buka ringkasan",
which opens it in Tanya AI.
