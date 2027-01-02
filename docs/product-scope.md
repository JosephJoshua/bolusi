# Product scope: what the owner agreed

One section per feature, each dated. Where two sections differ, the later date wins, so
an early section can describe a slice that has since grown. "Decision" holds the October
notes everything started from. Read the sections you touch, not the whole file.

Before implementing a new scope, discuss the choices that are still open, then record the
agreement here. What the code does today is in `architecture.md` and the code itself.

## Slice 1 agreement — digital repair ticket (2026-10-25)

Agreed with the owner before implementation. This is the first usable slice; it
overrides the earlier "foundations first" ordering in product direction.

- **Outcome:** replace the paper ticket and WhatsApp tracking with a repair ticket
  from intake to handover, piloted in one store. Stock and customer payments are
  later slices; payments stay in the store's paper cash book until then. The
  ticket keeps a stable ID and quote total so a payment ledger attaches later
  without reworking tickets.
- **Intake (cashier only):** customer name required, phone encouraged but never
  forced. Device entered manually (model lookup later). Condition checklist,
  peripherals, complaint, itemized quote lines (parts/labour) and estimated
  completion. The customer leaves with a price that may change later. All 6
  intake photos are required. Customers who wait in the store get the same
  ticket and documents, since they may return for warranty.
- **Finding tickets:** offline search by name with Indonesian spelling
  tolerance, any phone format (08…, 628…, +628…), ticket number, IMEI and model.
- **Work:** a store queue; technicians self-assign or are assigned. Technicians
  never do intake. Each ticket tracks **repair outcome** (received, in repair,
  waiting for parts, repaired, cancelled) separately from **device location**
  (in store, returned to customer), so "cancelled, still in store" is visible.
- **Work photos:** besides the 6 intake photos the counter takes, technicians
  take at least one before photo to start work and at least one after photo
  each time they mark a repair done.
- **One device per job:** counter staff and technicians can each do their whole
  job on a phone or on a computer; nobody is made to switch devices mid-job. A
  PC without a camera or touch screen hands photos and signatures to a store
  phone (this hand-off may need a connection). Owners use either and see at
  least what staff see. Ownership video, when specified, is taken at intake.
- **Price changes:** after intake, each change is a new logged line with a reason
  and a "customer agreed" mark. Only the cashier or store owner applies changes;
  technicians propose.
- **Handover:** photo, signature and a printed final document.
- **Clients:** three over time sharing the offline core, logic and translations:
  the Expo mobile app (technicians, phone-only counters); an **Electron** desktop
  app for Windows counter PCs with its own DOM UI (see Counter PC app below); and
  a web app later for back-office work. A pure web counter was rejected: browsers
  cannot send raw output to dot-matrix printers and their offline storage is
  less durable.
- **Printing:** every ticket gets a repair order with store and customer copies.
  Documents are code templates in the repo (Crystal Reports is retired; no
  report-designer product). HTML/CSS pages print through the desktop app to any
  installed printer, any paper size, or PDF. An ESC/P text-mode renderer drives
  Epson-compatible dot-matrix printers on blank carbonless continuous paper.
  Owners edit store details and terms, not layouts.
- **UX:** screens follow user flows, not record editing; guided photo capture;
  search-first finding. Admin grids later get Excel-like in-place bulk editing.
- **No paid components:** use high-quality open-source libraries or build it.

## Counter PC app (2026-10-26)

Agreed with the owner before building the Electron app.

- **Its own desktop UI.** The counter is used all day, so the PC must not feel
  like a phone app in a window: real tables, mouse and keyboard, side-by-side
  panes. Screens are React DOM (Radix, Tailwind, TanStack Table); repair rules,
  queries, commands, search and translations stay shared with the phone. A test
  of the phone screens in a desktop browser was fast enough but read as a
  stretched phone list. The later web back office reuses the desktop parts.
- **Counter first.** v1 covers what the phone does today: enrolment, PIN
  switching, the board, intake, ticket, handover, settings, plus printing.
  Back-office screens belong to the web app later.
- **One-page intake** with sections (customer, device, condition, price,
  photos) instead of the phone's wizard, so keyboard users can Tab through.
- **Camera:** use the PC's webcam when present, otherwise hand the step to a
  store phone by QR.
- **Enrolment** works like a phone: an owner signs in once and picks the store,
  then staff switch by PIN. One PC belongs to one store.
- **Windows 10 and 11 only.** Electron and Chrome dropped Windows 7/8 in 2023;
  a store still on Windows 7 upgrades or uses a phone at the counter. Must stay
  responsive on 4 GB machines.
- **Install and updates:** a normal installer that updates itself from GitHub
  Releases. Unsigned for the pilot (Windows warns on first install).
- **Printing:** dot-matrix printers are USB and installed in Windows; the app
  sends raw ESC/P through the Windows spooler and HTML pages through normal
  printing. Templates are shared code owned by the printing work.

## Configurable intake lists and phone catalog (2026-10-26)

Agreed with the owner after slice 1's phone screens.

- **Editable lists:** intake condition checks, accessories left with the phone,
  intake photo angles, quick brand buttons and ready-by choices stop being fixed
  in code. The owner sets them for the whole franchise; a store may hide items
  it does not use. Edits happen on the owner's phone (later also the back-office
  web) and sync like any other change, so counters work offline with the last
  list they received.
- **History stays true:** a servisan keeps showing what was recorded at intake,
  even after an item is renamed or removed.
- **As built:** avatar menu → Pengaturan → Servisan → "Pilihan saat terima HP"
  (the avatar menu also holds "Ganti pengguna"). Rows reorder by dragging their
  handle; a store hides an item with its "Tampil di toko ini" switch, while
  "Hapus dari semua toko" removes it everywhere. Changing a list
  needs `repair.manage_intake_options` (tenant-wide, main owner); hiding items
  for a store needs `repair.hide_intake_options` (store owner, or the owner on
  that store's device). Built-in items keep their translated names until
  renamed. Every listed photo angle is required at intake, and a store always
  keeps at least one photo angle and one ready-by choice. Ready-by choices are
  day counts (0 to 60) plus an optional "Belum tahu". A list saved on
  two PCs that had not synced keeps what each added, removed or renamed; only where
  both changed one item does the later save win.
- **Phone catalog:** the owner chose to crawl GSMArena, slowly, including phone
  photos, knowingly accepting its terms-of-use and image-copyright risk. Models
  learned from intakes supplement it. The catalog syncs to devices for offline
  typo-tolerant model search; photos download only when shown.
  Built with these defaults: one request a second, slowing down by itself when
  refused, robots.txt obeyed; phones, tablets and watches all kept; learned
  models come from the store's own intakes. The model is typed first and a
  catalog match fills the brand. Specs are kept per model: the counter sees
  memory variants and colour choices, someone who repairs also sees screen,
  chipset, battery and charging, port, SIM, card slot and system.
- **Screen lock at intake:** none, PIN, password or pattern (drawn on a 3 x 3
  pad the way the customer draws it). It stays in the ticket's one passcode
  text as `kind:value` (`pattern:14789`), so no operation changed; older
  passcodes show as typed. Hidden on the ticket until someone taps to show it.
  Choice chips from lists that grow (colours, quick brands, accessories) scroll
  sideways in one row instead of wrapping.

## Cancelling a servisan (2026-10-26)

Agreed with the owner. Counter staff have kept a customer's cash by marking the
repair cancelled, so cancelling is an owner decision, as in the old system.

- **Owners only:** the store owner or main owner cancels, always with a reason.
  Cashiers no longer can; a cashier who needs a cancel asks the owner, who does
  it on their phone or with their approval PIN on the counter device.
- **Any time before handover:** a repaired phone can still be cancelled (the
  customer won't pay or collect), since only owners can do it.
- **Cancellation fee:** each store has two fees set by its owner in Settings →
  Servisan: before work starts and after work has started (a technician has
  started work on it at least once). Both start at Rp 0. The fee in force is
  filled in when cancelling and the owner may change it; the record keeps both.
  The store's fee never goes above the agreed repair price (Joseph, 2026-11-01:
  no customer pays more to cancel than to repair; with no price yet the store's
  fee stands). Most stores charge nothing, so a zero fee reads "Tanpa biaya".
- **Customer sees it:** the handover of a cancelled phone shows the fee owed
  ("Biaya pembatalan"), and the customer signs under it. The printed slip will
  show it too once printing lands.
- **Owners see every cancel:** a "Dibatalkan" view on the board, for owners
  only, lists each cancel with who, when, reason and fee, and flags a fee that
  differs from the store's.
- **Money paid after a cancel waits for an owner (2026-12-12):** a counter that
  was offline can hand over and take the bill of a servisan an owner already
  cancelled. The cancel stands and the payment is kept, which leaves the
  servisan overpaid. The server flags that payment to Perlu dicek ("Dibayar
  setelah batal"), and until an owner marks it checked only
  someone with the refund permission gives that servisan's money back.
- **Discounts are owners' too:** any line that lowers a price (a discount, or a
  negative adjustment) needs an owner, at intake or later. Counter staff and
  technicians can still raise a price or propose a part or labour; the counter
  can decline an owner's proposed discount but not apply it. A discount approved
  through a request needs the owner once (2026-12-25): whoever may change prices
  records the customer's yes on exactly that line and amount.
- **Any drop in what a customer owes is an owner's** (2026-10-27): a lower
  price, a lower or removed down payment, a lower cancellation fee. Every later
  module follows this rule (for example a POS discount or a refund).
- **A price change counts only once the customer agrees:** whether a technician
  proposes it or the counter enters it, a change waits ("Menunggu persetujuan
  pelanggan") and is left out of the total until the counter records the
  customer's yes; a no drops it. There is no applying without asking, and the
  phone cannot be handed back while a change waits. Technicians keep proposing,
  since they find the extra fault once the phone is open.

## Putting staff mistakes right (2026-10-29)

From PC exploratory QA round 2. Corrections are their own recorded steps, never
silent edits, and each one names who did it and what it was before.

- **Intake's record while the phone is in the store:** the counter (repair
  intake) can correct the customer's name and number, the phone (brand, model,
  colour, IMEI), its lock, the complaint and the accessories, with an optional
  reason. The history lists each change as before and after; the lock's code is
  never shown, only that it changed. After pickup the signed slip is the record,
  so nothing here can be changed.
- **Customers are never renamed under other servisans:** a correction renames
  the customer's record only when this servisan is the only one it names and it
  was never handed over. Otherwise, or when the typed details match another
  customer, the servisan moves to that customer (found, or made like at intake),
  and other servisans keep their own. The history must name the customer it
  moves to.
- **Warranty claims keep their phone:** a claim's brand, model and IMEI cannot
  change, and a handover with a claim on it cannot be taken back.
- **Taking a handover back is an owner's decision** (the cancel permission; a
  manager only within the cancel limit, against what the servisan charged): for
  a phone marked as handed over by mistake that is still in the store, within a
  day of the first handover. A reason is required. The handover photo and
  signature stop counting and payments stay; a payment booked to the wrong
  servisan is cancelled in Kas under its own rules. The warranty still counts
  from the first handover, the servisan can no longer be cancelled (it can only
  be handed over again), and its customer, brand, model and IMEI stay as on the
  signed slip. The day is judged by the later of when the device signs the undo
  and when the server receives it, so a phone clock set back cannot stretch it;
  an undo made offline and synced after the day is refused (Joseph 2026-12-01).
- **A mistyped cash move is voided by an owner** (adjust cash) with a reason,
  until a later count of the drawer was settled. The void dates back to the move,
  so a count taken after it reads as if the move never happened.
- **Checks at entry:** phone numbers must be callable (stored one way, 0812…),
  an IMEI must be 15 digits with a valid check digit, a retyped returning
  customer is reused, and PINs that are easy to guess (111111, 123456, common
  ones) are refused on every device. The server only sees PIN verifiers, so it
  cannot check this itself.
- **No payment method is picked for the counter** (2026-10-31): where the
  store takes more than cash, a payment, a DP or a debt paid later starts
  with no method, and it saves only once one is tapped. A store that takes
  only cash gets cash. A method switched off since it was picked is picked
  again, never booked to the drawer.
- **Intake drafts belong to the device** (Joseph, 2026-10-31): anyone signed in
  on that PC or phone can carry on with an unfinished intake. It shows who
  started it, and the servisan is recorded under whoever saves it. Drafts never
  sync.
- **Blind cash count for staff** (Joseph, 2026-10-31): Kasir and Teknisi type
  what they counted and never see "Seharusnya di laci" or the size of a
  difference (stricter since 2026-12-12: a figure shown after the check let a
  short drawer be counted away). The check says only "Pas" or "Tidak pas";
  off, they may recount once before saving. Owners and managers see the expected
  amount up front. Kas does not add up today's takings for them, and taking
  out more than the drawer holds is not refused for them, since the refusal
  would reveal the figure a try at a time; the next count shows the gap.
  Riwayat still lists each amount.
- **Cash dated before a count is flagged** (2026-11-28): a payment, refund or
  cash move that reaches the server after a count of its drawer, yet carries a
  time before that count, changed what the count should have shown. The server
  accepts it (offline work is real) and flags it; owners see it in Perlu dicek
  as "Kas berubah setelah dihitung" until they tap "Tandai sudah dicek". An
  owner's void is a PIN-proven decision, so it is not flagged.
- **A count that lowers stock needs a reason** (2026-11-28), refused on the
  server without one. The server also flags every such single count, whoever
  made it, so the business owner sees each write-off in Perlu dicek as "Stok
  berkurang saat dihitung" (part, counted against recorded, who, reason) until
  they tap "Tandai sudah dicek". An approved stock opname is not flagged.
- **Large store costs need a store owner** (2026-11-28; one limit per store since 2026-12-31): "Biaya
  toko" above the store's limit (default Rp 500.000, set in Batas wewenang) is refused on
  the server unless a store owner saves it or approved that very record first. Staff tap "Minta
  persetujuan" instead; once approved, Kas offers to record exactly the approved amount, category and
  drawer, once, and only to the person who asked (2026-12-01). A Manajer cannot approve it. The limit
  is per person and store day (WIT), out of all the store's drawers and bank accounts together, the new cost with it, so
  splitting a sum or using another drawer does not get past it. "Setor ke bank" (2026-12-09) and
  "Setor ke pemilik" (2026-12-31) need no approval and do not count: Cek catatan bank checks the one,
  the owner's "Sudah terima" the other.
- **An owner confirms cash handed to them** (owner, 2026-12-26): "Setor ke pemilik" out of a drawer
  waits in Perlu dicek until an owner says "Sudah terima". "Belum" keeps it there, flagged with the
  person's name, until the cash arrives, it becomes their kasbon (also once they have left), or it
  is written off as a store loss, each off what the owner was said to have taken. Server-enforced: an owner only, never the
  one who recorded it, settled once and whole; a cancelled kasbon opens it again. What an owner took
  out themselves is not asked about.
- **A store cost carries its receipt photo** (2026-11-28): every "Biaya toko",
  the store owner's included, is refused on the server without a photo of its
  receipt (or of what was bought when there is none). An approved one is
  photographed when it is recorded. Riwayat opens the photo.
- **Biaya rutin** (owner decision 2026-12-16): an owner lists a store's monthly
  costs (name, usual amount, due day 1 to 28, category) in Pengaturan. From the
  due day each month waits in Perlu dicek for whoever records store costs, for
  this month and the two before, until a "Biaya toko" is recorded for it ("Catat"
  opens the cost form filled in; the receipt photo and the limit apply as
  usual) or an owner skips it. A cancelled cost brings its month back. Nothing is
  ever recorded by itself.
- **Costs for several months** (owner, 2026-12-26, "All eleven"): a Biaya rutin
  is paid every 1, 3, 6 or 12 months, from a month the owner names. A store cost
  may pay for 3, 6, 12 or 24 months, picked by whoever keeps the store's accounts,
  and filled in for a Biaya rutin paid that way. The money leaves the drawer or
  bank on the day it is paid; each month is charged an even share on its first day,
  the months already begun with the payment. Until then it stands in Neraca as
  "Biaya dibayar di muka". Cancelling the cost takes it out of every month.

## Printing repair slips (2026-10-26)

Agreed with the owner before building printing.

- **Paper:** two-ply carbonless continuous paper (pink kept by the store, yellow
  for the customer) on whatever Epson-compatible dot-matrix the store has, or
  plain paper. No printer model is assumed: text mode uses the basic ESC/P set,
  and the store picks a paper preset (9.5" continuous half form, the landscape
  default, or full form; A4 or A5 either way round) or types a size, then checks
  it with a test page. Windows printing cannot report the paper, so it is never
  auto-detected. The paper is a setting of each device, picked once in its
  Settings (owner, 2026-10-27), not at every print.
- **Layout:** on landscape paper the money and terms sit beside the customer and
  phone details. Every field is printed whole at its longest allowed length,
  wrapping rather than cutting. An ordinary slip fits one half form at the
  printer's default 6 lines per inch, a line down from the perforation; only a
  longer one tightens to 8 lines per inch to stay on one form (owner,
  2026-11-01; only 1/6" and 1/8" mean the same on 9-pin and 24-pin Epsons). One
  too long even then goes back to 6 and is spread evenly over two forms. Spare
  lines go above the signatures. On A5 an ordinary slip fits one sheet with its
  signatures. A4 gets more spacing. A cancelled servisan's
  slip has no warranty terms.
- **Two documents:** the intake receipt ("Tanda terima servisan") and the
  handover slip ("Nota servisan") for a pickup or a cancel, which is also the
  customer's receipt. No technician job sheet. Repair counters have no separate
  thermal printer, so receipts use the same paper; thermal stays for POS.
- **Money on the slips:** the intake receipt shows the quoted lines and total;
  the handover slip shows the lines that count (or the cancellation fee) and the
  total, and always what is still owed, with the due date when it is on bon (a phone
  lost or let go of has no handover slip). A down payment ("DP") taken at intake is recorded on the servisan now,
  ahead of the payments slice, printed on both slips with what is left to pay,
  and only an owner can change it.
- **Signatures:** a signature line for the customer and the staff member on both
  slips; the handover also keeps the on-screen signature, shown on plain paper.
- **Header and terms:** owners edit the store name, address, phone, an optional
  logo and the terms of each slip. The logo prints on plain paper and PDF, and
  on dot-matrix only when switched on. The unlock code is never printed.
- **Reprints** say "Cetak ulang ke-N", and every print is logged on the servisan.
- **A printer that is off or out of paper:** Windows keeps the job, so the PC watches it for ten
  seconds (twenty for a plain-paper page), then says it still waits and not to print again. It counts as printed. A cash drawer's
  pulse is taken off the queue instead, so the drawer never opens later.
- **Phone-only counters** make a PDF to print through the phone's print dialog
  or share (for example on WhatsApp), on A4 or A5 (remembered per phone).
  Dot-matrix printing is the desktop app's. Android's print dialog does not
  report a cancel, so the phone asks whether the slip printed before logging it;
  a cancelled first print never makes the real one read "Cetak ulang". The share sheet
  cannot tell either, so a PDF is asked about the same way.
- **Logo from the gallery:** the store logo is the one picture that may come from
  the phone's gallery. Evidence photos stay camera-only; the lint rule allows the
  photo picker in exactly one file, which feeds only the slip settings screen.
- **Code:** one shared printing layer (core `print`: document model, HTML and
  ESC/P renderers) that POS receipts will reuse; slips are module templates.

## Warranty, phones not collected and customer messages (2026-10-28)

Agreed with the owner after reviewing what the repair release still lacks.

- **Repair types ("Jenis servisan"):** an owner-edited list like the intake lists. Each
  type has its warranty days and whether it needs an ownership video (unlocking
  types do). The built-in types start at 7 days, water damage and unlocking at none
  (owner, 2027-01-01). A servisan can have several. Keluhan stays the customer's words. No
  automatic suggestion for now: a fuzzy match is not useful, and a smarter model can
  come later, trained on the counter's picks, as a suggestion only. The counter
  picks them at intake; the counter or a technician can change them until the phone
  goes home or the servisan is cancelled. A repair with none is asked for them before
  Selesai, and again before its handover; "Tanpa garansi" goes on without. A servisan keeps the warranty its types
  had when picked, so editing the list later never changes a promise already made.
  The server checks a newly picked type against every version the owner's list has
  had, so an intake taken offline before the owner edited the list still counts;
  terms no version ever gave are refused. Intake photo angles and a cancel's
  store fee are checked the same way.
  The warranty counts from pickup (owner decision) and is
  printed per type on the handover slip.
- **Warranty claims:** a claim opens a new servisan linked to the old one, at Rp 0,
  with no DP while it is free. Charging for a claim, or a claim after the warranty ended, needs an owner. The
  counter starts it from the servisan that went home ("Klaim garansi"), with the same
  customer and phone. A claim always names the first servisan, never another claim,
  and has no repair types of its own, so its warranty is that servisan's and a claim
  never extends it. A later price rise on a claim also needs an owner. The server
  judges whether the warranty still runs by when it receives the claim, not the
  phone's clock, so a free claim taken offline that syncs after the end needs an owner.
  While a claim still has the phone in the store, no second claim opens on that
  servisan; the next one waits until the phone has gone home.
- **Ownership video:** taken by the counter at intake when a chosen type needs it. It
  shows the customer saying on camera that the phone is theirs. Up to 60 seconds at
  720p (about 2 Mbit/s: MP4, or WebM from a PC whose browser engine cannot record MP4); it uploads in the
  background like photos. It is taken only at intake (Joseph, 2026-10-28): the servisan
  only plays it back, and a type that needs one added later asks for nothing more. The
  handover's proof is its photo. A warranty claim needs none. A PC without a webcam
  records it on the paired store phone, like its photos.
- **No separate QC step:** the technician's after photo stays, and the counter tests
  the phone with the customer at handover from a short checklist: the owner's
  "Cek saat serah terima" list (default: the customer tried the phone, the repaired
  part works; a cancelled phone skips it), then every accessory left at intake.
  Anything not ticked needs the handover note; the servisan history keeps what was
  and was not checked.
- **Phones not collected:** a repaired or cancelled phone still in the store is
  flagged once it has waited the store's number of days (30 until its owner sets
  another, 1 to 365; Joseph 2026-12-27). The app's intake terms print that same number,
  also inside terms the store edited; a sentence the store wrote itself stays as it is.
  The counter and owners see it on the board ("Lama belum diambil",
  longest waiting first) and on the servisan. The flag itself changes nothing. The
  days count from when it was last marked repaired, or cancelled. Once flagged, an
  owner may let the phone go ("Lepas HP", Joseph 2026-12-01): a reason and a photo,
  final, nothing charged, a DP stays with the store (`repair.device_released`).
  The server then charges that DP to its own revenue account ("DP hangus",
  `kept_deposit_revenue`), so it counts as income instead of money paid ahead; a
  DP an owner gives back or cancels later takes the charge down with it. A lost
  phone's DP is owed back and goes back through Kas. A repair's price and a cancel
  fee count as income when they are charged at handover.
- **Lost phones and cancels taken back (Joseph, 2026-12-08):** an owner closes a
  servisan whose phone is truly gone ("HP hilang": stolen, handed to the wrong
  person) while it is in the store or flagged "Tidak ditemukan": a required reason
  and an optional note of how the customer was settled, no photo, final like Lepas
  HP, nothing charged (`repair.device_lost`, location `lost`, the Lepas HP
  permission). An owner (cancel without a limit) may take a cancel back ("Buka
  lagi") while the phone is in the store and was never handed over: it returns to
  where it stood before the cancel, without the cancel or its fee
  (`repair.ticket_reopened`). A cancel keeps its confirm and gets no Batalkan
  toast: Buka lagi is its formal reversal.
- **Part grade (Joseph, 2026-11-28):** a repair type that fits a part asks which
  grade the customer agrees to (the owner's "Kualitas sparepart" list, default
  Original, OEM and KW, matching the Kualitas values of parts), at intake and when
  the types change. Each type sets its warranty per grade, and the nota prints
  "Ganti layar (KW)". A part taken in another Kualitas is allowed but puts the
  servisan in Perlu dicek (takes of the last 30 days, parts whose category has a
  Kualitas field) until the part goes back, the grade is changed to match, or an
  owner or Manajer marks it "Tandai sudah dicek"; a later take flags it again.
  Customers bringing their own part are not handled.
- **WhatsApp messages:** "Kabari pelanggan" on a phone ready to collect and "Tanya
  pelanggan" on a price change waiting for the customer open WhatsApp on the
  customer's number with the message written (number, what is owed, the DP). The
  person checks it and presses send. The counter PC opens
  `wa.me` links outside the app, and since 2026-12-26 any web address (see Internal chat).

## Reminders and a customer's past repairs (2026-11-28)

Agreed with the owner. The app writes the WhatsApp message and a person presses
send; all of it works offline. Since 2026-12-22 a store can have some of these sent
for it ("WhatsApp that sends itself").

- **Pickup reminders:** a finished or cancelled phone still in the store is due
  a reminder at 3, 14 and 30 days after it was ready (the owner can change the
  days), then falls to the "Lama belum diambil" flag. The board lists the phones due
  ("Perlu dikabari").
- **A tap records the reminder:** pressing the WhatsApp button records who
  reminded and when, with no extra step. It cannot know whether send was
  pressed, which the owner accepted. The servisan says how often and when the
  customer was told, and the phone leaves the list until its next reminder.
- **After pickup, only a review ask:** a store can ask customers for a review a
  few days after pickup, with a check that the phone works. Off until the owner
  sets the review link. Each customer is asked once, and an ask not sent within
  two weeks of falling due is dropped ("Minta ulasan"). A phone that came back under
  its warranty is not asked about.
- **Follow-ups after pickup (2026-12-16):** Pelanggan's "Perlu dihubungi" lists
  repaired phones whose warranty ends within 3 days, and phones that went home
  3 months ago ("how is the phone"). Each is sent once per servisan from the
  same tap-to-WhatsApp, and a follow-up not sent within two weeks drops off.
  Neither goes to a warranty claim, nor to a servisan that came back as one.
- **Past repairs:** each servisan lists the customer's other servisan in the
  store (when, phone, number, status, complaint and amount), each a tap away.
  Full customer records wait for the customer module.

## Approval PIN (2026-11-25)

Agreed with the owner. A sign-in PIN's verifier sits on every shared device so
people sign in offline, and a copied counter PC lets someone guess a 6-digit PIN
in hours. So owners' and managers' decisions (cancel, refund, discounts and the
other permissions marked `decision`) on a shared phone or PC need a separate
approval PIN that only the server checks and no device stores.

- **Asked at the decision.** One approval PIN proves the person's decisions on
  that device for 10 minutes, or until they lock or switch. Offline, the
  decision waits or is made on the person's own phone, which never asks. A
  decision made inside those minutes stays proven however late it is sent (a
  dropped connection, a restart): the device keeps the session sealed until
  the decision is sent, and the server judges it as of when it was made.
- **Set up:** on a phone the person set up as their own with nothing more;
  elsewhere with the current approval PIN, the main owner's account password,
  or an owner confirming with their own approval PIN. On a phone someone else
  set up for them, that person cannot confirm it (Joseph 2026-12-01). Easy PINs and the sign-in PIN are refused.
- **Forgotten:** set a new one the same way (password or an owner confirming).
  Five wrong tries lock it for 15 minutes on every device.
- PIN resets and unlocks stay ordinary owner actions: a reset sign-in PIN
  approves nothing.

## Who makes a first PIN (2026-10-26)

A phone that is offline or behind can show "no PIN yet" for someone who made one
elsewhere, so a self-made first PIN there would let a coworker sign in as them.

- **The owner who set up the phone** makes their own first PIN on it, right after
  setup, and only if the server has no PIN for them.
- **Everyone else** gets their first PIN from an owner (Settings → PIN karyawan),
  typed by the person themselves. Their name in the switcher says "Belum ada PIN"
  and tells them to ask an owner.
- Phones set up before this change have no such owner on record, so an owner
  without a PIN there gets theirs from another owner.
- **A main owner who forgot theirs (2026-12-27)** makes a new one from "Lupa PIN?" with their
  account password, on the phone or browser set up as their own, never on a store's device. It
  needs the internet, ends every session of theirs, and tells the other owners at once. Staff and
  store owners still ask someone above them.
- **An owner's own name and the built-in jabatan (Joseph, 2026-12-27, "All 10"):** an owner changes their own
  name from their row in Karyawan. A built-in jabatan that was changed offers "Kembalikan ke awal", which
  puts back what a new business starts with once saved.
- **Told when it happens (2026-12-27):** someone whose PIN was changed, or in whose name a phone
  or browser was set up, hears it on their other devices of their own.

## Repair payments (2026-10-28)

Agreed with the owner before building payments. This replaces the paper cash
book for repairs and starts the store's money ledger.

- **Paid in full at pickup:** the phone goes back once what is left (Sisa) is
  paid. Only an owner can let it go unpaid ("Bayar nanti", with a reason), or the
  counter within a konter's bon limit ("Servisan for konter", 2026-12-24). It
  then stays as a debt on the owners' unpaid list until the customer pays, in Kas or
  from the servisan itself, which says "Belum lunas".
- **Free repairs are owners'** (2026-10-28): a repaired servisan that totals
  Rp 0 and is not a warranty claim goes home only with an owner (the
  warranty-exception permission). A Rp 0 intake ("cek dulu") stays open to the
  counter, and a cancelled phone is unchanged.
- **Methods:** Tunai, QRIS (the store's own QR, marked received by the counter),
  EDC and Transfer, and one payment may be split across them. Owners set each
  store's methods under the bank account the money lands in (see "Every method belongs to a
  bank account"). An account belongs to
  one store or is a central account the franchise shares (the main owner picks
  which stores use it). An EDC payment needs the slip's approval code; other
  references are optional.
- **DP:** a down payment is a real payment with its method, taken at intake or
  later, and printed on the slips as before. Once there is a price, DPs never
  add up past what is still owed (Joseph 2026-12-01); a price lowered after the
  DP is settled at pickup. "Tambah DP" takes more of it like the first one. "Ubah DP"
  changes only the payment that was wrong: with several methods used, whoever fixes it
  picks which. Once the bill is recorded or part was given back, it is put right in Kas.
- **QRIS by hand:** the bank's QR on its card machine, or a printed code, recorded by the
  counter. No method is picked in advance. QRIS through Xendit was removed (Joseph, 2026-12-31)
  because of its fee; payments it confirmed stay as they were recorded.
- **Cocokkan mutasi:** transfer, manual QRIS and EDC payments are a staff claim
  until an owner (or whom they give it to) ticks each off against the bank
  statement: "Cocok", or "Tidak ada di mutasi", which keeps it listed, flagged
  with who took it, until found or cancelled. Every
  "Setor ke bank" is listed the same way (2026-12-01); a deposit goes only
  into a bank account, never a QRIS or card machine. Card payments are checked by
  the day's total instead (see "Settlement EDC"). A deposit flagged missing
  has an owner's next step (2026-12-09), with a reason and a confirm: "Jadikan
  kasbon" (a kasbon for whoever deposited it, its amount, off the bank account)
  or "Catat sebagai kerugian" (a loss, off the bank account, counted as a store
  cost in Laba rugi). Both stay in Kas's book, as the deposit does. Either closes
  the flag; cancelling that kasbon opens it again. An owner visiting another
  store may record the loss there; the kasbon stays with the store's devices.
  Server-enforced: owners only, once, the deposit's amount and account, and a
  kasbon only for the depositor.
- **Settlement EDC** (2026-12-23): at 100 card payments a day nobody ticks each
  one. At closing the counter runs the card machine's settlement and records the
  slip's total with a photo of the slip. It covers what that machine took since
  its last settlement, less refunds. The counter is told only whether it agrees
  with Bolusi, never the amount, and can correct their own slip until an owner
  checks it; the first total stays on record. Posisi kas leaves card machines out for the counter for the same reason. Cocokkan mutasi then lists one line
  per settlement with its difference: "Cocok" answers for all its payments, and
  a payment the machine never took is flagged "Tidak ada" on its own. The owner
  still ticks that line against the bank statement, because the slip's total is
  typed by staff. A card payment that reaches the server after its settlement was
  matched is flagged in Perlu dicek. Bank fees are not covered. A direct
  connection to BCA's machines waits for BCA to accept Bolusi and give its
  integration document.
- **QRIS a day at a time** (Joseph, 2026-12-26): the bank pays the store's own QRIS out
  in batches, so Cocokkan mutasi lists it as one line for each method and store day:
  the total, how many payments, and about what arrives after the bank's fee. "Cocok"
  answers for the payments the line was shown with; one that syncs later comes back as
  a line of its own. Opened, a payment that never came is flagged "Tidak ada" alone and
  leaves the total. Today's line does not count as waiting until the day is over. The
  counter types nothing. A payment flagged missing can be cancelled, or an owner asked
  to, from its own row.
- **Refunds are owners':** the counter gives back only what a customer paid
  beyond their bill, through the method they paid with (a cancelled servisan's
  DP less its fee, an overpayment). Anything more, a lower bill or a cancelled
  payment is an owner's. A cancel fee larger than the DP is paid at handover.
- **Sales not here yet (2026-12-27):** Tutup kas names another device of the store that took cash
  in the last 7 days and has not been heard from for over an hour, and says when there is no
  internet to ask. It only warns; the count goes on.
- **Tutup kas, daily:** each store counts its drawer once a day. Bolusi knows
  what should be there (cash in, less refunds, less cash taken out with a
  reason: to the owner, a small expense, a bank deposit; or change money put
  in). The difference is kept for the owners, and only an owner settles it.
  Only the latest count is settled (a later count finds an unsettled difference
  again), and for exactly the difference it shows when the owner settles. A
  blind count that came out off may be counted once more; the first checked
  figure is saved with it and shown to the owner as Hitungan pertama. A count
  that shows less of a difference than an unsettled one before it (counted
  again to the figure the check showed, or counted away later) goes to Perlu
  dicek ("Selisih kas berkurang tanpa diselesaikan") for an owner to check the
  drawer. A count made before a settlement and synced after already
  includes it. On the phone this lives in a Kas tab beside Servisan, for
  whoever counts the drawer or reads the store's money.
- **Real books behind it:** every money record posts balanced double-entry lines
  in one ledger the stock and purchasing work also posts to. Owners see plain
  views for now (money in by method, the drawer, the unpaid list); accountant
  screens come later. POS and accounting record and read money the same way.

## Kas as the shared money ledger (2026-11-28)

- **All money is money.** Kas records every movement whatever its source: repair
  payments, POS sales, pulsa, supplier payments, commission payouts, expenses.
  Each module posts into the money ledger and declares its own income and cost
  accounts; nothing in Kas is repair-specific. There is no stopgap "Penjualan
  lain": every module ships before release, so selling goods is POS.
- **Several drawers per store** ("Laci servis", "Laci aksesoris"). Each drawer
  lists the roles that use it, checked by the server on every payment, refund,
  count and cash move; owners use every drawer. A store with one drawer works as
  before. Each device remembers its drawer and the person can switch it.
- **Pindah kas** moves cash between two drawers of the store and needs access to
  both, so a POS cashier cannot push money into the repair drawer. Cash between
  stores stays an owner's.
- **Tutup kas per drawer**, daily, with the same blind count; an owner settles
  each drawer's difference on its own.
- **Buka kas, Ganti kasir, Tutup kas (2026-12-27):** a drawer is open or closed,
  so a shortage has a shift. Each is one plain count, the same form. Buka kas
  starts the day; Ganti kasir is one count that closes for the first cashier and
  opens for the next; a drawer left open overnight is closed by the next Buka
  kas, with no second count. The day's first cash from a customer asks to open
  the drawer first, and "Nanti saja" goes on without: the day then reads "Kas
  tidak dibuka hari ini", and is not asked about again. Only whoever may count is
  asked, never on a visit to another store or in Latihan. Kas and Mulai show the
  one count the drawer waits for. In Kontrol staf a settled difference belongs to
  whoever opened the shift, less what was already off when they opened, which
  goes back to the shift before; a drawer nobody opened leaves it with whoever
  counted.
- **Uang awal laci (2026-12-25):** what a drawer's first count finds above the
  book is the money it started with: opening balance, never profit, and no
  reason asked. A drawer nothing ever moved in records it with that count; after
  earlier movements an owner confirms it. A first count that is short is an
  ordinary difference.
- **Paid on two devices (2026-12-25):** a payment that takes a bill above its
  charge while another device's payment it had not heard of is on it goes to
  Perlu dicek ("Pembayaran mungkin tercatat dua kali"). Until an owner looked or
  one of the two is cancelled, the counter gives nothing back on that bill.
- **Money out by category** (owner-editable: Listrik, Makan, Transport...), and a
  "Uang masuk lain" with its own categories for owners and Manajer only.
  As built: the business keeps one list of each, which the main owner edits in
  "Kategori kas"; a business starts with built-in categories. A category is
  switched off, never deleted, so past records keep its name, and "Lainnya" is
  always offered. Uang masuk lain is a role switch, on for the owners and the
  Manajer preset. Both land in the device's drawer; costs paid from and income
  received into a bank account come with the overview of every account.
- **One view of where money sits:** every drawer and every bank, QRIS and EDC
  account, with one history filterable by source and method. Staff see only
  their own drawer, blind.
  As built: "Posisi kas" shows each drawer's cash now and each account's money in
  and out over a period. Whoever counts blind (no difference to settle, no payment to cancel) is
  given only the accounts, and reads a settled difference in Riwayat without its amount. A cost paid from, or other income received into, a bank
  account is recorded in "Uang keluar/masuk" by owners only
  (`money.record_account_money`, a decision): no count checks an account, and
  staff do not see those records. QRIS and card machines only take payments.

## Decision

The first shippable v1 workflow is the **complete repair journey**, not an intake-only prototype or a retail sale: customer/device intake, condition and evidence, diagnosis and quote, technician assignment and parts consumption, QC, pickup and handover, payment, printed repair order, and warranty handling. Deliver this through smaller vertical slices with an end-to-end offline/sync acceptance case before calling the milestone shippable. Build the minimum real customer, inventory/stock, and finance/payment foundations the journey needs; do not substitute fake stock deductions or unbalanced payment records. Standalone retail POS checkout is **not** a prerequisite and is deferred to a later scope decision.

**Parts ordering (owner follow-ups, 2026-10-14):** the first v1 release must manage ordering repair parts, not merely record stock received. Include supplier purchase orders for needed parts, track order and partial-receipt state, receive into auditable stock, and associate ordered/used parts with their repair where applicable. Cross-store sourcing is essential: a store can request parts from another permitted store, track authorization and dispatch, and acknowledge quantities received, including discrepancies; associate requests with repairs where applicable. Transferred parts leave the source's available stock on dispatch and enter the destination's only on receipt; in-transit parts cannot be consumed at either store. A part not yet received is not available stock; consumption is recorded against the repair when actually used. Specify permissions, discrepancies, and offline/sync conflict handling so duplicate or conflicting dispatches cannot create stock. Supplier-return handling was settled in a later follow-up below.

**Supplier invoices and payments (owner follow-up, 2026-10-14):** first-release repair-parts purchasing also tracks supplier invoices/bills and payments against them, including partial payments, due dates and outstanding balances per supplier/store. Link invoices to purchase orders and actual receiving so the same goods do not create duplicate payables; record payment amount, method/reference, payer and time with replay-safe accounting entries. Ordering, receipt, invoice, and payment are distinct events: a submitted PO is not a settled bill, and stock receipt must not imply a supplier payment. Specify invoice-versus-receipt matching and discrepancies, advance payments, permissions/approval, offline conflict handling and any due-date reminders before implementation. Do not infer tax compliance or a full standalone accounting suite from this decision.

**Invoice timing (owner follow-up, 2026-10-14):** allow entry of a supplier invoice before any parts arrive. Link it to the purchase order and show what has or has not been received; an early invoice neither creates stock nor marks the order received. Later partial/full receipts reconcile against the existing invoice rather than creating a duplicate bill/payable. Specify the balance and accounting treatment of early invoices, mismatched quantities/prices, multiple invoices per PO, and prepayment reversals before implementation. PRD-003 FR-214's receive-only AP creation is stale input, not authority to prevent early invoice entry.

**Early-invoice visibility (owner follow-up, 2026-10-15):** as soon as a supplier invoice is entered, include its unpaid amount in that store's supplier balance and due-date views, explicitly flagged **awaiting parts** until the associated quantities are received. Keep receipt status, invoice amount and payment status distinct; receiving parts updates receipt status and stock, not a second payable. A pending manager-recorded payment does not reduce the displayed unpaid balance before separate approval. Specify the balanced accounting treatment for invoices preceding goods receipt without conflating the store's visible obligation with on-hand inventory.

**Supplier prepayments (owner follow-up, 2026-10-15):** v1 may record an outside payment against an early supplier invoice before any associated parts are received. The payment reduces that invoice's outstanding balance (or marks it paid), but never creates stock, marks receipt, or represents provider-verified settlement. Keep the invoice visibly flagged **awaiting parts** until receipt is confirmed; retain the payment and invoice linkage if delivery is late, partial, cancelled, or disputed. Apply the same recording, approval, self-approval, audit, duplicate-reference and replay-safety rules as other supplier payments; define reversal/refund and accounting treatment in the finance contract.

**Supplier refunds and credits (owner follow-up, 2026-10-16):** v1 may record an external supplier refund or credit note against a linked invoice, including a refund for a prepayment or a credit for a cancelled/short/incorrect delivery. Recording the adjustment reduces the applicable paid/prepaid amount or payable balance according to the finance contract; it never creates stock. Link adjustments to a physical supplier return when applicable, without making every credit require a shipment. Use the same store-scoped recording permission, manager pending-approval rule, owner self-approval rule, external-reference/evidence, audit, duplicate and replay-safety controls as supplier payments. Refunds/credits remain manually recorded and are not bank/provider-verified; Bolusi does not initiate the bank refund.

**Physical supplier returns (owner follow-up, 2026-10-16):** v1 tracks physical return of defective or incorrect parts to the supplier, not just a refund/credit entry. Record the supplier, originating order/receipt where available, items, quantities, reason, actor, return request/authorization, dispatch and tracking/reference, supplier acknowledgement, and final resolution. Quarantine return-bound parts so they are unavailable for repairs; dispatch and any rejected/short return must produce auditable stock movements without duplicating deductions or silently restoring availability. Keep return status separate from financial credit/refund status; a shipment alone does not prove a refund. Specify partial returns, offline/sync conflicts, authorization, proof and the resolution path before implementation. Tracking the return does not imply a carrier integration or supplier API.

**Return approval (owner follow-up, 2026-10-16):** the source store owner or a manager explicitly granted supplier-return approval for that store may authorize dispatch of parts back to the supplier. A manager cannot approve a return they initiated, even if they hold multiple roles; another authorized manager or the store owner must approve it. The store owner may authorize their own request. Recording the return, approving dispatch, confirming shipment, receiving a replacement and recording a refund/credit are separately permissioned, auditable actions; a supplier-payment approval grant does not also authorize return dispatch. Quarantine prevents use pending resolution, but an unapproved return must not silently leave stock.

**Replacement receipt (owner follow-up, 2026-10-16):** when a supplier resolves a return by sending replacement parts, v1 tracks their receipt into stock **on the same return case**. Record actual received SKU, quantity, condition, receiving store and actor; reconcile partial or differing replacements with what was returned. No incoming stock is recognized for a promised or dispatched replacement until physical receipt is confirmed. A replacement receipt creates one auditable stock movement, not a second purchase-order receipt or duplicate payable; link any credit/refund or price difference separately so stock and supplier balance remain consistent. Keep the return open while replacement quantities or other agreed resolutions remain outstanding. Define exceptions and offline replay/concurrency behavior in the inventory/finance contracts.

**Supplier payment boundary (owner follow-ups, 2026-10-14):** v1 records payments made outside Bolusi (for example by bank transfer or cash); it does **not** initiate transfers or disburse money to suppliers. A store owner or a manager **explicitly granted supplier-payment-recording permission for that store** may record a payment; this does not grant permission to initiate a bank transfer or confer authority at another store. Record the amount, method, external reference/evidence where available, actor and time against the supplier invoice, including partial payments and the remaining balance. A manager's record stays **pending approval**: the store owner or a **different manager explicitly granted supplier-payment-approval permission at that store** must approve it before it reduces the invoice's outstanding balance or posts to the payment ledger. Recording and approval are distinct permissions; the recording manager cannot approve their own record, including via a second role or device. A store owner's own record posts without a second approver, but is still audited. Approval must be replay-safe and must not double-post if retried offline or after sync. Every manually recorded/approved payment remains a staff assertion, not bank/provider-verified settlement; display and audit that distinction. Specify correction/reversal and duplicate-reference handling before authoring the finance contracts.

**User-facing atomic permissions (owner follow-up, 2026-10-16):** the first v1 release must expose a usable role/permission administration flow for all shipped v0 and repair-first v1 modules, not just hard-code manager checks. Keep the existing registered, versioned `<module>.<action>` capability model and per-store/tenant grants (02-permissions); define distinct permissions for meaningful actions and sensitive reads across customer/intake/evidence/printing, repair/QC/warranty, parts orders/receipts/transfers/returns/replacements, supplier invoices/payments/credits, and repair payments/refunds/overrides. In particular, supplier-return approval is separate from creating a return, dispatching it and approving supplier payments. Offer sensible editable role presets and grouped, plain-language Bahasa Indonesia/English permission descriptions, highlighting dangerous grants; show effective access and store scope to the person configuring staff. Permission checks must be enforced by command/query handlers, not merely hidden UI controls, and role/grant changes must be audited and respect anti-escalation, last-admin, data visibility and offline propagation rules. Since 2026-10-26 (owner decision) the server refuses every pushed op whose author lacks the op type's declared permission in the device's store, using the same evaluator as the device; the refused op keeps its chain place so the device keeps syncing, and a deactivated user's unsynced ops are all refused. Per-type business rules and v1 approval policies (separation of duties, limits) still need their own server-side checks before v1 approvals are called secure. Do not invent runtime-defined permission IDs.

**Role governance (owner follow-up, 2026-10-16):** only the main owner can create or edit role definitions (the sets of capabilities and role presets) for the tenant. Store owners may assign/revoke available roles for staff **only within their own stores** and set the already-decided manager approval limits within the main-owner caps; they cannot alter role definitions, grant tenant-wide authority, grant a role exceeding their own effective authority, assign access to another store, or edit main-owner grants. Managers have no role-management or grant-assignment power by default. Show each role's effective permissions and store scope before confirmation; audit who changed each definition and assignment. V0's `auth.role_manage` is tenant-scoped and mixes editing with grants: preserve its shipped ID/semantics, and specify an additional store-scoped assignment capability plus server-enforced scope/subset and last-admin rules for v1 rather than reusing `auth.role_manage` as a store-owner editor. Directory mutations stay online-only; offline devices receive updated roles through bundle refresh.

**Offline high-risk approvals (owner follow-up, 2026-10-16):** authorized staff may make repair, stock-transfer/return and money-related approval decisions while offline, but show them as **provisional** until the server accepts them on sync; never label a local assertion server-accepted or provider-verified. Enforce the local, store-scoped permission and separation-of-duties checks immediately. Locally quarantine or subtract dispatched parts from _available_ stock to prevent reuse; do not expose an unaccepted cross-store receipt as canonical source/destination stock. Show pending, accepted and rejected/conflicted states with an actionable resolution path; a rejected offline action must not silently disappear or double-post stock or money. Role/grant editing stays online-only. Before implementation, specify a tamper-resistant server validation/revocation policy for offline high-risk operations that does not rely on client-supplied timestamps or on the v0 audit-only push behavior; prove forged approvals are rejected or safely held and legitimate offline work is handled explicitly. Physical dispatch under provisional approval is decided below.

**Physical dispatch while offline (owner follow-up, 2026-10-17):** after an authorized provisional offline approval, staff may physically send parts to another store or return them to a supplier before server acceptance. Record the dispatch, actor, destination/supplier, quantities and handover/tracking reference offline; mark the shipment provisional and make those parts unavailable at the source immediately. Pending sync is not evidence that the other store or supplier received them. If validation rejects or conflicts with a shipment that has actually left, preserve its physical-shipment record and surface an owner-visible exception for human reconciliation; do not silently reverse it, restore stock, or fabricate a successful transfer/return. Specify shipment proof, eventual source/destination reconciliation, and replay/concurrency tests before implementation. Whether the destination may record physical receipt offline before source dispatch syncs is a separate decision.

**Store manager across v1 (owner follow-ups, 2026-10-14):** ship a usable store-scoped manager role with the repair-first modules; do not treat it as a transfer-only alias for store owner. The source-store owner **or a manager explicitly granted transfer approval in that source store** may approve/reject cross-store parts requests; the requesting store's manager has no authority over the source's stock just by requesting it. Integrate manager permissions and relevant screens/work queues across repair (including QC and warranty decisions), parts procurement/receiving/transfers, customers, and repair payments/finance. A manager with the relevant permission may approve repair refunds and price overrides **within separately configurable limits**; above those limits require store-owner approval. If a limit is missing or cannot be verified, fail closed to owner approval rather than assume unlimited manager authority. A price change requiring customer confirmation still requires it regardless of staff approval. Define a granular permission and action/visibility matrix per v1 module before implementation, including who may request, approve, dispatch, receive, adjust, refund, and view cost or financial data; do not give managers blanket owner privileges or expose sensitive fields merely because a screen is hidden. Audit actors and approvers separately and verify both offline authorization and synchronized cross-store outcomes. The existing v0 three-role default is unchanged; add the manager and its business-module permissions as v1 contracts land. Set actual limits and self-approval rules before implementation.

**Separation of duties (owner follow-ups, 2026-10-14):** a manager must not approve a repair refund, price override, **or cross-store parts transfer** that the same person initiated, even if the manager has grants at both stores or the amount is within their limit. Require a different authorized approver (another eligible manager at the source store or its store owner). A store owner **may initiate and approve their own** refund or price override within their store scope, without the manager cap; the source-store owner may approve a transfer they requested, provided they have authority at the source store. Do not force a second approver on the store owner. Record requester and approver user IDs and reasons even when they are the same store owner, so self-approval remains auditable. Deny manager self-approval in the command path, including offline and on sync, and cover both manager denial and store-owner allowance with adversarial tests. Approval limits still apply to managers. Customer confirmation of price changes remains a separate requirement.

**Limit governance (owner follow-up, 2026-10-14):** the main owner sets the maximum authority for manager approvals, separately for repair refunds and price overrides; each store owner may set their store's effective manager limits no higher than those caps. Managers cannot raise their own limits. Audit cap and store-limit changes, enforce the lower applicable value in the command path, and route any request above it to the store owner. Missing or unverifiable caps or store limits must not grant managers approval authority. Define actual amounts, units, change propagation and offline approval/revocation behavior in the specs; do not assume a stale local limit can override a reduced central cap.

**Device identification (owner follow-ups, 2026-10-14):** searchable model/specification lookup is in the first v1 release. Pursue GSMArena through an authorized commercial arrangement, but its availability does **not** block launch: if access cannot be arranged, use another approved source with rights covering the planned lookup, display, offline caching, attribution, and retention. Do not assume GSMArena offers a public API; do not scrape, bulk-import, or repackage its data without permission, including via an unlicensed third-party proxy. The lookup source is replaceable; explicitly identify the chosen source and verify its terms before implementation. Manual device entry remains fully functional offline and lookup failure never blocks intake.

Paper printing is mandatory in v1. Repair orders use a full-page A4/A5 layout with customer and store copies, not the narrow thermal POS receipt layout. Support ordinary document printers and a tested path for preprinted, carbonless multipart forms (the owner's red/yellow copy example). The owner identified multipart forms provisionally; confirm actual forms, printer models, printable area, connection, and Android/iOS behaviour before promising broad compatibility. Preserve the repair transaction if printing fails and allow retry. The shared printing boundary must remain reusable for later POS thermal receipts.

Repair types requiring ownership video are in scope. Extend the v0 photo/signature media pipeline for bounded, offline video capture, durable upload/retry, and low-end-device/storage/bandwidth verification. Never treat a photo as satisfying a required video. The video limits and supported repair-type evidence policy require specification before implementation.

The repair payment journey supports deposits, split payments, and the remaining balance with distinct methods and verification states:

- Cash, existing/manual QRIS, and card payments made on a shop's existing EDC terminal are recorded with amount, method, attribution, and any external reference; these do **not** become provider-verified automatically.
- Integrated transaction-specific QRIS is in v1: a selected provider creates the QR; a verified provider result, not QR generation or the cashier's assertion, establishes provider-confirmed payment. A store may offer this alongside its existing QRIS arrangement.
- Stores may choose existing QRIS accounts or an integrated provider, with central or per-store settlement where the selected provider's merchant-account arrangement actually permits it. Supporting customers' BCA/Mandiri QRIS apps does not imply direct API access to each bank's existing merchant account. Do not claim automatic reconciliation of manual QRIS.
- Direct Bolusi-to-EDC terminal control/result integration is **not** required for the first release. It is a candidate for v1.1 after selecting bank/provider and supported hardware; manually recorded EDC payments remain in v1.

## Why / rejected alternatives

The owner chose an actual repair business outcome rather than stock control alone, a retail-sale-first sequence, or intake without pickup/payment. A full repair journey needs genuine stock, customer, payment, evidence, and printing seams, but does not require shipping a standalone retail checkout first. Automatically treating an externally paid QRIS/EDC transaction as provider-confirmed would substitute a cashier claim for a provider result. Promising universal printer or existing-bank API compatibility without real hardware/merchant access would create a false acceptance gate.

## Parts and stock (2026-10-28)

Agreed with the owner, as the first part of parts, purchasing and stock.

- **One parts list for the business** (the inventory module), built for
  thousands of parts. Stock is per store. Owners add parts and correct stock
  ("Koreksi stok", owners only); starting stock comes from a correction. The
  phones a part fits are picked from the phone catalog, as at intake, and the
  take step offers the parts that fit the servisan's phone first.
- **Taking a part drops stock; putting it back returns it.** Technicians take
  parts for their own servisan, and the counter (who assigns work) can take for
  any servisan. There is no storekeeper.
- **No cheating the shelf:** parts move only for a servisan being worked on
  (Dikerjakan or Tunggu sparepart, in the store); every take records who and when; only what a
  servisan took can go back; once it is repaired, cancelled or handed back only
  an owner corrects its parts. A cancelled servisan shows parts not yet back.
- **Customers never see part prices:** parts are not bill lines, and taking a
  part never changes the price.
- **Offline first:** two phones may take the last part; stock goes below zero
  and the owner sees it under "Stok minus" instead of the repair being blocked.
  Pieces taken below zero cost the average then; when priced stock comes in, the
  difference to its price counts in Untung rugi as "Selisih harga beli". So does
  the difference when a bill prices parts that already left on a Kiriman or a
  supplier return: those keep the cost they left at.
  A count is the shelf at the moment it was made (by the phone's clock): a take
  made after it still comes off when it syncs, one made before is already in the
  count, and of two counts the later one stands.
- **Categories and built names (2026-10-28):** the list holds every item the
  shops stock, not only parts. The business owner alone sets up categories:
  each lists the fields its items fill in (pick one, pick several, text, or the
  phones it fits) and a name format such as `LCD {HP} {Kualitas} {Tambahan}`,
  so names read one way whoever enters them. Choices grow as new values are
  typed ("+ frame"). A name can still be typed for an odd item; a format change
  renames only the items it named. A field stocked per option is not dropped while the category
  has options, and each option's name is the product's name and its value, shown before saving.
  In the PC table, rows that differ only in the option become one product. The owner marks which categories are
  spareparts: the take step offers only those and items with no category. Tags
  are free labels on any item.
- **Finding items:** fuzzy, typo-tolerant search over names, codes, barcodes,
  field values, tags and phones; filters by category, stock, field values and
  tags; a camera scan of a barcode or QR code opens its item (exact match only,
  never a near miss). The PC gets a spreadsheet-like table with paste from Excel.
- **Next, in order:** supplier orders and receiving, supplier invoices and
  payments (on the shared money ledger), transfers between stores, supplier
  returns, stock counts across many parts (a fast table on the PC). Part costs
  will be seen only by owners and whoever records purchases; a sell price per
  store waits for the shop POS.

## Buying parts from suppliers (2026-10-31)

Agreed with the owner on 2026-10-28; first part built 2026-10-31.

- **Who buys:** owners, and anyone given "Belanja sparepart". One supplier list
  for the business; orders belong to a store. On the phone it is "Belanja" in the
  avatar menu, on the PC a sidebar page.
- **An order:** a draft, then "Pesan" places it and it can be sent to the
  supplier as WhatsApp text (copied on the PC when the supplier has no number).
  Only a draft changes; a placed order is cancelled instead, and what already
  came stays in stock.
- **Receiving:** count what came per part, as many deliveries as it takes. Each
  delivery adds stock at once as its own movement ("Diterima dari PO-…"). An
  order's state (Dipesan, Diterima sebagian, Diterima, Diterima lebih) is worked
  out from its deliveries, so two phones receiving offline never clash; more than
  ordered is kept and flagged for a stock correction.
- **Buy prices (2026-11-25):** "Harga beli per pcs" can be typed per part when
  receiving, or filled in or fixed later from the order's "Harga beli" section.
  Only people with "Lihat harga beli" (owners by default, a role switch for
  others) see prices: on the order, and on the part as "Modal rata-rata" with
  its latest deliveries. Whoever receives may type the price once; fixing one
  needs "Lihat harga beli", so nobody overwrites a price they cannot see.
  Prices travel apart from stock moves, so store devices never hold them; an
  owner on a store device reads them live after the PIN check ("Perlu internet"
  offline), and a missing price shows as missing, never Rp 0.
- **Average cost:** a moving weighted average per store and part, worked out
  when read from the deliveries and stock moves in time order. A count keeps the
  average; a delivery into empty or minus stock sets it to its price; a price
  filled in later changes the average from that delivery on, including the cost
  of parts already used on servisan. Stock that was counted rather than bought
  (a new item with shelf stock, a correction) gets "Modal awal" from an
  owner (whoever reads costs) on the part, phone or PC, while the part has no
  buy price in the store; it is set on the first count that found stock and
  starts the average (2026-12-08). Costs are kept to the rupiah (2026-12-10):
  a delivery carries its exact share of the bill, the stock's worth is kept
  exactly, parts leave at the average and the last ones out take what is left,
  so parts used add up to what the bill charged.
- **Voiding a delivery (2026-12-08):** an owner ("Batalkan penerimaan barang",
  owners only) can void a delivery or Kiriman arrival recorded by mistake, with
  a reason, phone or PC: "Batalkan penerimaan terakhir" under "Lainnya" on the
  order or transfer takes the newest one that still stands. Its parts leave stock again,
  the average cost is worked out as if it never came, the order or transfer
  waits for those parts again, and the history keeps it marked as cancelled.
  Refused while the parts are no longer all in stock (used, counted down or
  sent on); the parts are then corrected by a count or a return instead.
- **Cost of a servisan's parts:** under "Sparepart", people with "Lihat harga
  beli" see "Modal sparepart": each part at the average when it was taken, less
  any put back at the average then, and a total once every part has a price. A part without one shows
  "Belum ada harga" and a warning, never Rp 0; it is read apart, so only that
  section needs internet on a store device.
- **Next:** supplier bills and returns (below).

## Transfers between stores (2026-11-25)

Agreed with the owner on 2026-11-25; the records and sync built first, screens next.
Designed so a later warehouse is just another place stock moves between.

- **Who:** "Kirim sparepart antar toko" lets a person send (owners and the
  Manajer preset by default). At the receiving store, whoever may receive
  supplier deliveries receives; the Kasir preset does too, so a store with no
  Manajer on shift can count in what arrived (2026-12-01). Only the sending store's owner settles.
- **Sending:** no request step. A send works offline and the parts leave the
  sender's stock at once; while on the way they belong to neither store.
- **Packing list** (2026-12-27): until something arrived the sender can print "Daftar kiriman" to
  put in the box: each item and how many, room to write what came, and lines to sign. It has no
  prices.
- **Receiving:** count what came, in as many arrivals as it takes, never more
  than was sent. What has not come stays "Belum sampai", seen by both stores.
- **Settling:** the sending owner puts parts that never came back into stock, or
  writes them off with a reason. Parts that turn up after a write-off can still
  be received.
- **Cancelling:** only while nothing has arrived; the parts go back to the
  sender. An arrival recorded offline before the cancel still counts, and the
  owner then settles the difference.
- **Sync and checks:** a transfer and its arrivals and settlements reach both
  stores' devices, with the movements its parts left the sender's stock in, so
  only what really left can arrive. Other stock records stay with their store.
  The server checks every step, including that the other store is one of the
  business's.
- **Buy price from the bill:** an order's open bills price its deliveries: the
  nota's price plus the part's share of the ongkir less the nota's discount
  ("Diskon nota", never more than the parts come to), spread by value (by pieces
  when every part is free), weighted across several bills. The first bill of an
  order starts with the ongkir and discount AI read off its nota photos. Recording, editing or
  voiding a bill reprices the deliveries; a part no open bill names keeps its
  price. A price typed at a delivery stands until a bill for it changes. A
  delivery counted in after its bill (by a Kasir, whose phone holds no bills)
  gets the bill's price from the server, recorded by the business's system
  device (2026-12-08); a server without a system key leaves it unpriced until
  the bill is saved again. Since 2026-12-10 the bill wins: a price typed at
  receiving (before or after the bill) that differs from the bill's is replaced
  by the bill's on the server, and the delivery shows in Perlu dicek as "Harga
  disesuaikan tagihan" with both prices, until the owner marks it checked. A
  wrong bill is fixed on the bill.
- **Rusak:** damaged parts are a separate place per store, out of usable
  stock but in its value. Whoever counts may move parts there with a reason, a
  technician may put a part back as Rusak, and only owners move them back.
  Since 2026-12-09 a put-back as Rusak needs a note or a photo (refused on the
  server without one), and every part put into Rusak shows in Perlu dicek as
  "Masuk Rusak" (part, quantity, who, note or photo) until the owner marks it
  checked.
- **Supplier returns ("Retur ke supplier"):** one owner step names the
  supplier, the parts (from stock or Rusak) and the reason; the parts leave at
  once. Each part is later settled as replaced (good stock), refused (back
  where it was kept) or credited (a credit note that pays down a bill or is
  held as supplier credit, recorded only by whoever records bills). Parts a
  supplier refused or replaced come back at what they left at (the server
  prices them); parts back from a cancelled transfer come in at the average.
  "Batalkan retur" (2026-12-27) undoes a return recorded by mistake whose parts
  never left: whoever may settle a refused return, with a reason, and only while
  the supplier has answered none of it. Every part goes back where it was kept
  at the cost it left at, and what the return counted for claims stops counting.
  It is whole and final; shipping already paid stays in Kas.
- **Money back from a supplier ("Terima uang dari supplier", 2026-12-09):**
  whoever pays suppliers takes the store's credit with a supplier back as cash
  or a transfer into a drawer or bank account, from the supplier's page. It
  lowers that credit, never past it (judged on the server's records). Into a
  drawer it shows in Kas as money in; into a bank account it goes to the
  owners' book, as a bank supplier payment does, so store devices never hold
  it. Its money and record go as one unit. It is final: a mistake is put right
  by paying the supplier again. Laba rugi does not count it: the credit was
  counted when the return was credited.
  Owners by default; a role can be given the switch.
- **Cost of an arrival (2026-12-08):** parts arriving from another store come
  in at the sender's average buy price when they were sent; nobody types it.
  Since 2026-12-10 that cost is frozen on both sides: the server records the
  sender's average on the send itself as it leaves (or once the sender first
  gets a cost), the sender's stock goes out at it and the arrival comes in at
  it, so a movement that syncs late before the send moves neither side.
  The receiving store's devices may hold no costs, so the server records it
  (signed by the system device) when it accepts the arrival. While the sender
  had no cost for the part, or the server has no system key, the arrival
  counts as a delivery with no price yet.

## Gudang (2026-12-09)

Agreed with the owner on 2026-12-09.

- **A Gudang is a store of its own kind.** The Jakarta Gudang keeps Barang,
  Belanja, Kas, sales and staff like a shop, but takes no servisan. A rarer
  pure Gudang only keeps stock, buys and sends: no sales and no Kas drawer
  (Gaji stays). The kind is set when the business is set up
  (`provision-tenant --warehouse-name` / `--warehouse-only-name`).
- **Built (store kinds):** phone and PC hide Servisan, its price list and its
  settings at a Gudang, and the drawer at a pure one; people land on Barang.
  The server refuses a servisan change written at a Gudang, and Tanya AI and
  Beranda leave Gudangs out of servisan figures. A module that a kind of store
  does not keep says so in its manifest (`places`).
- **Built (harga kirim):** a store's cost of Gudang goods is the harga kirim.
  The Gudang owner sets a markup % per category ("Markup harga kirim" on
  Kiriman) and may type a line's price until any of it arrives, or after it
  arrived with no price (the Gudang had no cost for it then); each line of an
  outgoing Kiriman shows its price and where it comes from, with the total. The
  server prices the arrival (line price, else the Gudang's average when sent
  plus the markup) and the receiving store cannot change it. Markups and line
  prices sync only to Gudang devices of people who read costs; setting them is
  owner-only and refused outside a Gudang (op-level `places`).
- **Built (Kiriman tracking):** the sending store notes the carrier, resi,
  boxes and an expected arrival (Belum tahu, 3/7/14 days, or a typed number; the
  server refuses a day before it was sent). Both stores see it. A Kiriman still
  on its way after that day reads "Terlambat N hari" on both sides and is listed
  under "Kiriman terlambat" in Perlu dicek; parts on their way count against
  Perlu dipesan at the receiving store.
- **Built (Bayar ke Gudang):** each store's Tagihan in Belanja shows what it
  owes each Gudang: Kiriman arrivals at harga kirim, less parts it sent back
  to the Gudang (a Kiriman to it, at the cost frozen as they left, "Dikirim
  balik"; a cancelled one counts nothing; 2026-12-10), less payments. The owner
  pays from Kas, a bank or their own money (as a supplier payment) and may cancel
  a payment with a reason. The server refuses paying a store that is not a
  Gudang.
- **Owners' book (owner decision 2026-12-09):** a supplier or Gudang payment
  from a bank account or the owner's own money is kept in an owner-only book
  (`money_owner_entries`/`money_owner_lines`, read with
  `money.record_account_money`), so store devices never hold it. A payment from
  a drawer stays in Kas. The server refuses either in the other book. Owners
  still see these payments in Kas history and the account's money out.
- **Built (Permintaan barang):** under Kiriman, a store asks the Gudang or
  another store for parts ("Minta barang"), filled by hand or from Perlu dipesan
  (what it says to order, counting what is on its way). The store asked sends it as
  a Kiriman, from what it has (partly, if need be), or declines with a reason;
  the store that asked may withdraw it while it waits. Nothing moves until it is
  sent. The first answer stands; the server refuses a send that does not match
  its request.
- **Built (Buat pesanan dari Perlu dipesan):** in Belanja, or "Pesan semua" on
  Perlu dipesan, the parts to order become one order draft per supplier (added to
  a draft already started) and one Permintaan barang per store they come from,
  each at what Perlu dipesan says. Parts with no source yet are listed apart to
  add by hand. Nothing goes to a supplier until a draft is sent.
- **Built (barcode labels):** at a Gudang, and at a store (Joseph 2026-12-11), from the counter PC, on one
  40×30 mm thermal label printer that takes TSPL (we chose the Xprinter
  XP-365B, USB, 203 dpi). "Cetak label" on Barang, on ticked parts and on a
  part's pane: copies per part, a preview, the label printer kept apart from the
  slip printer. A part with a factory barcode prints that code; one without gets
  the shop's code (`20` + 14 digits worked out from its id, so PCs offline agree),
  recorded as it prints, which every store can then scan. The server takes only
  that code, only on a part with no barcode. "Cetak harga" adds the item's Umum price
  at this store as a shelf label; it starts on at a store and off at a Gudang.
  In a browser and on a phone the same labels print on A4 sheets (36 a sheet, "Mulai dari label
  nomor" skips stickers already used) through the print dialog, so whoever works on only a phone
  prints them too.
- **Built (Satuan beli, Joseph 2026-12-11: buy by the box, sell by the piece):** a
  part may have one supplier pack ("Dus" of 12), set on its pane by whoever keeps
  the part list. A supplier nota line for it may be written in packs: count and
  price per pack, the line keeping the pack as written. Stock, sales, counts and
  costs stay in pieces (a pack's price spread over its pieces, with the ongkir).
  An order line may be ordered in whole packs: it still counts pieces, and the
  WhatsApp message to the supplier says "3 Pak (30 pcs)". Deliveries are counted
  in pieces.

## Stock opname (2026-11-28)

Agreed with the owner on 2026-11-28. The single-part "Koreksi stok" stays for
fixing one part on the spot (lowering still needs a reason).

- **What:** an owner or Manajer starts an opname for the whole store or picked
  categories. One open opname per store.
- **Counting is blind and shared:** counters never see what the store should
  have. Several people count at once, on the PC sheet or phones, offline too. A
  part has one count; counting it again replaces it and shows who.
- **No freeze:** the store keeps selling and repairing. Each count is judged
  against the stock at the moment it was saved, so a part taken before or after
  it is handled right.
- **Paper:** a printed count sheet (blind, by category) is typed in later. Its
  counts are judged against stock when the sheet was printed, and a part that
  moved between printing and typing is marked "Berubah saat dihitung" and is
  counted again on a device before the counting ends or the opname is approved
  (2026-12-10): the sheet cannot tell a piece taken before it was counted from
  one taken after.
  A sheet filled in from a photo keeps the photo with the opname, for whoever
  checks it (2026-12-27).
- **Rusak:** a part's damaged pieces, kept apart, are counted in their own box
  (phone, PC and paper) against what Rusak held, and set on approval apart from
  its stock. An empty Rusak box leaves them uncounted. A recount is of the part:
  its Rusak is counted again too when it was counted before.
- **Empty is not 0** (2026-12-25): a part nobody counted has an empty box, and none
  is said by typing 0 or "Tidak ada (0)". Anything but a number up to 99,999 (a
  scanned barcode, "12+7") is refused as typed; a barcode of a listed item goes to
  that item. How far the count is off is shown in Periksa only.
- **Recounts** (2026-12-25): the asker's note stays in view of the counters. A
  recount is of the shelf now, never judged as of an older paper sheet, and the
  counting cannot end while one is waiting. Asking for a recount after the counting
  ended opens it again for every part. Someone else should make a recount, but the
  same person may (2026-12-27), as a store can have one who counts: Periksa then
  marks it "Dihitung orang yang sama", and the approval names it.
- **Archived items** still in stock are listed and counted (2026-12-25), so
  "Jadikan 0" never reaches one nobody could count. A closed opname keeps the
  parts it had, whatever is added later.
- **Uncounted parts** stay unchanged unless the approver picks "Anggap 0".
- **Approval:** nothing moves until approved. The approver sees each difference
  and, for owners, its value at average cost; approves, sends parts back for a
  recount, or cancels. Only an owner approves (2026-12-31). Approved differences do not also go to
  Perlu dicek.
- **Money:** no cash moves, so nothing posts to Kas. The opname keeps its loss
  and gain value for bookkeeping to post later.
- **Server checks:** every step, including that a count's moment is its own or
  its sheet's, and that each adjustment matches its count.

## Managers, limits, approvals and roles (2026-10-28)

Agreed with the owner. This replaces the October 14-16 manager, limit and role
governance notes in "Decision" where they differ.

- **Manajer:** a store role with everything a Kasir and a Teknisi do, plus the
  owners' decisions (cancel, discount or other price drop, lower a DP, refund,
  void a payment, hand over unpaid with "Bayar nanti", warranty exceptions)
  within limits. Settings, employees, payment methods and part costs stay with
  owners unless the main owner changes the role.
- **Every role is editable:** only the main owner edits roles. Each permission
  is a plain-language switch in groups (risky ones marked), and a new role
  starts as a copy of another ("Kasir senior"). Store owners give the roles to
  their own staff. In the app a role is a "Tugas". The owner roles are fixed,
  and power over people, devices, limits and the audit log is never a switch.
  A made role can be renamed, and deleted only while nobody holds it. A role
  that gets its first discount, cancel, DP, refund, void or Bayar nanti switch
  becomes limited (Rp 0 until limits are set); the main owner can turn that off.
- **Limits belong to a role in a store:** a role is either free of limits (the
  owners) or limited. For a limited role, each store owner sets two amounts
  for their store in "Batas wewenang": per servisan or sale, and per day (see "Fewer approvals and
  limits (2026-12-31)"). They cover price drops (discounts and a smaller
  cancel fee), refunds (including voided payments; a corrected DP counts only
  what it went down by, unless it moves to another payment method) and Bayar
  nanti. The first counts everything of its kind on one
  servisan together. A new limit is Rp 0, so a limited role does none of these
  until the owner sets one. Someone holding two roles gets the higher limit, and
  nobody sets the limits of a role they hold.
- **Approval requests:** anyone who can start one of these actions may ask for
  approval with a reason; a limited role asks only above its limit. The store's
  owner, the main owner, or another person whose limit covers it approves or
  rejects it with a note, never the person who asked (not even through a second
  role), and without changing the amount. An approved request applies itself
  and never expires. A waiting request closes if the servisan changes so it no
  longer fits (paid, picked up, repriced), and the asker can withdraw it. While
  something passing stands in the way (the phone is sent out), it waits and says
  why instead of offering Setujui (2026-12-25). An
  approved price drop still waits for the customer's yes; a refund request names
  how the money goes back and is recorded when approved.
- **Offline:** a request reaches the approver when both phones sync. Role and
  limit changes are online only and reach phones with the next sync; the server
  judges each synced action by the current roles and limits and refuses one over
  them, which the owner sees.
- **Decisions on a shared device need the server's PIN check (2026-11-25):** a
  counter PC or shared phone names who did something on its own word, so someone
  with its keys could cancel or refund in the owner's name. An owner's or
  manager's decision there (cancel, discount, DP fix, refund, void, Bayar nanti,
  warranty exception, settling Kas, a PIN reset or unlock, approving a request)
  needs internet: their PIN goes to the server at sign-in, and the decision
  syncs with that check. Offline it is refused with "Ini perlu PIN yang dicek
  saat online" and is asked of the owner's own phone instead, which needs no
  check. Replaces approving at the counter with no signal.
- **Approvals as built (first part):** a discount and a cancel. The counter's
  "Batalkan" and a discount past someone's limit (counting the servisan's other
  discounts) become "Minta persetujuan". The request shows on the servisan, and
  approvers get a "Persetujuan (n)" queue on the board. Approving runs the
  action as the approver, checked by the same rules and their own limit. A
  waiting request of a kind blocks a second one on the same servisan, and any
  change to the servisan (even one that leaves the total as it was) closes it.
  Two approvers answering one request while offline cannot apply it twice: the
  answer that arrives first stands, and the other is refused with its decision.
  A discount bigger than the bill is refused at asking, and a second one waits
  until the customer answered an approved one (2026-12-25).
- **Approvals as built (second part):** Bayar nanti and DP fixes. At handover,
  "Bayar nanti" beyond someone (or past their limit, shown up front) asks with
  the reason typed; once approved, anyone at the counter may leave that
  servisan's debt up to the approved amount, and a higher bill needs asking
  again. The counter's "Ubah DP" asks too; a fix counts against the refund
  limit by what its voids take off (the decrease through the same method, all
  of it through another, nothing when more was paid). Refunds beyond an overpayment and voids from Kas are
  not requestable: no counter screen starts them.
- **Ubah biaya on a cancelled servisan (2026-11-01):** a manager past their
  limit asks too, on the phone and the PC. Before pickup it asks for the new fee
  (cancel limit, counted from the store's fee with the discounts); once the
  phone went home and was charged, the bill comes down like "Kurangi tagihan"
  (refund limit). Either way the owner reads the fee the manager typed, with
  how far the bill drops as a note, and their yes records exactly what the
  manager would have.

## Staff pay: commission, kasbon and monthly pay (2026-11-28)

Agreed with the owner on 2026-11-28. Most stores pay a monthly salary; payroll
with BPJS and PPh 21 comes later and builds on these records.

- **Terms:** the owner sets each employee's fixed monthly salary. Commission is
  off per store by default; a store that turns it on sets a percentage, and an
  employee may have their own. A rate counts from when it is set.
- **Commission:** a percentage of the profit on a servisan: what the customer
  paid, less refunds, less the cost of its parts. It goes to the technician on
  the servisan when it is handed over (after Ganti teknisi, whoever finished
  it; marking Selesai on someone else's servisan takes it over, 2026-12-01;
  reopening a finished one and finishing it again leaves it with whoever first
  finished it, 2026-12-09), and is earned once the phone has gone home fully paid; with "Bayar nanti",
  once the debt is paid. The rate is the one of the day it was last paid off: a later
  refund or price cut lowers the amount, never the rate. Cancel fees and warranty claims earn nothing. A refund,
  a reversed handover or a part price typed later changes it after the fact. A
  servisan whose parts have no price yet waits until they do. The owner may add
  or deduct by hand with a reason (work that came back under warranty).
  On "Beli + pasang sparepart" it is a percentage of the installation fee (2027-01-01, below).
- **Kasbon:** an owner or Manajer gives it from a drawer they use or a bank
  account, with a reason and a monthly installment; never to themselves. It is
  one balance per person. The person may repay into Kas any time; only an
  owner records a repayment into a bank account or cancels a repayment. A
  Manajer asks an owner for every kasbon (2026-12-31), who reads what the person would owe with it.
  Owners are not paid
  through Gaji, so they are given no kasbon there.
- **Monthly pay ("Bayar gaji"):** once per person per month: salary +
  commission owed up to that moment − installment = paid, from a drawer or a
  bank account. The owner may change the installment that month with a note.
  Pay is never negative: what does not fit stays on the kasbon or carries to
  the next month. Commission is a running balance (earned − paid), so whatever
  changes after a payout comes off or onto the next one.
  Which month (2026-12-23): Gaji opens on last month until the 21st of the
  running month, while anyone still working here is unpaid for it or was
  paid for it this month; so pay handed over on the 1st is last month's, with
  that month's PPh 21. Another unpaid month, at most two back, is under
  "Lainnya". Perkiraan uang counts the next payday the same way.
- **THR (2026-12-24):** the official rule (Permenaker 6/2016), which the owner may change
  with a note: one month's salary after 12 months of work, a twelfth for each whole month
  before that, nothing before the first. The owner picks each person's holiday (Natal,
  Idul Fitri, Nyepi, Waisak or Imlek) and first day of work once. It is paid from a drawer
  or bank account, once per holiday; kasbon is not cut from it. The last day is seven days
  before the holiday, and Perlu dicek reminds owners from 21 days before that.
- **Bonus (2026-12-24):** an amount and a reason, on any day: paid now from a drawer or
  bank account, or added to the next Bayar gaji. A wrong THR or bonus is cancelled with a
  reason. PPh 21 on either is held back from that month's pay, and Perkiraan uang counts
  both.
- **Leaving:** the last payout takes what it can; only the owner writes off the
  rest of a kasbon, with a reason.
  Someone deactivated is still paid if this store's pay records show they
  worked here, and stays in Gaji, marked "Nonaktif", while kasbon or commission
  is owed or for 60 days after their last pay record. No new kasbon for them.
- **Gaji in Kas (2026-12-09):** a month's pay shows in Kas as "Gaji" with its
  amount only to whoever reads pay; others (Kasir, Manajer) see "Gaji" without
  it, on the phone, the PC and the Excel export. The drawer's figure still
  counts it, so the amount syncs to every Kas reader's device; the queries and
  screens never show it to them.
- **Who sees it:** pay records are owners' (a role switch for others). Each
  employee sees only their own statement, "Gaji saya" (Pengaturan on the phone,
  the person menu on the PC): read live from the server as that person, never
  kept on a store device, so it needs internet.
- **Server-enforced:** commission paid is never more than the server's own
  figure, salary never more than the set salary (less only with a note), one
  payout per person per month, and the ledger posts each step. Pay or kasbon handed
  over on a device that had not heard of a change elsewhere (the month paid there too,
  a new salary, BPJS or PPh 21 setting, kasbon given that passes the limit) is kept
  and shown to an owner in Perlu dicek, not refused (2026-12-21). The same holds in every
  module (Joseph, 2026-12-22): money through a payment method or drawer turned off meanwhile is kept and
  shown there; goods sold, used or sent after they left the list, a sale at the category
  the phone knew for its customer, and a payment on a bill voided meanwhile (it becomes
  the supplier's credit) are kept. A right lost meanwhile is still refused (2026-12-14).
  Commission is kept only up to what a device that missed those changes can have shown;
  above it the pay is refused, also when it counted work the server refused (Joseph,
  2026-12-24).
  Cash handed over as kasbon or bonus to someone who had left, unheard by that device, is kept
  and shown the same way; a device that had read that they left is refused (2026-12-26).
- **A month already behind (audit fixes, 2026-12-26):** a month is paid at the salary in force when it
  ended; one changed since is offered beside it, and either needs no note. PPh 21 of December counts
  the PTKP status as the year ended. Paying December while an earlier month waits says that month can
  no longer be paid.
- **Someone who left (audit fixes, 2026-12-26)** is paid commission or a bonus that falls to them after
  their last month without a salary, its BPJS or a note. With nothing waiting there is nothing to pay.
- **Part of a month (Joseph, 2026-12-27, "Share of their own working days"):** the salary times the
  days paid over that person's working days in the month, by their Jadwal and the store's hours and
  closed dates. "Bayar sebagian bulan" in Bayar gaji asks how many days; for someone who left within
  the month it is open already, counted to their last day. The owner may change the days or the
  amount; the note, filled in from the days, says why. BPJS stays on the whole salary.
- **Pay slip (Joseph, 2026-12-27, "All 10"):** a paid month opens as "Slip gaji", for the owner and for the
  person in "Gaji saya", to print or send as a PDF. It lists only what was really paid or held back:
  no BPJS or PPh 21 line, and no word about either, for someone who has neither.
  The shared counter PC only prints it: a saved file there could be opened by anyone.
- **BPJS and PPh 21 stay out of sight until a store turns them on:** Gaji asks for neither and shows
  neither as missing. While either is on, "Iuran dan pajak karyawan" is a money category.
- **Rates with a decimal (Joseph, 2026-12-27, "All 10"):** a commission rate takes one decimal, such as 7,5%.
- **Corrections (Joseph, 2026-12-27, "All 10"):** an owner may cancel a write-off (the kasbon is owed
  again) and a commission correction until a payout counted it, each with a reason. "Ubah cicilan
  kasbon" changes what comes off each month for good, for the kasbon owed then; one given later adds
  its own installment.
- **PPh 21 from the middle of a year (Joseph, 2026-12-27, "All 10"):** "Gaji sebelum PPh 21 aktif"
  takes the months worked, the pay and any PPh 21 held back before it was on, filled in from the pay
  Bolusi knows, so December settles the whole year. Offered in "Lainnya", only while such months exist
  and the year is not settled.
- **Moves, leavers and two stores (Joseph, 2026-12-27, "Change all eight"):**
  Someone deactivated or moved to another store stays in the old store's Gaji until the months they
  worked there are paid, for up to 12 months.
  THR is worked out for someone who left within 30 days before their holiday, to their last day.
  PPh 21, BPJS and THR count once per person: the pay of every store of the business adds up, the
  store that pays first holds back its part and the next one the rest, and a THR is on the salaries of
  all their stores and paid once, by any of them. A store gets the other stores' sums only on a device
  that may read pay. Pay handed over before that device heard of the other store's is kept and shown to
  an owner. All three stay off until an owner turns them on.
  A THR or bonus handed over after December's pay settles the year's PPh 21 again, there and then.
- **In Kas:** a kasbon leaving the drawer, an installment paid back into it and
  a month's pay going out each show in Kas and its books (kasbon as money the
  staff owe; an installment held back from pay and a write-off move no cash).
  The money side records only with its pay record, under the same id, and a
  device that sees the drawer never pays out more than it holds.

## Customers follow their repair online (2026-10-28)

- Each servisan gets a 12-character link code (Crockford base32) made on the
  device at intake, so it works offline. The code is the only credential: no
  lookup by servisan number or phone number, and access logs mask it. It appears
  on the page once the servisan has synced. The code is a hash of a random nonce
  and the servisan's tenant, store and id, so a code copied off a slip cannot be
  recorded on another store's servisan to break or hijack the link.
- The page (`<site>/c/<code>`, served by our server from `apps/web`) shows the
  status and its history, the phone model, Total, paid and Sisa, price changes
  waiting for the customer's yes, the warranty (its end date after pickup) and the store's name, address and
  contact. No photos, customer details, notes or staff names.
- The customer agrees to or declines a price rise on the page (Joseph
  2026-12-16): "Setuju" / "Tidak setuju", asked once more, shown with the new
  total. Whoever holds the link may answer, as the slip is the credential. The
  server records it as the store would, signed by the business's system device
  and judged by the change's own rule; the servisan's history names the
  customer, and whoever asked for the change and the technician get a push.
  Only a rise on an open servisan that is no warranty claim is answered there; a
  lower price or a claim's charge stays the store's call and is shown apart.
- The page closes 30 days after the longest warranty ends (or 30 days after
  pickup when there is none). Lookups are rate limited per IP and never indexed.
- Slips: dot-matrix strikes both sheets, so the QR is on every copy. It sits at
  the right of the signatures with "Cek status servisan" and the address in
  bold beside it (on narrow paper the signatures move above it), and every paper
  size keeps the same number of forms. Intake and handover slips both carry it.
- "Kirim link status" on WhatsApp is the counter's message for a phone in the
  store when nothing else is due, the main way the link reaches the customer;
  the ready and price-change messages carry the link too.
- The link is under the server the device syncs with, which also serves the
  page, so a new domain needs no app change.
- `apps/web` is the start of the later back-office web app: customer pages need
  no sign-in, staff screens join it with their own routes.

## Repair price list (2026-11-28)

Agreed with Joseph:

- A row is a repair type, the phones it covers, an optional part quality (Ori, KW) and a price.
  One business-wide list that the main owner edits; a store owner may set this store's own price.
  "Harga toko" is its own risky switch, on no preset role (Joseph 2026-12-01), since a store price
  lowers the floor every intake is held to.
- Everyone who sees servisan looks prices up in Servisan › Harga (phone) or Daftar harga (PC),
  found by phone with the fuzzy search. The PC edits the list as a sheet that takes paste from
  Excel; the phone adds one row at a time with "Tambah lagi" and copies a row to other
  phones.
- At intake the price fills in by itself. The counter may raise it; anything lower is a discount
  under the usual limits, checked on the server. Phones with no price are typed by hand, and
  check-first jobs keep the proposal flow. No "mulai dari" ranges.
  As built: each picked repair the list prices gets its own line (the grade's row, else the row
  for any grade, the store's price over the list's). The server refuses a priced intake whose parts
  and labour come to less than the list for its repairs; going lower takes a discount line
  ("Jadikan diskon" does it in one tap). A Rp 0 intake is allowed, and its later price change
  offers the list's lines to pick from; a first price there below the list is not refused: the
  server flags it for an owner in Perlu dicek ("Harga di bawah daftar"). A row changed after an offline intake was priced is not
  held against it.
- Prices stay fixed. When a part's buy price rises and the margin falls under the owner's minimum,
  the row goes to Perlu dicek with a suggested price to accept in one tap. Nothing is priced from
  cost automatically, since staff could work the cost back out.
  As built: the owner sets the minimum (whole percent, empty for none) from the price list. Each
  row's part is learned from the store's servisan of the last half year that had only that repair
  on a phone the row prices: the part most of them took. The owner may name the part instead
  ("Ganti sparepart", offering the parts that fit the row's phones first, or a search); a named
  part wins, is checked even with no servisan, and "Pelajari dari servisan" goes back to learning
  (Joseph, 2026-12-01: learn, owner may override). Its cost is the store's average now. A row
  under the minimum shows in Perlu dicek ("Margin di bawah minimum", its own section) with
  "Gunakan Rp X" (rounded up to Rp 5.000) or "Biarkan harga", which asks again only once the part
  costs more (or a different part is named). "Sparepart tiap harga" (from the minimum on the
  phone, from "Lainnya" on the PC price list beside the minimum) lists every price with its price,
  part, part cost and source (learned parts first, searchable) and opens the same picker, so a part
  learned wrong is put right before any margin falls.
  Only those who change the list and may see part costs see it. Suggestions from past servisan
  prices and part costs (costs shown only to owners) and a "Belum ada harga" list help fill it.
- Built in three steps: the list itself; the price at intake with the server floor; then
  suggestions, the gap list and the margin flag.

## Servisan for konter (2026-12-24)

Agreed with Joseph for customers who bring phones often, such as other shops (konter):

- **Price:** staff always type it. There is no konter price list and no percentage. The screen only
  shows what that konter really paid last time for the same phone and repair.
  As built: any customer's newest servisan of exactly that phone, repairs and grades that went home
  and is paid in full, less what was given back. It is never filled in.
- **Several phones at once:** the name and number are entered once, but every phone is its own
  servisan with its own slip, handover and payment.
  As built: a servisan just taken in offers "Terima HP lain", which starts the next intake with the
  customer already filled in.
- **Paying later:** within the konter's bon limit the counter hands a repaired phone over unpaid
  with no owner asked. It is the limit the owner sets for goods in Jual, and goods and servisan
  count toward it as one total per customer. Above it, or with bon past its due date, staff ask as
  for any "Bayar nanti".
  As built: the server refuses one phone above the limit (or without a phone number); several
  handovers offline that add up past it are listed in Perlu dicek, as for goods. A servisan on bon
  falls due after the category's bon days, at the end of that day (WIT), as every bon does. Bon
  keeps the category it was made at: a customer moved to another one keeps the due dates of what
  they already owe (Joseph 2026-12-27). The
  approver reads the limit and what is owed already. A customer without a bon limit is unchanged: an
  unpaid servisan there is an owner's one-off word, not bon. Which of the two it is stays as it was
  at the handover, whatever their limit becomes later. A handover taken back is no debt until the
  phone goes home again, and is then due from that day; what was paid stays on the servisan. Laporan
  and Tanya AI count it the same way; Neraca keeps the ledger's.
  Part of it paid now (2026-12-26): with Bayar nanti on, "Bayar sebagian sekarang" records what the
  customer pays at the counter, and only the rest is judged against the bon limit, a manager's own
  limit or an owner's yes.

## POS: selling goods (2026-12-01)

Agreed with Joseph on 2026-11-29 and 2026-12-01. Stores sell accessories and
spareparts today in Olsera; Bolusi replaces it. Every money and stock rule is
checked by the server, and the whole sale works offline.

- **Products with options:** a product such as "Softcase iPhone 13" has options
  (Hitam, Biru); each option is a physical unit with its own stock. Prices belong to
  the product and an option may override them. Per category field the owner marks
  options as stocked ("stok per warna") or a note only ("catatan saja"). Phone model
  makes a separate product; one product may fit several models. Lists show every
  price and option stock without a click. Services ("Pasang tempered glass",
  "Ongkir") are Jasa items with no stock.
- **Prices:** one business-wide list of 2 to 3 price categories (Umum, Reseller,
  Grosir). Every product has a price per category; an empty one follows the category's
  rule for that kind of goods ("LCD 10% di bawah Umum", owner, 2026-12-21), or Umum with
  no rule. New items follow it at once; the price is rounded to Rp 500 (Rp 100 under
  Rp 10.000), and the owner is told which goods it would sell under cost.
  The main owner sets business prices and a store owner may override them for the
  store; Manajer and Kasir cannot. Every change keeps who and when. No quantity
  breaks. "Cek harga" shows all category prices and highlights a customer's.
  As built: Barang › Cek harga (phone and PC) lists a product at a time with
  each colour's stock and every category's price, the one picked under "Harga
  untuk" marked; the sale screen marks the picked customer's category.
- **Customers:** one list shared with Servisan, matched by phone number. A sale may
  be anonymous (Umum) or name a customer. New customers start as Umum; only an owner
  or Manajer moves someone to another category, logged. Bon, Reseller and Grosir need
  a phone number.
- **The sale:** scan or search into a cart; prices come from the customer's category
  and are never typed. Discounts below it need a reason: within the Manajer limit,
  else "Minta persetujuan". No free-typed lines; an owner or Manajer can add a new
  item from the cart. Selling past the stock Bolusi shows warns and goes to Perlu
  dicek. Payment is cash, QRIS, EDC, transfer, split, or bon for a named customer
  within its limit (default per category, owners raise it). Money lands in the
  device's drawer. Carts can be held on the device; deleting one needs no approval,
  and leftovers show at Tutup kas. Sales happen on the PC and on phones, and the
  Jakarta Gudang sells to outside konter on the same screen.
  As built (step 3, first part): a "Jual" place on the phone (tab) and the PC
  (sidebar) wherever the store keeps a counter; a pure Gudang refuses sale ops on
  the server. One sale is one command: the sale with its lines at the customer's
  category price, each item out of stock, the charge, the payments into the
  device's drawer, then "settled", accepted only whole. The server checks every
  price against the lists as of the sale (a price changed later does not refuse
  it, nor one changed since the phone last synced) and that the sale is charged
  and paid in full. Selling past the stock warns on the line; the
  stock below zero shows in Perlu dicek. Whoever may register a customer (Kasir,
  Manajer) adds one from the sale's customer pick, also at a selling Gudang; a
  phone number already on the list picks that customer.
  How much may stay on bon is
  always judged by the customer's category and limit when it is rung up.
  "Tahan" sets a cart aside on the device (up to 20) while the next customer is served; anyone
  signed in on that device carries on with it, and the cart in hand and the held ones survive a
  lock, a user switch and a restart. A cart with an open QR cannot be held until the QR is paid
  or cancelled. The cart opened for a QR keeps its customer, goods and discount on the server
  (Joseph 2026-12-10): one paid and not rung up for 5 minutes that no cart on a device holds (its
  device lost it) is listed in Jual on every device of the store ("Sudah dibayar, belum
  disimpan") and counted in Perlu dicek; carried on with, it comes back with its goods and is
  rung up under its own number from any device. A saved sale prints its "struk" (ESC/POS on a 58 or 80 mm thermal roll, read
  back from the sale as recorded, so a reprint matches) or sends it by WhatsApp to the
  customer's number (copied, or the share sheet, without one). The counter PC picks its receipt
  printer and roll in Settings, apart from the slip printer; a phone prints through the system
  dialog. Riwayat penjualan (a "Riwayat" section in Jual on the phone, a page under Jual on
  the PC) lists the store's sales one store day at a time with the day's count and takings (as Laporan
  counts them: a return comes off the day it came back, never the day of the sale, and has its
  own row there when the sale is from an earlier day, opening that sale),
  searched across every day by number, item, customer or total, and downloads for owners; a sale opens to its
  lines and payments with its receipt to print again or send. "Beri diskon" takes one amount
  off the whole sale with a reason: an owner has no limit, a Manajer is held to the store's
  price drop limit, and the Kasir (or a Manajer above the limit) asks with "Minta persetujuan".
  The request is a permit on the cart's own id, so it waits through a hold or a restart and the
  sale rung up under that id may take up to the approved amount; the server checks the same.
  Taking the last item off a cart ends its discount, bon and payment too; its customer stays.
  On the PC and the web a USB scanner puts its item in the cart wherever the cursor stands in
  Jual, except in an open dialog.
  The cart, the receipt, the WhatsApp text and Riwayat show Subtotal and Diskon, and a sale's
  total is what the customer paid after it. "Sisanya jadi bon" leaves what is not
  paid now, part or all of a sale, owing under a named customer with a phone number, at most
  their room (their limit less what they still owe at this store). The server refuses bon for an anonymous
  sale, one without a phone, or one bon above the limit; several offline sales that add up past
  it are counted on read and listed in Perlu dicek ("Pelanggan lewat batas bon") for owners and
  Manajer. What is owed is the sale's open balance in Kas, paid back there under the customer's
  name. The receipt, WhatsApp text and Riwayat show the Bon line with when it falls due, and
  "Belum dibayar" once a payment made at the sale was cancelled. "Titipan uang" (2026-12-12):
  a named customer with a phone leaves money with one store from their page (any method), and
  it pays their later sales there as the "Titipan" method, never past what is left; the server
  refuses it for anyone else's sale and for more than the spending phone knew was left (two
  phones offline spending the same money both keep their sales; the deposit goes below zero and
  the customer owes the rest, listed in Kas and counted in Perlu dicek over the bon limit). It sits on a per-customer deposit document on `receivable`, so it is never
  "Lebih bayar". Giving it back is a cash refund needing the refund permission and limit; a
  deposit already spent cannot be cancelled; a returned item paid from it may go back to it.
  "Batalkan penjualan" in
  Riwayat takes a sale back with a reason until the paid drawer is counted (any count after
  the sale; any drawer when nothing was paid in cash). Owners, and Manajer within their refund
  limit, do it after a confirm; others ask one of them. The pieces go back to stock and the
  sale's charge comes off, so what was paid waits as money to give back: QRIS, EDC or
  transfer by an owner from Kas. Cash goes back from its drawer in the same confirm when the
  person may refund (2026-12-12); a sale paid in cash and another way goes back in cash first, up
  to the cash it was paid with (Joseph 2026-12-27). "Kembalikan tunai" on the sale stays for a decided request
  and for anything that step could not hand back. A cancelled sale stays in
  Riwayat, marked, and leaves the day's takings, reports and the customer's purchases.
  "Retur barang" in Riwayat takes some pieces of a sale back with a reason: each goes to stock,
  or to Rusak when damaged, and its share of the total (after any discount) comes off the sale
  and waits to be given back the same way (or lowers what a bon still owes). It uses the refund
  permission and limit; the counter asks. Past 7 days (to the end of the seventh day) only an owner
  takes it. A return, swap or cancel takes back no more than is still billed: what an owner took
  off or already gave back is not given back again, though the goods may still come back. Made
  on a device that had not heard of the owner's reduction, it stands at the worth that device knew,
  and Perlu dicek shows the owner what came off twice ("Tagihan dipotong dua kali").
  "Tukar barang" (chosen 2026-12-22) swaps pieces of a sale for other goods in one step: the
  pieces and the reason are picked in Riwayat, then Jual rings up what replaces them with their
  worth as payment (a bon still owed on them is lowered first). The server takes the whole swap or
  none of it. Whoever sells may do it within the 7 days, since no money leaves the drawer; Jasa is
  never swapped. Goods worth less leave the rest on the old sale, so only an owner, or a Manajer
  within their refund limit, saves that swap; its cash goes back in the same step. The new goods
  keep the 7 days of the first sale, and a refund limit counts what came off along the swaps. (a
  bon lowered by them too). A "Titipan" given back counts toward the limit per store day.
  A payment waiting to be cancelled is said on its sale in Riwayat, where whoever asked takes the
  request back. An approved discount serves whoever sells that same cart, not only the person who
  asked (Joseph 2026-12-27).
  Recorded 2026-12-26: a penawaran already sold elsewhere still stands for a cart paid by QR before
  that, or rung up on a phone that had not heard of it; the second is listed in Perlu dicek
  ("Penawaran terjual dua kali", Joseph 2026-12-27). Struk and Faktur name the money still to be
  given back ("Belum dikembalikan").
  As built (gaps from the Olsera audit, 2026-12-10): a category is made "Kategori jasa" when
  it is created (fixed after); its items keep no stock, so they sell, cancel and return with
  no stock movement, never count in stock lists, opname, low stock or orders, and take no
  warranty claim; the server refuses every stock op on them. Tutup kas names the carts still at
  Jual on that device (held and in hand). Whoever may add items sees "Tambah
  barang baru" when a Jual search finds nothing: the item form with the name typed, then the
  price list they may set, then the cart; without a price list to set, it goes in unpriced and
  the sale waits for an owner's price.
- **Cash rounding ("Pembulatan tunai", Joseph 2026-12-11):** a sale paid all in cash,
  with no QR or bon in it, rounds to the nearest step the store owner picks (Rp 50, 100,
  500 or 1.000, or none; default Rp 100). The rounding is part of the total and shows as
  its own line on the cart, struk, Faktur and Riwayat. The server checks it against the
  store's step as it stood at the sale.
- **Paket (Joseph 2026-12-11):** the main owner sets pakets for the whole business in
  Pengaturan > Paket: a name, its items (exact items, each with a count, two pieces at
  least) and one price below the items at Umum. At Jual a "Paket" button puts a paket's
  items in the cart; whenever the cart holds a paket's items, its saving (the items at the
  customer's prices less the paket price) comes off before any discount, the larger saving
  first, with no discount permission needed. A paket whose items cost less alone at the
  customer's category (Reseller) is not applied. Stock, returns (pro-rata) and reports see
  only the items; each paket shows as its own line on the cart, struk, Faktur and Riwayat.
  The server checks each paket as it stood at the sale, its items and its saving.
- **Penawaran and Pesanan (Joseph 2026-12-16):** a cart for a named customer may be saved as
  a penawaran instead of sold ("Simpan penawaran"), its prices and discount holding until a
  picked day (3, 7, 14 or 30 days; the server allows up to 90). It prints or goes by WhatsApp.
  Jual's "Pesanan" section lists them; "Jadikan penjualan" puts one in the cart at its prices and
  with its pakets as quoted.
  A penawaran never changes (a new price means withdrawing it and writing another), is sold
  once, and holds no stock. Past its day, withdrawn or already sold, the cart is at the list
  again. "Gunakan harga biasa" sells the cart at the list and still sells the penawaran, so it does
  not stay open (Joseph 2026-12-27). Of an item the cart has more of than quoted, the quoted pieces keep their price and
  the rest are at the list. Discounts below the customer's prices follow the discount rules, checked on the
  server.
- **Selling by the box (Joseph 2026-12-26):** a cart line of an item with a Satuan beli may count
  in it ("Dus isi 12"), so ten boxes are typed as 10. Only the counting changes: price, stock, sale
  and struk stay in pieces. A cheaper price by the box is set as a Paket. Loose pieces are made up
  to a whole box when boxes are chosen, and a line that stops being whole boxes counts in pieces
  until they are chosen again.
- **DP on a penawaran (Joseph 2026-12-26):** "Terima DP" takes money on a waiting penawaran. It is
  the customer's Titipan from the start, noted on that penawaran, so the sale made from it starts
  with the DP paid from Titipan. Withdrawn, the DP simply stays their Titipan: spent on anything
  later or given back under the refund rules. It is not locked: Titipan spent elsewhere lowers the
  DP shown, the newest penawaran's first. A penawaran past its day that holds a DP stays in Pesanan
  until sold (at today's prices) or withdrawn. The
  customer's order page does not show the DP.
- **Link pesanan (Joseph 2026-12-16):** owner or Manajer give a named customer with a phone one
  standing link (`/p/<code>`, from Pelanggan), replaced or turned off there; anyone who sells
  sends it by WhatsApp. The page lists the store's goods at that customer's prices as
  Tersedia/Habis (no stock numbers, no reservation) and their open penawaran, which they may
  "Setuju". An order picks Ambil or Kirim with a note and lands in Pesanan as a penawaran held
  3 days; the counter adds Ongkir when selling it. Orders and agreeing are written by the server
  alone; sellers get a push, and Jual counts new link orders and agreed penawaran.
- **Repair stays separate:** a repair pickup and a purchase are two checkouts, since
  they are two counters.
- **Receipts:** ESC/POS thermal, 80 mm on the PC (USB) and 58 mm on phones
  (Bluetooth), plus a WhatsApp receipt link. No PPN. A phone's printer is picked once
  in Pengaturan > Printer struk from the Bluetooth Low Energy printers nearby (BLE, so
  iPhones work too: buy "dual mode" printers); until one is picked, receipts go
  through the print dialog. A sale to a named buyer also prints as a "Faktur penjualan" on
  the store's slip printer and paper (A4 or dot-matrix): buyer, lines, total, paid, what is
  still owed and its due date (sale date + the buyer's category bon days). Built on the
  coordinator's recommendation 2026-12-10 while Joseph's answer was pending.
- **Receipt text and drawer** (Joseph, 2026-12-22): the owner sets each store's closing text in
  Pengaturan > Tampilan nota dan struk; it follows the 7-day return terms, which always stay, on
  paper and in WhatsApp. "Jumlah barang" counts the pieces, without Jasa. A device can open the
  cash drawer wired to its receipt printer (Printer struk, off at first) once cash into or out of
  this device's drawer is saved. Since 2026-12-24 (Joseph) that is a sale, a servisan
  (DP, handover, a debt paid in Kas), Titipan left, and cash given back to a customer: a sale's
  cancel, return or swap, a servisan's DP at handover, Titipan, and a refund from Kas. Fixing a
  recorded DP opens nothing. Never on a reprint, and with no button to open it by hand.
- **Emptied carts** (Joseph, 2026-12-22): a cart emptied before it is paid stays on record with who
  emptied it, when, all it held at its most and what that
  came to before any discount, whether wiped at once or item by item. Kontrol staf
  counts them per person. An item taken off a cart that is still sold is not recorded, nor is a
  cart emptied item by item within 10 seconds of its first item. Holding a cart or keeping it as a
  penawaran does not empty it, and a cart left behind stays on the device for whoever comes next.
- **Corrections:** a sale is never edited. "Batalkan penjualan" works until that
  drawer's Tutup kas and always needs Manajer or owner approval; later it is a
  return. Returns refund or exchange with approval, within 7 days unless an owner
  allows later; warranty days are set per category and run to the end of the last day, and an anonymous warranty is
  found by receipt number. A warranty claim swaps the same item: the new one leaves
  stock, the faulty one goes to Rusak, no money moves. Owners set the days in
  Pengaturan > Garansi; a sale keeps the days in force when it was made, so a
  later change covers only later sales. Riwayat penjualan opens any sale by its
  number. An approval for a return or cancel names the sale and its items, and the
  return shows who asked and who approved.
- **At the till, and its papers** (Joseph, 2026-12-26): cash offers "Uang pas" and the next
  notes up. The struk and Faktur name each item's last warranty day; the struk carries its sale
  number as a barcode, which opens the sale when scanned in Riwayat penjualan. Each device
  chooses whether a struk prints by itself after a sale (off at first); a reprint is always
  asked for. "Surat jalan" lists the goods without prices, for the buyer to sign. Pelanggan
  adds a customer with the till's own form, under the same right. Laporan opens "Hari ini"
  and "Kemarin" too.
- **Proof of money** (Joseph, 2026-12-26): Titipan taken or given back and a payment of a
  customer's debts end on a step that says what was recorded, to print or send by WhatsApp
  ("Cetak struk", "Kirim struk"). A sale's own struk says what happened since: pieces returned,
  bon payments, money given back, what is still owed, or that it was cancelled.
- **Faktur and penawaran as a PDF** (Joseph, 2026-12-26): a phone opens its share sheet, a PC
  saves an A4 PDF in Unduhan to attach in WhatsApp; no printer is needed.
- **The store's bank account** (Joseph, 2026-12-26): a transfer method can hold its bank, number
  and holder. "Kirim tagihan", Faktur and penawaran then say where to transfer, while something
  is owed. Whoever may change payment methods sets it.
- **AI order reading:** "Isi dari pesan" in the cart reads a pasted WhatsApp order
  or chat screenshot. The model only copies lines, quantities and colours; the
  device matches them with Bolusi's search and learns each buyer's words; a line that is
  not plainly one item is left for the person to pick. The cart is
  filled for review and nothing is sold until Bayar. It uses the "Baca kertas dengan
  AI" switch. Only lines a person matched or changed are learned (this buyer's own
  words win over others'); pasted text is not kept on the server, a screenshot's
  reading is kept like any paper photo.
- **Olsera import** (Joseph 2026-12-09): an owner with item and count rights picks
  Olsera's product export (.xlsx) in Barang on the PC or phone and sees a preview
  before anything saves. Stock lands in the device's store. Harga Beli is the opening
  cost, Harga Jual the Umum price (a different price for an item that already has
  one becomes this store's price), price 0 means none. Variants become options;
  minus stock comes in as 0; an item already stocked here is skipped, never counted
  twice. Each Olsera category goes to a new category, an existing one or none.
- **Later:** barcode labels, minimum stock and reorder list.
- **Build order:** customers and price categories; options, sell prices and Cek
  harga; the sale with payments and receipts; corrections and bon payments; AI
  order reading.

- **Price of a new item** (2026-12-27): adding an item in Barang asks whoever sets
  prices for "Harga jual" too, saved with it: Umum's price on the business's list for
  the main owner, on the store's own for a store owner. It may stay empty. Options
  added together share it; one added to a product sells at the product's price.

## Beranda: the owner view (2026-12-01)

Beranda is the first place for owners and Manajer: in ten seconds, is today going well, is
anything wrong, where is the money. Plan: https://claude.ai/artifact/65QoXxfPWzzfjE49Qx4mN4.

- It leads with Uang masuk hari ini, Servisan masih di toko (with how many are late) and
  Perlu dicek. Every figure says its comparison in words and opens what it is made of, down
  to the real list. Saved Tanya AI charts sit below the built-in cards.
- Under "Pembayaran masuk", which counts what came in before anything went back, a second line says
  what customers were given back over the same days and stores ("Rp 150.000 dikembalikan",
  2026-12-26): returned goods, a servisan's DP or overpayment, Titipan paid out. A cancelled refund
  and money put into Titipan do not count, and nothing is said when none was given back.
- Laba rugi per store (owner decision 2026-12-09): owners see this month so far beside the whole of
  last month, each store's result or one store's lines. Parts are counted when used, and goods sold
  at the counter when sold (Penjualan barang beside Modal barang terjual), at the store's average cost; counts, lost Kiriman and supplier credits count as stock differences; pay counts
  when paid. Parts with no buy price yet are counted apart. Tutup bulan waits for bookkeeping.
  Someone who reads buy prices but not Gaji sees pay inside Biaya toko, in Laba rugi, Arus kas
  and Untuk akuntan alike, and cannot open payouts on their own (Joseph 2026-12-10).
  Cash found short or over at a count is booked on the count's day, however late the owner
  settles it (Joseph 2026-12-10).
- A servisan is late once it has been in the store unfinished for more than the store's
  days (a store setting, 3 by default); those waiting for a part are counted apart.
  The owner sets it under Batas waktu; the board lists late work under Terlambat (for
  everyone, with its count on the tab), and a late row says how many days it has been in.
- Smart reordering (Joseph 2026-12-16): per part per store Bolusi counts "Pesan saat sisa" =
  daily use × (arrival days + safety days), and the amount to order fills stock up to the
  next order too ("Pesan tiap", a store setting, 14 days by default), less what is coming,
  asked for or drafted, in whole packs. Daily use is the last 60 days, skipping days with
  nothing on the shelf; no seasons. Arrival days are learned per supplier and per store a
  part comes from (the middle of past supplies, the slowest above it as safety, 14 days
  until one arrives); the owner may set them. The source is the part's last supplier asked,
  or a store once the part's last two supplies came from it (the Gudang at once when no
  supplier is known), so one request for idle stock does not replace the supplier; what a
  store sends to a Gudang is never its source. The owner may pin one, which stops counting
  when that supplier is archived. A part that servisan here wait for or a booking needs is
  to order too, even with no use yet. The owner's own "Pesan saat sisa" wins; 0 is
  "Jangan dipesan lagi", except for who waits. Stok's "Perlu dipesan" lists the parts below it, what runs out
  first on top, each as "Pesan 12 · Cukup 4 hari lagi". At a Gudang, use counts what it
  sends to stores. Tanya AI and Beranda read the same numbers. The owner changes a part's
  number, its source, that source's arrival days and the store's "Pesan tiap" in the part's
  "Pemesanan". From 08:00 WIT each day, whoever buys for a store (Belanja sparepart) gets a
  push when one of its parts will run out before a new order could arrive; each part is told
  once while it stays at risk. The push names no part; a tap opens Perlu dipesan.
  Owners also get two Stok views: "Lama tidak keluar" (on the shelf, nothing moved for 90
  days, the same list Tanya AI reads; a part only ever counted is timed from its first count) and "Tidak dipesan lagi"; ticked parts become
  "Jangan dipesan lagi" or "Pesan lagi" in one step, with Batalkan.
- A Manajer sees Uang masuk and Kas balances for their own stores. Buy prices, stock value
  and supplier debt stay owner-only.
- Owners open the app on Beranda; Manajer keep opening on Perlu dicek; staff are unchanged.
- Perlu dicek is one ranked list (2026-12-22): people waiting come first, then money at risk
  (the largest first), then the rest.
- The phone searches Perlu dicek and marks several records checked together as the PC does
  (2026-12-26): the search forgives typos and reads the kind picked or every kind; in one kind a
  long press ticks flagged records. Each is judged by itself, and those refused are named and stay.
- On the phone, pulling a place's page or list down syncs and reads it again (2026-12-26). It ends
  within 10 seconds, the sync going on behind it; with no internet, or when 10 seconds were not
  enough, it says so. Records, steps
  and Latihan are not pulled down.
- Figures are counted on the server for what the person may read, never stored on the
  device. Offline, Beranda says so and the real lists still work.
- Owners of several stores act on every store from one phone (2026-12-09): a store
  switch on Perlu dicek and Kas reads that store live (online, signed in) and lets them
  approve or reject requests, check Perlu dicek items and Cocokkan mutasi there. Other
  work stays on that store's own devices. Approval pushes reach deciders' own phones in
  every store; a tap opens that store and the request. On Beranda, another store's Kas
  cards open that store's Kas the same way; its other cards open nothing, since its
  lists are on its own devices.

## Customers, loyalty and optional payroll extras (2026-12-09)

Agreed with the owner on 2026-12-09.

- **Pelanggan:** a customer list (search by name or number) and a customer page with
  all their servisan, purchases and bon owed. Owner or Manajer sets the price category
  there and fixes the name or number; only owners set the bon limit (2026-11-29). Each
  store keeps its own list.
- **Titipan pays for servisan** (2026-12-22): a customer's Titipan can pay the DP, the
  pickup and anything still owed on their own servisan, at the store that holds the money,
  never past what is left. The slip and the WhatsApp text show it, and Kas lists every use
  for the owner.
- **KTP** (2026-12-22): on an unpaid bon, while taking a Titipan, and on the customer's
  page, "Foto KTP" photographs the customer's KTP, fills in the NIK and name to check
  against the card, and keeps all three on the customer as proof. It is optional and
  never blocks the bon or Titipan. Whoever may sell can keep one; only owners can open
  one, and everyone else sees that one is kept and when. A shop device drops the photo
  once it is uploaded. A new KTP takes the old one's place, and owners still see the
  earlier ones. The KTP's name does not change the customer's name.
- **Tukar barang** (2026-12-22): in one step the goods brought back pay for the goods taken.
  A Kasir may do it alone within the store's 7 days for returns when the new goods cost the
  same or more; when money goes back it needs the owner or a Manajer.
  A piece of a Paket swapped for another option of the same product at the same price keeps the
  Paket's saving, so nothing is to pay (Joseph 2026-12-26), also when all of its pieces are
  swapped. Any other swap loses it. The new piece
  then belongs to that Paket: brought back for money later, the saving comes off it.
- **Gabungkan pelanggan yang sama** (2026-12-22): the owner and a Manajer may join two records of the
  same customer in Pelanggan. Nothing is deleted or rewritten: the other record is read under the
  one kept, its bon, Titipan, servisan and purchases add up there, and its name and number still
  find it. "Pisahkan" undoes it, except once Titipan of the two was spent together. The price
  category, bon limit and order link are those of the record kept; the other's order link stops.
  A number on either record is enough for bon. A phone that had not heard of a join, or of the two
  being separated, may still sell at the terms it knew.
- **No loyalty:** no points, stamps or vouchers. Regular buyers get Reseller or Grosir
  prices instead; points would let staff put sales on their own number.
- **Sales commission** is an optional store setting, off by default, with the
  technician commission's rules: a percentage of the profit on a sale to whoever made
  it, earned once fully paid, taken back by a return or Batalkan, paid in Bayar gaji.
  Set beside servisan commission in Gaji ("Komisi toko"); profit is the sale less its
  goods' cost, a sale whose goods have no cost yet waits, and the rate in force when it
  was earned applies.
- **BPJS and PPh 21** are optional per business, off unless the owner turns them on.
  BPJS: per employee programmes, the worker's share held back in Bayar gaji, the
  store's share a cost, official rates filled in and editable, and the month's total
  to pay shown (Bolusi does not pay it). Built: the main owner turns it on for the
  business ("Atur BPJS" in Gaji, its own permission); each person's programmes and an
  optional reported wage sit in "Atur gaji"; the payout records the worker's share
  held and the store's share; the owner records the actual BPJS payment in Kas as a
  cost, under "BPJS & PPh 21 karyawan", which joins the list when either is turned on.
  Pembukuan (Joseph, 2026-12-27, "All 10"): what was held back and the store's share are a cost of
  the payout's day and a debt in Neraca ("BPJS dan PPh 21 belum disetor") until that payment;
  with both off neither ever shows. PPh 21: each person's PTKP status, the
  monthly withholding from the TER table, the yearly total for the A1 slip; no
  e-Bupot filing. Built: turned on beside BPJS ("BPJS dan PPh 21"); the status is set
  in "Atur gaji" (none set counts as TK/0); each month the TER rate (PP 58/2023) on
  pay plus the store's Kesehatan, JKK and JKM shares; December, or a leaver's last
  payout, settles the year by Pasal 17 after biaya jabatan, JHT/JP and PTKP, paying
  back any overpayment; the person's page shows the year's A1 figures.

## Attendance (2026-12-10)

Agreed with the owner on 2026-12-10.

- **Absen:** everyone clocks in and out on the store's phone or PC with a photo of
  themselves (front camera, or the back one when that is broken), from the account menu. The photo must be their own, taken
  on that device for that clock: one taken more than 5 minutes before, or one an earlier
  clock used, is refused.
- **Place as evidence:** where the device knows its place (the phone asks once, in
  context, and waits a few seconds), the signed op carries it. The server compares it
  with the store's spot: farther than 300 m beyond the fix's own accuracy goes to Perlu
  dicek ("Absen perlu dicek"). A clock is never refused for its place, and a clock
  without one (a PC, location off) is recorded and never flagged.
- **Phone time as evidence:** late is counted from the time the device stamps, so a clock
  that reaches the server more than 15 minutes after that time (a phone clock set back, or
  one offline) also goes to Perlu dicek with both times ("Jam di HP tidak cocok"). A clock ahead of the server is
  refused at push.
- **Late:** the owner sets a start time and the spot per store ("Jam masuk dan lokasi
  toko"; the spot is pasted from a map or taken from the phone at the store). A first
  clock in more than 10 minutes after the start time is late, counted from the start time.
- **Absensi** sits beside Gaji under Kas for owners and Manajer (its own role switch,
  "Lihat dan atur absensi", owner decision 2026-12-11): the month's late tally per person, each
  day's in and out with notes, and each clock's photo and distance. Far clocks in Perlu
  dicek follow the same switch. Nothing is deducted from pay automatically.
- **Leave (owner decision 2026-12-16):** whoever keeps Absensi records a person's Cuti, Izin,
  Sakit or Libur from a day for 1 to 31 days, with an optional note, and can take it away; never
  their own. A day the store was open (someone clocked there), that is over, on which someone who
  had already started clocking at the store neither clocked nor had leave counts as "Tidak masuk".
  Absensi's "Rekap bulan ini" shows each person's late days, missing days and leave days; the list
  has a "Tidak masuk" filter, and the Excel file says it per day. No pay is cut for either.
  "Jam kerja" in "Lainnya" (Joseph, 2026-12-27, "All 10") adds up each person's days and hours in the
  month, from each clock in to the clock out after it; a day without the clock out is named apart.
- **A week of their own (2026-12-24, recommended options, the owner's answer pending):** whoever
  keeps Absensi sets each person's weekly days off and, where it differs, their start time, one for
  the week or one per weekday ("Jadwal karyawan"); never their own. Someone without one works every
  day the store is open, from the store's start time. The grace stays the store's. A day off is
  never "Tidak masuk", and coming in on one is never late. A new week counts from when it is set:
  days already judged stay as they were.
- **Forgotten clocks (2026-12-24, recommended options, the owner's answer pending):** a day whose
  last clock was coming in reads "Belum absen pulang" once it is over, and that person's Absen asks
  for the time, up to a week back. They send the day, time and reason ("Lupa absen"), and an owner
  or Manajer approves; or whoever keeps Absensi adds the clock from that day themselves. Nobody adds
  their own. It says who added it and why, stands beside the clocks made with a photo, which are
  never changed, reaches 62 days back at most, and can be taken away again.
- **Told the morning after (2026-12-27):** at 08.00 WIT whoever came in the day before and never
  clocked out is notified once, and a tap opens Absen, which asks for the time. Not those who set the
  attendance rules, nor anyone who sent the time already.
- **How a day is read (2026-12-25):** a shift that runs past midnight stays on the day it began: a
  "Pulang" before 04.00, within 16 hours of the "Masuk", closes the evening before. Only a "Masuk"
  says the store was open. Leave counts for days already begun that the person would have worked, and
  nobody is late on a day they have leave. Two leaves of one person never cover the same day. A clock
  added by hand is refused when it puts "Pulang" before "Masuk" or repeats one at the same minute.
  "Tambah absen" also takes someone with no clock that day. On the PC the clock's photo comes from
  the webcam or a phone, never a file; without either, staff use "Lupa absen".
- **Moves, leavers and corrections (2026-12-26):** a store asks nothing of the days someone also
  worked at another store, from when they joined it to when they left it, and judges the days before
  as always; where nobody recorded when they joined, all of the time before counts as there. Whoever
  left, deactivated or moved, keeps their missing days and leave up to the day they left, and nothing
  after it. A clock is far by the store's spot when it was made, or by the present spot where that is
  nearer. A "Masuk" before 04.00 after a "Pulang" of the evening before, within 16 hours, is still
  that evening, and going home from it ends that evening until 06.00. A day off is never late, also when it was set after they came in. A forgotten clock
  someone asked for before they left can still be approved, and one of a day they worked still added.
- **Owner's answers (Joseph, 2026-12-27, "Change all eight"):** the store's start time moves with its opening
  hours, so on a weekday it opens an hour later, late is counted an hour later; a person's own start
  time still comes first. An Izin may be for
  part of a day, from one hour to another: they are not late while it lasts, and the day still counts as
  worked. Someone at two stores is judged by the clocks of both: a day clocked at either is not "Tidak
  masuk" at the other. A forgotten clock approved or added on a shared device asks for the approval PIN.
- **Asking for leave (Joseph, 2026-12-27, "All 10"):** staff ask for their own Cuti, Izin, Sakit or Libur
  from Absen, with a reason, offline too; whoever keeps Absensi approves it in Perlu dicek, which
  records it. Days already recorded are not asked for again. Recorded leave can be changed ("Ubah"):
  its kind, days, hours or note, never one's own; both halves of a change stand or fall together. A
  request says who is ill, so only the asker and those who read Absensi see it, and a colleague's own
  phone is not sent it.

## Bookings and the technician queue (2026-12-16)

Agreed with the owner on 2026-12-16.

- **Technician queue:** an owner or Manajer ticks which repair types each technician
  does ("Keahlian teknisi"; nobody ticked does every repair). The work queue runs: a
  customer waiting in the store ("Ditunggu di toko", set at intake or on the servisan), then
  bookings, then the earliest promised finish, then the oldest.
- **Suggested, never given out by itself:** intake and "Tugaskan" mark one technician
  "Disarankan": does that repair, clocked in today through Absen (unknown where the store
  does not use Absen), fewest repairs in hand. The counter may give the work at intake or
  leave it for later.
- **"Ambil servisan berikutnya"** takes the first unheld job in queue order whose repairs are the
  technician's; any other job may still be picked by hand. "Per teknisi" shows owners
  and Manajer each technician's open work, the late ones and the oldest.
- **Bookings ("Janji servis"):** staff record them, offline too. Each store also gets a
  public booking link (name, WhatsApp, model, problem, preferred time) that only makes a
  request; staff confirm it or propose another time. A slot is a date and an hour, with
  how many are booked that hour and no cap. "Janji hari ini" sits on Servisan; arrival
  is one tap to a prefilled intake. On the last open day before it, staff get a WhatsApp
  reminder to send;
  a booking still open when its day ends is "Tidak datang" and can be booked again. No DP; a
  booking may raise a Permintaan for a missing part and shows when it arrived. Hours are the
  store's opening hours, up to 90 days ahead.
- **Opening hours ("Jam buka toko", 2026-12-24, recommended options, the owner's answer
  pending):** whoever sets the store's reminders, the owners unless a role says otherwise, sets
  which weekdays it is closed, its hours, the same or per day, and dates it is closed (up to 31 days
  each, with an optional reason only staff see). Until then it is open every day from 08.00 to
  22.00. No booking is made, moved or agreed to for a time it is closed, on the store's page too. One
  already made for then reads "Toko tutup", also once the day is over: staff write to the customer,
  whom no message blames, then change the time. On
  a day it was closed nobody is "Tidak masuk" or late. A new week counts from the day it is set;
  closed dates may be added for a day that is over.
- **"Link janji":** one page per store, shared as a link or a QR code by anyone who takes phones
  in; an owner or Manajer turns it on, replaces it or turns it off. It shows the store's name,
  address and number, never how busy an hour is, and offers the open hours of the
  next 14 days. Requests come first
  under "Perlu dijawab" and tell the staff by notification: "Setujui", "Usulkan jam lain" or
  "Tolak", each opening WhatsApp with the answer written; so does cancelling a booking still to
  come, and moving one offers it. A "Tolak" made without having seen that a colleague agreed is refused, so the
  customer keeps the time they were told. After another time is proposed, staff
  tap "Pelanggan setuju" once the customer agrees. One number has at most 3 requests waiting.
- **The part a booking needs:** staff pick it from Barang on the booking. It then counts in
  Belanja and Minta barang until the customer comes, cancels or does not come. The booking and
  its row say whether it is there, on order or missing, one piece per customer: servisan in the
  store first, then bookings by hour. A missing part restocked from another store is asked of
  that store in one tap.

## Laporan and Pembukuan (2026-12-09)

Owner decision 2026-12-09: fixed reports and full bookkeeping in plain words, all counted on the
server from what the stores already record, never kept on a device.

- Every number opens the records behind it (Joseph 2026-12-27, "tap any number to see its records"):
  Beranda's figures, and in Laporan also each store's income and profit and every line of Uang masuk &
  keluar. Totals of what stood on a day (Neraca, neraca saldo), tax, stock value and percentages open
  nothing: no list of records adds up to them.
- Laporan has six fixed reports, no report builder: Perbandingan toko; Penjualan dan laba per barang
  and kategori, and per pelanggan, kasir and jam (Joseph 2026-12-22); Servisan per teknisi and jenis servis; Kontrol staf (discounts on bills and sales, voids, emptied carts, cancelled sales, returns, Kas
  differences, stock corrections per person); Stok (value, slow movers, losses, and Kartu stok: opening, in, out, count difference and
  closing pieces per item for one store, Joseph 2026-12-22); Uang (payment method
  mix, Bayar nanti still owed and supplier debt by age). Any month or picked days beside the period before; every
  figure opens its records; owners download Excel. Kontrol staf counts a cancelled sale or a return
  under who asked for it when someone else approved it; a swap (Tukar barang) is not a return there. A Manajer sees only their stores and no costs.
  Reports need internet.
- One set of books per business. Each store has its own Laba rugi; Neraca ("Harta, utang dan
  modal"), Arus kas and tax are per business. The combined view takes out the Gudang's harga kirim
  margin: parts one store sent another count at the sender's average until used or sold, in Laba
  rugi and in Neraca's stock alike, and what the stores owe each other drops out. Parts still on a
  Kiriman are the sender's ("Kiriman belum sampai"). No Gudang keeps a drawer, so Bayar ke Gudang
  is the owner's draw in Untuk akuntan. Laba rugi
  is a tab of Laporan for whoever reads buy prices; each line opens its records.
  Neraca is the next tab: money in drawers and accounts, Bayar nanti owed, kasbon and stock value
  against supplier bills and DP; until opening balances are entered, what is left is the owner's.
  Arus kas follows (money at the start, each flow by purpose, money at the end), then Untuk akuntan:
  a neraca saldo whose opening line is what the stores started with and earlier profit, both read
  from the records. Anything that keeps its two sides apart has its own line, "Selisih belum
  dijelaskan" (2026-12-22). Parts on a nota that have not come yet are Harta, "Barang ditagih,
  belum diterima", so recording the nota first costs the owner nothing.
- What the stores do not record is entered through guided forms, never debit or credit: opening
  balances, equipment (its cost spread over its life by Bolusi), loans, and owner money put in or
  taken out. An accountant reads a read-only "Untuk akuntan" view (jurnal, buku besar, neraca
  saldo) with its Excel file; there are no free-form journal entries.
  Built in the owners' book (store devices never hold it): equipment bought from a bank account,
  the owner's own money or owned before Bolusi, worn down evenly over its months of use (an average
  month, read on demand, never posted); a loan into a bank account or still owed from before
  Bolusi, and payments split into what pays it down and interest; one starting balance per bank
  account. Each is cancelled, not edited; a loan only once its payments are cancelled. Owner money
  in and out already comes from Kas and the owner's own payments.
- Tutup bulan: from the 5th of the next month the owner closes a month with the approval PIN and its
  figures stay fixed. A later record for a closed month lands in the next open month as "Koreksi
  bulan lalu". Reopening needs the PIN and is logged.
  Built: only someone who keeps every store's books (cost and account money everywhere) closes;
  months close in order from the business's first month, and only the last closed one reopens,
  with a reason. Laba rugi, Neraca, Arus kas and Untuk akuntan are kept per store and for all
  stores together. "The approval PIN" is the decision PIN: asked on shared devices, not on the
  owner's own phone, as for money through an account.
- Tax is optional and off by default. The owner sets the business form (perorangan, CV or PT) and
  whether it is PKP. Omzet dan PPh final gives the month's 0.5% (PP 20/2026 made it permanent for
  individuals) with an Excel file; PPN and e-Faktur only when PKP. Sales commission and BPJS stay
  optional as well.
  Built: Laporan › Pajak, set by whoever keeps every store's books. Omzet is all stores' service,
  sales and other income per month; a person's first Rp 500 juta a year is free (UU HPP). PT
  perorangan and koperasi pay 0.5% too; a CV or PT does only up to the last year it names (PP
  20/2026 ended it for new ones), after that the page lists omzet only. PPN is not counted yet.
  A repair one of the stores bills another is not omzet: only the customer's own bill is counted.
  Omzet is counted before discounts (owner, 2026-12-26; PP 55/2022): a sale's discount and paket
  savings, a servisan's discounts and Kurangi tagihan are added back to what Laba rugi shows. Goods
  returned, cancelled sales and money given back are not omzet.
  A closed month keeps its row; omzet that reaches it late is added to the first open month.
  Paying it (owner, 2026-12-26): Pajak lists each finished month's PPh final with its last day, the
  15th of the next month. "Tandai dibayar" records it once per month for the whole business, from a
  bank account or the owner's own money, with the amount they may correct; it is cancelled, not
  edited. The store that recorded it cancels it, also after tax is turned off, and the others name that
  store. A month of last year stays listed until it is paid. It is a cost of its own in Laba rugi when paid, and its own line in Arus kas. While last
  month's is not recorded, whoever keeps every store's books is told on the 10th and the 15th
  (WIT morning), and Perkiraan uang of the whole business counts it, with this month's so far.
- **Akuntan (owner, 2026-12-26):** a store role with one switch of its own, "Baca pembukuan". In each
  store they are placed at they read Laba rugi, Untung per bulan, Neraca, Arus kas, Untuk akuntan
  and Pajak, with the Excel files; the business as a whole, and Pajak, need every store. Nothing
  opens behind a figure and nothing changes: no Beranda summary, Kas, servisan or stock, no closing
  a month, no recording a tax payment. Pay is one total a store and month, never by person: their
  reports go by whole months (the server widens any other days), and the jurnal enters pay and
  kasbon once a month without a name.

## Switching over: debts from before Bolusi (2026-12-13)

A store starts on Bolusi owing and being owed money from its paper days. The owner records it on
"Mulai menggunakan Bolusi" (Kas › Posisi kas on PC, a row on Kas on the phone), one sheet
(.xlsx or .csv, from Excel or a script) with a Jenis column, imported on the owner's device through
the same signed operations as entering each by hand. Owners only; no cash moves; the other side
of each entry is the opening balance (equity).

- Supplier debts: one bill per unpaid nota (number, date, amount, due date), no parts. Stock comes
  in through the Olsera import or the first stock opname. Never edited: cancelled and entered again.
- Customer bon: one opening amount per customer with a due date, counting toward the bon limit like
  a new bon. Titipan: one opening deposit per customer, spent like any Titipan.
- Kasbon: one opening amount per employee with an installment, repaid through Bayar gaji.
- Phones already in the store on paper are finished on paper.
- Customers are matched by phone (else added), suppliers by name (else added), employees by name
  (else the row is sent back). A row already in Bolusi is not entered twice.
- An entry is cancelled with a reason while nothing has been paid or spent on it.

An owner's Perlu dicek lists what a store still lacks before its first day ("Siapkan toko",
2026-12-22): first what the first day needs, in order (address, items, payment methods, the first
cash count, the debts above, karyawan), then what can wait (a Manajer still at Rp 0, reseller
prices, logo, terms). While nothing else waits, the page is titled "Siapkan toko" on the PC. A step leaves once done, "Utang dan bon lama" at
the first payment, and the whole list two weeks after that payment. A store that owed nothing and
was owed nothing says so on "Catat utang dan bon lama" ("Tidak ada", 2026-12-26): whoever may enter
the old debts answers, once for every device of the store, and the page says who and when. The
answer can be taken back ("Ubah jawaban"), and a debt can still be entered later; it then stands
instead of the answer.

## Supplier warranty claims and Titip jual (2026-12-16)

Agreed with the owner 2026-12-16 ("yes to all"). Claims build on Rusak and "Retur ke supplier"
above; they are not a second system.

- **Supplier warranty days:** each supplier has a default ("garansi 7 hari") and a part may have
  its own days, which win. A part's warranty runs from its last delivery from that supplier at the
  store before it went to Rusak (average costing keeps no batches).
- **Why a part broke:** whenever parts go to Rusak (set aside by whoever counts, a technician's
  put-back, a sale's Klaim garansi or a customer return) staff choose "Cacat dari supplier" or
  "Rusak di toko"; a stok opname correction of Rusak carries no cause and is never claimable. Only
  supplier faults can be claimed; store damage stays a store loss and shows in Perlu dicek as every
  move into Rusak already does. Technicians are never charged automatically.
- **Siap diklaim:** claimable Rusak parts grouped by supplier, each with its deadline and proof
  (the servisan or sale it came from, the note or photo). One tap makes the return and a WhatsApp
  text for the supplier. A claim that runs out within 2 days shows in Perlu dicek.
- **While it is away:** a return keeps its courier and resi, added when sent or later, and may pay
  its shipping from a drawer (Kas shows it as "Ongkir retur"). A return the supplier has not
  answered 14 days after it left shows in Perlu dicek.
- **Who:** whoever buys parts ("Belanja sparepart") may send a claim; settling it stays with
  returns, and credit with whoever records bills.

**Titip jual** (consignment): goods a supplier leaves at the store, paid only when they are gone.

- An item is either the business's own or one supplier's Titip jual, never both; the same goods
  bought outright are a second item. The owner sets a fixed payout per piece ("harga setor");
  the store sets its own selling price. A new payout counts from then on.
- Sold, used or written off like any item and counted in stock opname. Every piece that leaves
  the business other than back to its supplier adds its payout to what is owed that supplier; a
  customer return takes it off. Pieces missing at a count are owed like a sale.
- Paid through the existing "Bayar supplier"; the supplier gets a WhatsApp statement of what sold,
  what is left and what is owed. Unsold pieces may be taken back by the supplier at no cost.
- Not the business's asset in Neraca; its cost reaches Laba rugi only as it sells, at the payout.

As built:

- **Nothing owed is stored.** What a supplier is owed is read from the stock movements and the
  lines Laba rugi counts, so the two cannot drift.
- **Whose goods a piece was is the server's order, not a phone's clock.** After each push the
  server records for every movement of an item that ever was Titip jual whose goods it was then
  (`inventory.stock_owned`, written only by the server). Time only picks the harga setor (a
  supplier's first one when the movement reads as earlier). A harga setor dated at or before the
  item's latest terms, or before a movement the server has not judged, is refused. A movement a
  phone has not sent yet reads by the terms at its time until the server answers. Counts still
  take their change from the order of device times, like all stock.
- **A piece that comes back** (cancelled sale, return, put-back) takes off what the piece it
  reverses put on: that supplier and that harga setor, first out first back, whatever the payout
  or the supplier is now. A count that finds more only cancels what earlier counts put on, never
  below nothing: extra pieces come in with "Terima titip jual", not as credit.
- **Titip jual money is separate from bills.** Only money paid through "Bayar titip jual" (a tag
  on the payment) pays Titip jual; other money pays bills and bill credit as before, so a bill
  that reads paid stays paid. Paid beyond what is owed waits for the next pieces ("Lebih bayar").
  The supplier page's bill total is titled "Tagihan belum dibayar".
- **Who:** only the owner sets the supplier and the harga setor (`inventory.set_consignment`, with
  the approval PIN). Whoever receives deliveries counts Titip jual in ("Terima titip jual")
  and hands it back ("Ambil kembali"). Amounts show only to whoever reads both costs and bills;
  a device whose people do not read costs holds no harga setor.
- **Switching** an item between the store's own and Titip jual, or to another supplier, is refused
  while any store holds a piece (shelf, Rusak or on a Kiriman). The server decides: a device sees
  only its own store. Titip jual items cannot go on an order, a bill, a priced receipt or a supplier
  return; a mistaken receipt is undone with "Ambil kembali".
- **Kirim laporan** counts from the last payment for Titip jual, from the start, or from a typed
  date (dd/mm/yyyy; the app has no date picker). When the period's total differs from what is
  owed it says "Sisa sebelumnya" or "Sudah dibayar"; nothing left reads "Lunas".
- **Barang** filters by "Pemilik" (Milik toko, Titip jual). A Titip jual item shows no buying
  unit; ownership decisions go through `inventory/ownership-machine.ts`.

## Blocking a lost device (2026-11-25)

- Pengaturan › Perangkat (phone and PC) lists the store's devices with their last
  sync and offers "Blokir" to whoever holds `auth.device_revoke`. The device in
  hand cannot block itself; the server's own signer cannot be blocked. Below them stand
  the devices of every other store the person may see, so a phone lost at one store is
  blocked from any (2026-12-27).
- **"Pindah toko" takes the device in hand to another store** (2026-12-27), for someone who
  may block it and register devices at another store. It goes online only, once
  nothing is left that exists on the device alone: every change, photo, new PIN and chat
  message sent, every refused record checked. Unfinished forms go, which the confirmation
  says. It takes no new records while leaving, erases itself as a blocked one does, keeps
  its printer and paper, and opens the register screen, where the new store is chosen. If
  the answer is lost, nobody works on it until the server says whether it left.
- A blocked device erases everything the next time it reaches the server (data,
  photos, caches, keys, sign-in). The server must answer `DEVICE_REVOKED` first;
  no other failure erases. Unsent changes are lost: the confirmation names the
  last sync instead of counting them. It then shows the register screen with the
  reason.
- Deactivating someone also blocks their personal phone; shared store devices
  stay as they are.
- Uploads left unfinished for 48 hours are deleted on the server; the device
  starts that upload again.

## Where each phone is (2026-11-28)

Agreed with the owner, who compared a sticker printer (about Rp 750.000 per store)
with the stores' habit of wrapping the phone in its slip and kept the slip.

- **No phone labels.** Phones stay wrapped in their slip; no label printer and no
  tear-off strip. Shelves and drawers follow the servisan number, so the app records
  no shelf.
- **Di toko:** a board view of every phone still in the store, finished and
  cancelled ones too, in servisan number order (the shelf order), with its status
  and technician. Everyone who reads servisan sees it.
- **Cek HP:** whoever hands phones back (`repair.handover`, so no new permission)
  walks the shelves and ticks each phone found; saving names the rest as not found.
  A phone the latest check of it did not find, still in the store, is flagged ("Tidak
  ditemukan" view, Perlu dicek, the servisan) for the counter and owners, never the
  technician. A later check that finds it, a single "Sudah ketemu" on the servisan, or
  its handover ends the flag. Other work on the phone does not.
- **Offline:** a check is the shelf at the moment it was made by the checking phone's
  clock. The server checks only that it names this store's servisan, each once; a
  phone handed over on another device meanwhile simply leaves the list.

## Riwayat perubahan: who changed what and when (2026-12-16)

Agreed with the owner on 2026-12-16:

- Only owners read it, for the stores they own. Business-wide changes (roles, the main owner's
  settings) are the main owner's alone. Manajer do not see it.
- It sits in Tim, and every servisan, item, customer and colleague opens its own history.
- By default it shows changes taken in, changes the server refused (with the reason), and changes
  to staff, roles, devices, limits and settings. Sign-ins, lockouts and refused attempts show only
  when "Masuk & percobaan" is picked.
- One plain line per change: what was done, the record and its figures, who and on which device.
  Risky changes show before and after. A line opens its device, place, when it was made and when
  it reached the server, and whether it was late or made on a wrong clock.
- It is read live from the server after the PIN check and is never kept on the device, so it needs
  internet. Owners can download it as Excel. There is no typed search: a record is found with its
  own search, then opened from there.

## New staff: Mulai and Latihan (2026-12-22)

Agreed with the owner: someone with no primary schooling can do the job unaided.

- **Mulai** is where every Kasir's and Teknisi's day starts, new or not: the few jobs they do,
  as large buttons in shop words. A Kasir has Terima HP, Serahkan HP, Jual barang and Tutup
  kas; a Teknisi has the servisan to repair now (a customer waiting in the shop first, never one
  that waits for a part) and Ambil servisan. A made role gets the jobs its permissions allow.
  Every other place stays as it was. Whoever decides (owners, Manajer) still opens on Beranda.
- Until they have clocked in, a line on Mulai says "Belum absen hari ini" and opens Absen; not on a day
  off, on leave or while the store is closed (Joseph, 2026-12-27, "All 10").
- Their own half-done intake, handover or cart comes before Mulai after the app was closed.
- **Latihan** guides a person through each job on the real screens one step at a time, then lets
  them try freely. It runs in a made-up store that lives only in memory: no database, key or
  connection, new each time, with exactly what the person's own role may do, a made role included,
  and limited only where they are for real (by the made-up store's amounts). WhatsApp and printing are
  held back too, and the strip on top says so. A lock ends it. So practice never reaches real
  stock, money, customers or reports.
- Every role has lessons, owners and Manajer included (owner, 2026-12-22): "proper, comprehensive,
  but also easy to understand", interactive and animated. Which ones a person sees follows their
  permissions. Everyone finds Latihan in the account menu, a Kasir and a Teknisi on Mulai too. A
  lesson ends when the job is really saved in the made-up store with the answers it asked for; a
  save with other answers is not praised but done over.
- Beyond the daily jobs there are lessons for a servisan's parts, waiting for a part, asking a new
  price, Kiriman, Absen, Cuti atau izin, kasbon, paying salaries, adding staff, their limits and
  reading Beranda. Reading Beranda saves nothing, so it ends when each figure has been looked at.
- Lessons follow the store's real work, paper and shelf included (owner, 2026-12-22: "model real
  store workflows ... what about printing?"). After an intake the slip is printed and given, and
  the phone goes on the shelf under its number; a handover starts from the number on the slip and
  ends with the printed nota; a sale ends with the printed struk. Nothing leaves the printer in
  practice. Kasir also learn Kabari pelanggan, Tanya harga baru, Klaim garansi, Cek HP and Setor
  ke bank.
- The lessons are one numbered way, in the order of a day in the store, with what is done ticked.
  After each the next one is offered; any other can be opened too (owner, 2026-12-22).
- Every instruction can be played aloud, from recordings in the app, so it works offline. Customers
  have voices of their own (ElevenLabs, chosen by the owner 2026-12-22).
- Most people chat and clock in on their own phone and do the counter work on the store's PC or
  phone (owner, 2026-12-23). So on a person's own phone the way starts with what they do there
  (Absen, Chat; for owners and Manajer also Cuti atau izin, Beri keputusan and Baca Beranda), and
  the rest follows under "Di toko", still open to learn there. A store device has one way.
- Latihan is offered at the first sign-in, once at the store and once on their own phone, can be
  skipped and never blocks work. Owners see in Karyawan who finished which job; those marks are
  the only thing practice saves.
- Whoever may edit staff can press "Mulai ulang" there (owner, 2026-12-23: "get this up again for
  new employees"): the marks go in every store they work in, and Latihan is offered again at that person's next sign-in.

## Barang datang on Mulai (2026-12-27)

Agreed with the owner: staff take goods in from the start page, and he hears when something about
them is missing.

- **Barang datang** stands on Mulai for whoever may receive goods. It lists what the store waits
  for, supplier orders and Kiriman from other stores together, the overdue first; a tap counts that
  delivery in on the screen it always had, and the list comes back for the next box.
- Goods nobody ordered: whoever buys writes the order there; anyone else is told to ask the owner
  for one, so nothing enters stock without a record of where it came from.
- **Goods without a buy price or a bill** stand in Perlu dicek for whoever keeps the suppliers'
  bills, one row per order, until both are in or the goods went back. A missing price shows only to
  someone who may read buy prices. Receiving is never held up by it.

## WhatsApp that sends itself (2026-12-22)

Agreed with the owner as a trial in one store. The server sends; the partner is Dualhook for this
trial (owner, 2026-12-22), with a cheaper link of our own to be found before more stores join.
Signing up, paying and linking the number are the owner's own steps, and until a number is linked
the switch cannot be turned on.

- **What is sent:** a price change right away, with the status link where the customer answers it;
  "HP siap diambil" two hours after the phone is ready; reminders on the store's reminder days
  (3, 14 and 30). Only while staff have not told the customer themselves and the phone is in the
  store, and only between 08.00 and 20.00 WIT. A phone the latest Cek HP did not find is not
  announced as ready until it is found. The intake link, review asks and follow-ups stay
  taps by staff.
- **Consent:** intake asks "Boleh kami kabari lewat WhatsApp?", Ya or Tidak, and the slip prints
  the answer. Without a Ya nothing is sent. A reply of "BERHENTI" ends the messages,
  courtesies around it included ("tolong berhenti kak"); in any other sentence it does not.
- **Limit:** each store has a monthly limit, Rp 500.000 to start (about 1,400 messages at Rp 357).
  Those who set it are told at 80%. When it is used up the messages stop until the next month and
  staff tell customers by hand. The partner's own fee comes on top.
- **A message that fails** never counts as told: the customer goes to "Perlu dikabari", and the
  servisan says what to do ("Telepon" for a number without WhatsApp, otherwise the usual message).
- **Replies** arrive in the number's own WhatsApp and also show on the servisan, to whoever takes in
  customers there (only to the owner when it is their personal number): what this customer wrote from the intake until a week after pickup, read live
  and never kept on a device. With two servisan at once, both show them. Staff answer in WhatsApp.
  A typed "setuju" never approves a price; only the status page's button does.
- **A link that ends** (2026-12-27): the main owners are told when the store's number stops sending,
  or the person whose own WhatsApp it is, at most once a day. A tap opens "Nomor WhatsApp". Taking the
  number off in Bolusi tells nobody.
- **Optional** (owner, 2026-12-23): a store without a linked number works as before, staff telling
  customers by hand, and the screens say so.
- **Number:** the store's existing number, or a main owner's personal WhatsApp for one who serves
  customers from it (owner, 2026-12-23), linked through a Meta partner. The owner picks which on
  "Nomor WhatsApp". A personal number can serve several stores, and automatic messages go out from it
  only at the stores its owner picked; a store's own number comes first. It stops speaking for stores
  when its person is no longer a main owner. Taking the number off a store switches that store's
  automatic messages off. Another main owner can take it off a store but not read or change it.
  Before linking, the page says what changes: WhatsApp for Windows stops, so the PC moves to
  WhatsApp Web.
- **Who reads the chats** (owner, 2026-12-22): a store number's chats are for the staff who handle
  its customers and for the owner; a person's own number's chats are only for that person, family
  and friends included, and the page says so before linking.

## Perkiraan uang: cash and stock looking ahead (2026-12-23)

Agreed with the owner. Part of Beranda, for whoever keeps the books; how it is counted is in `docs/ai.md`.

- **One forecast for the whole business** over the next 30 days (every drawer, bank, QRIS and EDC), and
  the same for one store.
- **Money in** is the usual income of each weekday over the last 8 weeks, leaning towards a weak week.
  What customers owe is shown beside it and never counted.
- **Money out** is supplier bills by due date (overdue counts as today), pay, Biaya rutin, usual daily
  costs, usual buying of goods and what owners usually take out. The payday is a setting: the end of the
  month, the 1st, or another day.
- **"Batas aman"** is the least money the owner wants to keep. Beranda shows the lowest day and its
  cause. One push for each expected shortage.
- **Too little history:** before 4 full weeks of records only known bills and pay are counted and it says
  it is not ready. After that it is always called an estimate.
- **Idle stock before buying:** parts unmoved for 90 days in another store are offered as a request to that
  store before a supplier order, never more than it holds less what open requests already ask of it,
  with one tap back to the supplier. The other store still agrees. The
  supplier stays first when the part would run out before a Kiriman arrives and the supplier is faster.
- **It helps decide, it never forbids:** at most three plain steps, with amounts and names, which open the
  place where the work is done. Tanya AI answers from the same count.

## Internal chat (2026-12-16)

Staff coordinate in Bolusi instead of WhatsApp. Customers stay on WhatsApp.

- **Who talks:** every store has its own conversation for the people who work there
  now, with nobody creating or maintaining it. Any two people can chat one to one,
  across stores. Anyone can create a group and add people; only an admin renames
  it or removes someone, and when the last admin leaves the longest-standing member
  takes over. Outsiders (a supplier, a courier) who can only chat are not built:
  Joseph set them aside on 2026-12-18, so Chat is for staff and owners only.
- **One device, both jobs:** a person's own phone carries their normal work and
  their chats. On a shared store device a person's chats open after their PIN, and
  the server takes a message only from a person it has proven itself.
- **Owners read everything,** one-to-one chats included, from "Semua percakapan"
  in Chat: every conversation with a message in it, read from the server and never
  kept on the device, with a deleted message as it was written and each earlier
  text of an edited one. It is only read there, never answered. The main owner
  reads all of them; a store's owner reads that store's chat and every chat one of
  its people is or was in (`platform.chat_read_all`, owners only, no role switch).
  They search its words there, in deleted messages and earlier texts too, and "Pesan dihapus"
  lists only the deleted ones (2026-12-27).
  Staff screens do not say that owners can read their chats (Joseph 2026-12-17).
- **Nothing is lost:** a message can be edited for 15 minutes and deleted by its
  author. An edit shows "Diedit" and keeps every earlier text; a delete shows
  "Pesan dihapus" and the server keeps the original for the owner. Messages are
  kept forever.
- **What can be sent:** text, voice notes (plain audio, no AI), photos, short
  videos, documents, the place one is at, and any record as a card (servisan, barang,
  pelanggan, penjualan, tagihan, kiriman). A card shows each reader only what their role may
  see. No calls, no polls.
- **Links and numbers (2026-12-26):** a web address in a message opens in the browser and an
  Indonesian mobile number offers WhatsApp, a call (phone only) and copying. Only http and https
  open, always at the address shown, and nothing is fetched for a preview. Amounts, IMEIs, record
  numbers and bank accounts are left alone.
- **Several photos at once (2026-12-26):** up to 10 are chosen together, or pasted or dropped into
  the chat on the PC and web, where a video or a document can be dropped too.
- **Second part (agreed 2026-12-26):** sending on, pinned messages, marking unread, more
  reactions, the "Pesan baru" line, a notice to people added to a group, "Info pesan", typing and
  last seen. The rules are below.
- **Files, shares and places (agreed 2026-12-26):** sharing into Bolusi from another app, saved
  videos, Office files, "Buka", "Simpan" and "Bagikan" on every file, and sending one's place. The
  rules are below.
- **Voice, photos and people (agreed 2026-12-26):** hearing voice notes faster or at the ear,
  hearing one before it is sent, a chat's photos and files together, several group admins and
  profile photos. The rules are below.
- **Many chats, long history (2026-12-26):** a chat kept at the top, only the unread chats,
  several messages at once, starred messages and a day to go to. The rules are below.
- **Work on top:** an announcement lists who has read it ("Sudah dibaca", small and
  inline), and any message can become a task for someone.
- **Offline:** messages written offline wait with a clear mark and send on their
  own. Each conversation shows sent and read ticks, replies to a message, reactions,
  mentions, mute and search, the same on phone, PC and web.

Chat is not written as signed operations: a conversation is read by its members
rather than by a permission, and its history is paged instead of held whole on
every device. The server keeps the conversations (`apps/server/src/chat`) and a
device keeps a cache and an outbox.

A card carries only which record it is, and a person sends only a record they may
read. Every reader sees its number or name, written by the server. The rest (the
customer, the status, the stock) comes from the reader's own device, by the reads
their role already uses there, so someone at another store or without the
permission sees the name alone. A card opens its record where the reader may open it.
A customer's card has no public name: a reader who may not read that customer sees
only "Pelanggan" and the store. A sale, a supplier bill and a Kiriman show their
number; a Kiriman is read at both of its stores.

A photo sent in a chat rides the media upload like every other photo, and the
server lets a person open it only while they may read its message: a member of the
conversation, the message not deleted, the file uploaded by the device that sent it.

Documents (2026-12-26) are PDF, Excel (xlsx, xls), Word (docx, doc), PowerPoint (pptx), CSV and
text, 16 MB at most and one to a message. Never a program, a web page, an SVG, an archive, an
Office file with macros or a program set into it (told by its content, also inside a sheet set into a letter), or one whose password hides whether it has them, a Word file from before
Word 97, or an old PowerPoint file (ppt), whose macros cannot be told from its slides. The device reads the file itself before it keeps one and the server reads
it again: a file that is not what its name says is refused. A video already on the phone or the PC
may be sent up to 60 seconds and 48 MB; Bolusi does not trim one, only the iPhone's own picker does.

"Simpan" and "Bagikan" stand under each video and document and in the photo viewer once the photo is
there. On the phone a tap on the document's card opens it; the PC has a "Buka" beside "Simpan"
(2026-12-26). The file is fetched as the person who asks and checked against its message, so whoever may not read the
message gets nothing. On a phone "Simpan" puts photos and videos in the gallery and documents in
Unduhan (Android) or Files (iPhone); before Android 10 it opens the share sheet. The PC opens the
file in its own program or asks where to save it, and has no "Bagikan". What is saved or opened
elsewhere is outside Bolusi from then on. Bolusi's own copy of an opened file goes as the person
locks or leaves (on the PC once its program closes it), and of a saved one at once. On the PC such a
file carries Windows' mark of a file from the internet, so Office opens it for reading only; without
that mark it is not opened. A file opens only when it is the one its message names, by its type,
size and content.

Pictures, videos, documents and words can be shared into Bolusi on a phone. After the PIN the person
chooses up to 5 chats, may add words, and sends: photos in one message, each other file in its own,
10 files at most and 144 MB together. A text or CSV file goes as a file, never as its address in
words. An iPhone's clip is written anew as MP4, or refused. What cannot go is named with its reason. Until "Kirim" nothing is kept in Bolusi;
the copies are deleted once it is sent or closed, after 15 minutes behind the lock, and when the
app starts again. Opening Bolusi from Recents does not offer a share again, and an update waits while
one is there. A share is for whoever unlocks next and nobody after them.

"Kirim lokasi saya" (phones only) reads the place once, shows how sure it is and sends it when pressed;
it is never followed. The message is a card with "Buka di Maps", and no map is fetched. The server
refuses impossible coordinates. An app from before this reads the place as
a Maps address, and a new kind of document as its name.

Search (Joseph 2026-12-17: fuzzy, covers photos, videos and the rest, and never
loses a message). One field finds conversations by name and every message the
person may read. The server searches its whole history, since a device holds only
the newest messages: each typed word may be part of a word, in either spelling, or
carry a slip, and a find can also be asked for by what it carries (photo, video,
voice note, document, servisan or barang). File names and record numbers are searched
too. Finds come newest first, page by page to the end, with the found words in
bold, and a find opens its conversation at that message. With no connection the
device searches what it holds and says so. A conversation has its own search, which
keeps the finds to it and heads each by who wrote it. The words of a search whose
find was opened are offered again at the field (the last 8, per person; kept on a
person's own phone, on a shared device only while they stay signed in) and are
emptied after asking.

"Teruskan" sends a message on to up to 5 chats the person can write in, offline too. The server
takes its words, files, place and card from the original, so nobody can put words in it; it is marked
"Diteruskan", never says whose it was and cannot be edited. Only someone who may read the original now can send it
on, not once it is deleted, and what was sent on before stays. A card still needs the sender's own
permission to read the record. Answers, names, tasks and announcements do not go along. A colleague
never chatted with is listed under the chats ("Belum pernah chat"), here and when something is shared
into Bolusi; their one-to-one chat opens with what is sent (2026-12-27).

A message that waits to be sent can be changed however long it waits, and goes out once, with its
last words and no "Diedit": nobody read the first ones. If it was on its way at that moment, it
becomes an ordinary edit. A voice note, a message sent on and a refused message are not changed.

When a photo, video, voice note or document will never reach the server (refused there, or spoiled
on the device), its message says "Foto gagal dikirim." to everyone who reads it, and tells its writer
to send it again as a new message. The device that took the file reports it, and the mark goes if
the file arrives after all (2026-12-27).

Anyone in a chat can pin a message for everyone there ("Sematkan") or take it off. A chat keeps 3,
and one more takes the place of the oldest. The chat says who pinned; a deleted message leaves.

A person can mark a chat unread for themselves. It follows them to every device, counts one on the
Chat place unless the chat is muted, never takes back a read tick, and goes when they open the
chat. People added to a group find it marked so, and are notified once ("Anda ditambahkan ke grup",
with its name on their own phone only).

A person keeps up to 3 chats at the top of their own list ("Taruh di atas" in a chat's menu); the
server refuses a 4th. "Belum dibaca" beside the search narrows the list to the chats with something
unread, one marked by hand too. It and a search never narrow the list together, "Lihat semua chat"
under the list and the phone's back undo it, and on the PC a chat opened from it stays listed while
it is open.

"Beri bintang" keeps a message findable for the person alone, on every device of theirs; nobody
else is told. "Berbintang" beside the search lists them newest first, in all chats or in one, and
opens each at its message. A message that is deleted, or in a chat the person has left, leaves the
list.

Several messages of one chat are chosen by a long press and then a tap on each (on the PC "Pilih
beberapa pesan" behind "Lainnya" in a message's menu), 20 at most. A tap on a message still opens its menu. Together
they are sent on in their order to up to 5 chats, copied, starred, or deleted. What none of them
allows is not offered; copying says how many had no words, and deleting asks first and says how
many are other people's and stay. Back, or Escape, ends the choosing before it leaves the chat.
Every step is judged message by message, by the device and again by the server.

In the search of one chat "Lihat pesan pada tanggal…" opens the chat at the first message of that day, by the
stores' clock, or of the next day that has one, and says so. The device answers for the days it
holds; an older one is asked of the server and needs a connection.

"Info pesan" shows the writer of a message in a group or a store's chat who has read it and who has
not. Someone who came later is in neither list. For a store's chat that is known from this part on:
who came to the store before it may be listed as having read what was written before they came.

A chat with unread messages opens at a "Pesan baru" line over the first of them. The line stays
where it is until the person leaves the chat. The pins stand in a bar under the chat's name, newest
first: a press goes to the one shown, and the next press to the one before it. Taking one off can be
undone at once, which puts it back in its place with no note in the chat (only by the person who took
it off, within 5 minutes; later it is a new pin), and pinning a 4th asks first which one goes. A notice about a new group opens that group, fetching it first if the device
does not have it yet.

While someone types, the others who have that chat open see it under its name, and those who look at
the chat list see it on its row. It is never stored, wakes no phone and ends after 7 seconds of
silence. Nothing is told about someone whose app is behind another, locked, signed out or without a
connection. A one-to-one chat shows "Sedang aktif" or when the other person last
had Bolusi open, unlocked as themselves; background work and notifications do not count. The server
keeps one time per person for each device they used in the last day, and they are active while any
of them is. With no connection neither is shown.

What is being written stays with its chat on the device, on a shared one too: the words, the message
answered or rewritten, and the photos or file added, which the device keeps for a day
from when the first was added. One still being prepared when the chat is left joins them. The list
marks it "Draf". Only a voice note still being recorded is asked about before its chat is left. A
person taken out of a chat is told, can copy the words they had not sent there, and is told of
photos or files deleted with it. A task that was not
made because someone else had already made the message one is told too.

A reaction is one of 36 emoji (six at hand, the rest behind "+"), one per person per message: another replaces it and
the same one again takes it back. It shows under the message with a count, the
person's own marked, and who gave what is listed. Given with no connection it shows
at once and only the last one waiting is sent. A deleted message takes and shows none.

A person mutes a conversation for themselves (a long press on its row or its info on
the phone, its header on the PC). The server keeps the choice, so it follows the
person to every device. A muted conversation is marked in the list, keeps its own
unread count in grey, and is left out of the count on the Chat place.

A person is named in a group or a store's chat by typing "@" and choosing them from
the people of that chat; the name is written into the words and marked where the
message is read. The server keeps only names of people who are in the chat. Where
two people have one name, the chat list, the chat's header, the name over a message, search results,
"Info pesan" and every list to choose from show what they do and their
store beside it, and the one chosen is the one named; a shared name typed by hand
names them all. An
unread message that names the reader marks its chat in the list and counts on the
Chat place even where the chat is muted. A rewrite keeps the names a message went
out with.

The counter PC has no server push. While its window is behind another program it raises a
Windows notification when a chat, a request to decide, work or goods for them, an order from a link or a booking
request comes in, naming no customer or amount; a click opens it. A new message also has its own
sound on the PC and in the browser, softer while another place is open in front, none while Chat
is and none for what waited before the person signed in; Settings, "Komputer ini" turns it off.

Notifications of a new message (owner, 2026-12-26: "all the features a mobile chat app should
have"). They reach the others in the chat on their own phones, browsers and the device they are
signed in on, and open that chat.

- **On someone's own phone** they show who wrote, the chat's name and the words (cut at 180
  characters), or "Foto", "Pesan suara", "Video", a file's name, "Lokasi", a card's kind and number; a
  customer's card says only "Pelanggan". Each chat keeps one notification that holds its newest.
  Many messages at once are combined, because Google passes on only 20 to a phone in a burst and
  then one every 3 minutes: a chat notifies at once, then at most every 30 seconds with the newest,
  and a long busy stretch in groups waits longer so that requests to decide, reminders and messages
  to the person alone still arrive. One that names the person, a task or an announcement does not
  wait for the 30 seconds. What was read or deleted meanwhile is not told.
- **Anywhere else** (a store's shared device, any browser, an older app, a phone the server cannot
  tell is that person's) they say only "Pesan baru di Chat", once per chat until it is opened.
- The server decides as it sends, from its own records: the phone is that person's own and
  registered as them, they still work at its store and are in the chat, and the message is not
  deleted. A send that is late, or has to be repeated, goes without the words. No log holds what a
  message says.
- Words already sent wait at Google or Apple for a phone that is off or has no internet, for 4 hours
  at most, and cannot be taken back from there. So a phone that was blocked, or whose person was
  removed or left the chat, can still show messages sent in the 4 hours before. After 4 hours the
  phone is not notified of them; they are in Chat when Bolusi opens.
- A name in a message always notifies, an announcement too; a muted chat otherwise never does.
- They pop up with a sound, as a request to decide and a reminder from Tanya AI do. The tone is
  chosen in Settings, "Nada pesan": four of the app's own, the phone's, or none, which still
  vibrates on Android. A kind someone had
  turned off or down in the phone's settings before stays so. In the chat on the screen a message
  gives only a light tick (Android).
- The number on the icon is the Chat place's count. Android shows a dot or number of its own from
  the notifications on the screen.
- "Balas" and "Tandai dibaca" stand under a message on someone's own phone. With Bolusi unlocked as
  them a reply is sent like any message. While it is locked the reply is kept in the chat's field
  and a notification says it is not sent yet: only the PIN shows who is writing. It stays until the
  reply is sent or removed. A lock takes no notification away on someone's own phone. Time spent in other apps counts towards the lock.
- A notification goes once its chat is opened or read elsewhere, its message deleted, or the next
  person signs in on a shared phone. An iPhone takes away one read elsewhere or deleted when Bolusi
  is next opened. Nothing new is sent to a blocked phone; what already stood on its screen
  goes when Bolusi next starts there with a connection.

Voice, photos and people (2026-12-26):

- A voice note plays at 1x, 1,5x or 2x, which the device remembers for every note, and a tap or a
  drag on its bar goes to another part. On the phone "Dengar di telinga" plays it from the
  earpiece, and the note says so while it does; the choice ends when the phone locks. Holding the phone to the ear does not switch by
  itself.
- A recording is sent with one tap as before. "Dengar dulu" stops it instead, to be heard and then
  sent or thrown away; until it is sent it is on this device alone. One that reaches 5 minutes
  waits the same way instead of going out by itself, and a phone call only pauses it.
- "Foto, video, dan file" in a chat's info shows its photos and videos by month, its files and its
  links, read from the server page by page. A tap opens the chat at that message. A one-to-one
  chat has an info page too: the person's role and store, mute, and what the chat holds.
- A group can have several admins. An admin names another or takes it back, also their own; the
  server refuses to take it from the last one. A quiet line in the group says each change.
- A person sets or removes their own profile photo from their account menu ("Foto profil"), cut to
  a small square. Everyone who works in the business sees it on avatars, nobody else; initials show
  where there is none, and on the sign-in screen. An owner may remove one of the people of their
  stores (Tim, Karyawan), and only the main owner another owner's. The photo is not the
  attendance photo, is kept apart from uploaded media, and is never sent to an AI. A device keeps
  a small sealed copy and drops it once the photo is removed.

An announcement is a message sent as one from the adding menu, in a store's chat or
a group, never one to one. Only a role with "Kirim pengumuman di Chat" may send it
(owners and Manajer by default; the server refuses the rest). Each reader confirms
it once with a small "Sudah dibaca" under the message; the writer sees how many
have and opens the list of who has not yet. An announcement always notifies, also
where the chat is muted.

Any sent message can be made a task ("Jadikan tugas") by anyone in its chat: for
one person of that chat, with a day it is due if wanted. The one it is for, or
its maker, presses "Selesai" (and may take that back); only its maker changes or
removes it. The task stands under its message, and "Tugas" in Chat lists a
person's own open tasks, the ones they asked of others, and what was finished in
the last 7 days. The person it is for is notified once. The server keeps tasks
and applies these rules; a deleted message's task leaves the lists.

## What Tanya AI may read (2026-12-22)

Agreed with the owner on 2026-12-22:

- Tanya AI may read nearly everything the person's own role can open, and never more.
- Chats: the same as Chat already allows. Owners may ask about every conversation, others only
  about their own.
- Every photo sent in a chat may be described once by AI, so it can be found by what it shows.
- Conversations with Tanya AI are kept forever, until the person deletes them. Internal chat
  messages are already kept forever.
- WhatsApp: people should be able to connect their own number, and each store its own, wherever
  Meta officially allows it; otherwise through a Meta partner. One store tries it first.
  Chats on a person's own number are for that person only, not the owner. Chats on a store's number
  are for the staff who handle that store's customers and for the owner. Linking a number stops
  WhatsApp for Windows on it, so the page explains the switch to WhatsApp Web before it is linked.
- DeepSeek answers first in Tanya AI only; the other AI features keep their order.
- Next skills, one at a time: reminders, a photo or file in a question, more kinds of work filled
  in, and help with every screen and button of Bolusi.
- Reminders: anyone who may use Tanya AI can ask to be told something at a time or when something
  happens. It repeats what it understood, and one tap switches it on. Only that person is told, only
  what their role may see, and it never changes anything. News comes between 08.00 and 22.00 WIT.
  One list shows them all, and any can be switched off.
- Photos: up to 3 go with a question. Only the person who asked sees them again, and they are
  deleted with the conversation. A nota photographed for a store cost is kept with that cost.
- More work filled in, in this order: a new servisan, price changes, sending goods to another store,
  tasks for staff. Each is saved only by the person's own tap, for whoever may do it themselves. A
  new servisan is finished on the usual form, since the phone is still photographed and checked.
- Agreed 2026-12-27: one question may fill in several pieces of work, each on its own card. It tells
  what a part last cost and from whom, to who may see buying prices. An answer goes on after the
  person leaves the screen. A reminder is switched off by asking, with its switch under the answer.
  A reminder about a part's stock watches the store it is asked in, unless they say every store.

## Fewer repeat repairs (2026-12-23)

Agreed with the owner, so owners see which repairs, parts and suppliers keep coming back.

- **A repeat repair** is every warranty claim. The same phone back for the same repair type within
  30 days as an ordinary new servisan counts too, shown apart, as it may be a claim nobody made.
- **Why it came back:** whoever finishes a claim picks one reason: faulty part (and which one, from
  the parts recorded on the earlier repair), poor workmanship, new damage by the customer, or
  nothing wrong. One closed as Tidak bisa diperbaiki counts with no reason; a cancelled one does
  not. Only the first two count against a part, supplier or technician. An owner or
  Manajer can put the reason right later. A claim blamed on a part with nothing put into Rusak goes
  to Perlu dicek.
- **Laporan › Kembali garansi:** claims that came in over the days, beside the work done in the same
  days: by reason (with what their new parts cost), by repair type, by part, by supplier, and by
  technician and repair type. Every count opens its servisan. A Manajer sees their own stores,
  without costs. Technicians are for owners only, counted against whoever first finished the earlier repair and
  always beside how many of that repair they did.
- **Suppliers only when certain:** stock keeps no batches, so a part counts for a supplier only if
  they alone brought it since the store last had none (a Kiriman carries this to the other store).
  Everything else is "Supplier tidak pasti".
- **The alert:** a part or supplier with at least 3 faulty returns in 90 days, and at least twice the
  usual for the same repair types, goes to Perlu dicek as "Sering rusak", which opens the
  report. The usual is never taken as less than 2%. A part is flagged before its supplier, and not
  again while the flag waits or for 30 days after. Whoever orders sees "Sering rusak: 5 dari 18
  dalam 90 hari" under that part or supplier, counted over every store. It never blocks an order,
  and offline the order says nothing.

## A servisan that cannot be repaired (2026-12-24)

Agreed with the owner, so a technician no longer leaves such a phone open or waits for an owner.

- **Tidak bisa diperbaiki:** once work has started, whoever repairs the phone closes it with a
  reason (mesin rusak, rusak karena air, sparepart tidak ada, akun terkunci, or another in words)
  and at least one photo of the damage. It ends the servisan as a cancel does and is then ready to
  collect. A customer who changes their mind is still a cancel, by an owner or Manajer only.
- **What it costs:** nothing, unless the store sets a fee (Biaya cek, Rp 0 at first), never above
  the agreed price, and nothing on a warranty claim. The DP goes back less that fee.
- **The owner sees every one** in Perlu dicek with its photo and how many phones that technician
  gave back unrepaired in 30 days. Only an owner opens it again, while the phone is in the store.
- The customer's message and status page say it could not be repaired, why, and what they pay.

## Bank fees that record themselves (2026-12-24)

Agreed with the owner, who should not have to type what a bank keeps.

- **Set once:** whoever records bank account money sets a QRIS or card machine's fee in Metode
  pembayaran: one of the official QRIS fees (usaha mikro 0,3% above Rp 500.000, any other 0,7%
  above Rp 100.000, since 1 October 2026) or a percentage of their own. It counts from a chosen day,
  up to 31 days back; the day is shown and can be corrected later. The percentage is taken of the
  whole payment. Transfers have no fee.
- **Every night after 01:00** the server records each method's fee of the day in the owners' book as
  "Biaya bank": out of that account, and a cost ("Biaya bank") in Laba rugi and Arus kas. Only the server may.
  Late payments, cancelled ones and a changed fee put the last 31 days right the next night.
- A card machine's real fee differs by card, so its percentage is an estimate.

## Moving money out of an account (2026-12-24)

Only owners record it (Joseph, 2026-12-24): whoever may record bank account money.
The owner's own money through a bank ("Modal dari pemilik", "Diambil pemilik") is kept in the owners' book too,
so no store device holds it (2026-12-26). Costs and other income through a bank stay in the store's
book, where repairs, returns and Biaya rutin look for them; only those who may record it are shown them.

- "Pindah dari rekening" in Uang keluar/masuk: from any of the store's bank accounts, or a QRIS or
  card machine whose bank account nobody has said, into a drawer of the store or another of its bank
  accounts. An amount, and what the bank
  took for it if anything. The note is optional.
- The move is neither income nor cost. The bank's charge is a cost ("Biaya bank") in Laba rugi and
  Arus kas, its own line in Riwayat kas, saved with the move or not at all.
- Cash into a drawer is in the store's book, so the drawer's next count expects it and the counter
  sees it come in. A move between accounts and the charge are only in the owners' book.
- Cancelling the move cancels its charge. The charge can also be cancelled on its own.
- Moving money between the accounts of two different stores is not covered.

## Matching a bank statement by itself (2026-12-24)

Joseph asked for both a downloaded file and a BCA connection; both feed the same matching. The file
came first. The connection needs KlikBCA Bisnis and BCA's approval.

- "Cocokkan dengan file" in Cocokkan mutasi, for whoever may tick payments and record bank account
  money, since a line may be money others are not shown: they download the statement (CSV or Excel)
  and pick it. It is read on the device and not sent or kept.
- Bolusi ticks only what the file proves, after one tap to agree: a transfer or "Setor ke bank" by a
  line of its exact amount from a day before to four days after; QRIS by batches that follow each
  other without a gap. Two payments and one line prove neither. The rest stays on the list, and
  Bolusi never flags a payment missing by itself.
  A line that names a QRIS or card payout never proves a transfer.
- A file whose balances do not fit its lines is refused, and so is one with a row whose date or
  amount cannot be read; the message names the row.
- A store with more than one device needs internet for this: the server says until when the others
  have reported, and what they recorded that this device has not received yet. While one is out of
  reach, the file is matched only up to two days before it was last heard.
- The file is held against the bank account and every QRIS and card machine paid into it.
- An account several stores share needs internet: the server says what each of those stores recorded
  into it (time and amount only), so another store's money is never lent to a payment here. Only
  someone who may see bank account money, tick payments and see Kas at every one of those stores can use it, and it ticks the open store's payments; for another, open that store and pick the same file. When a device of
  one of those stores is out of reach, the file is matched up to two days before, as above.
- Card settlements are still ticked by hand.

## Servis di luar: sending a phone out for repair (2026-12-24)

Joseph agreed to the feature, that its technician or the counter sends a phone out, that an outside
technician is paid right away or later, and that when another own store repairs it, the first store
earns and pays the other.

- "Servis di luar" on a servisan still being worked on: who has the phone (a technician or a
  shop, picked from names used before or typed), their number if known, a note, and a photo of the
  phone as it leaves. It works offline.
- The counter sends it, or the technician who holds the servisan (any technician when nobody does,
  who then takes it). Whoever is in the store takes it back with "HP sudah kembali".
- While it is out the servisan stays this store's and stays open, but nobody can work on it, finish,
  cancel or hand it over. Its price, DP and technician can still change, and an owner can still
  close it as HP hilang.
- "Servis di luar" on the board lists these phones, the longest out first, with who has each and
  for how many days. Perlu dicek counts those out longer than the store's late days (3 at first). Cek HP does not ask for them, and they are not in a
  technician's number of phones being worked on.
- Sending it out counts as work started, for the cancel fee.
- The customer only sees that it is being repaired, not where.
- While it is out, "Cetak nota" also prints a "Surat jalan" to go along with it (2026-12-27): which
  phone, its complaint, condition and repairs, who sent it and who gets it, and lines to sign. It
  leaves out the customer, the unlock code, every price and the staff's note.
- Taking it back asks what they charge: an amount, free, or not known yet. The counter or its
  technician fills it in or corrects it later.
- Paying them is a store cost in Kas that names the repair ("Bayar servis"), so the drawer, its
  limit, the owner's approval, the receipt photo and an owner's bank account work as for any cost. It
  can be paid the same day, later, or in parts. Cancelling
  the cost in Kas makes it owed again.
- Two devices recording the same return while offline make one repair (2026-12-25): the later price
  counts, and what was paid on either stands.
- One device records the phone lost while another, offline, takes it back and pays (2026-12-25): the
  return and the payment stand, the servisan stays closed as lost, and an owner sees both changes in
  Perlu dicek. A device that had heard of the loss cannot take it back.
- Cash paid for a repair whose return the server refused still counts in Kas (2026-12-25), because it
  left the drawer. Perlu dicek asks an owner to check it.
- Perlu dicek lists repairs not priced, not paid in full or paid too much, for whoever records store
  costs. Perkiraan uang counts what is owed as due today.
- The price comes off the technician's commission, which waits until it is known. Laporan Servisan
  shows it as "Servis di luar" from the day the phone came back; Laba rugi counts it when it is paid.
  A total left open because a price is missing says how many are.

**Repaired by another store of the business** (2026-12-24)

- "Toko lain" beside "Teknisi luar" picks one of the business's shops; a Gudang takes none.
  The first store keeps the customer, the price and its technician's commission.
- The other store sees "HP dari {toko}" over its board and takes it in with "Terima HP": an ordinary
  intake with the store as the customer and the phone, its lock and its problem filled in. It repairs
  it as a servisan of its own, with its own queue, parts, technician's commission and price. The
  owner of the phone is not told to it.
- Handing it back, it may leave unpaid without an owner's approval ("Dibayar {toko} nanti"). What that
  servisan came to is what the first store owes: nobody types or changes it there. If the other store
  has not synced yet, the first store may fill in a price, which the bill later replaces.
- The first store pays as for any outside repair, and the other records the money it gets as a payment
  on its servisan. Neither store records for the other.
- A phone taken back before it was taken in leaves the other store's list and costs nothing. It works
  offline at both: work the other store did before the phone was recorded back, or before it was
  recorded lost, stands when it syncs, flagged for an owner, and its bill replaces what the first
  store put down (2026-12-25). A device that had already heard the phone was back or lost cannot
  take it in, whatever time it says.
- Recorded as HP hilang while another store holds it, the first store is told which store has it and
  how far it got. A phone still in that store says the first store recorded it back or lost.
- The other store finds these phones by the first store's servisan number too.
- What the other store changes after handing it back reaches the first store by itself: a reduced
  bill, a handover taken back (nothing is owed until it is handed back again) and a lost phone
  (2026-12-25). The other store is told when the first one says it already has the phone.
- The work on a phone the first store recorded as HP hilang is still owed: the other store's bill is
  what it costs, though the phone never comes back. Lepas HP is for a customer's phone: another
  store's goes back to it, or is recorded lost.
- A phone the customer brings back under warranty, sent to the same store again, is offered there as
  a warranty claim on its own earlier servisan while that warranty runs: free.
- Only the servisan opened when that phone is taken in goes on the first store's bill; one the store
  already had for a customer of its own cannot be put there.
- Both stores count the repair as revenue, so adding stores together counts it twice; profit does not,
  once it is paid.

## Staff, their requests and their work (2026-12-25)

Agreed with the owner on 2026-12-25 ("Yes, all three").

- **Someone who leaves:** the servisan they hold count as nobody's, in "Belum ada teknisi", with
  "Sebelumnya {name}". Deactivating them first says how many, any kasbon they still owe,
  and cash they handed to the owner that is not confirmed yet.
- **An answered request:** whoever asked is told on any page who answered, what for and why, with
  "Lihat" to its servisan or sale. The phone notification (and Windows, when Bolusi is behind another
  program) says only that there is an answer. On a shared device it waits until they sign in again.
- **Staff between stores:** an owner moves someone to another store, or lets them work at two, under
  "Tempat kerja" on their page in Karyawan; "Sudah bekerja di toko lain?" on Tambah karyawan brings
  someone here instead of adding them twice. Only among stores the owner runs. Their jabatan, PIN and
  history go with them; gaji is set in each store. Leaving a store asks first and says what they
  still hold, at their other stores too. The old store keeps their name on its records and settles
  their last pay as it does for someone deactivated, but expects neither attendance nor a month's pay
  for the time they work elsewhere. Their own phone gets nothing new from it. What they made there
  before leaving and synced later waits in Perlu dicek.
- **Someone who works at several stores** is changed, and gets a PIN or an unlock, only from the main
  owner or an owner of all those stores. Another owner sees their page with who can (audit fix,
  2026-12-26).
- **A discount made offline before a role change** waits for the owner like a sale does, whether the
  right removed meanwhile was for the sale or only for the discount (audit fix, 2026-12-26).
- **A colleague's refused work** shows on Status data to anyone signed in on that device as one line,
  "Rina: 4 catatan ditolak", until its maker marks it checked.
  Once the maker has left, an owner of the store opens the line, reads it and marks it checked. What was refused stays with its maker
  (owner, 2026-12-26).
- **"Isi lagi"** beside a refused intake or sale opens its form filled in, so nobody types it again
  (owner, 2026-12-27). It gets a new number (a QR sale keeps its own), and saving it clears the refusal; a
  refused payment stays listed if none is entered. How a sale was paid and the customer's yes to
  messages are asked again. Tukar barang is redone from its sale.

## Goods a supplier sent that were never ordered (2026-12-26)

Agreed with the owner on 2026-12-26: staff add them in Terima barang with one tap, so their stock
and cost are not left out.

- A nota line on no ordered part offers "Tambah" with the one Barang item it plainly is, or opens
  the item picker (a new item too, for whoever may add items). "Tambah barang lain" does it by hand.
- They are saved in the same delivery, by whoever may receive goods, as stock with its cost. Who may
  not see prices leaves the price missing, as for any line. Titip jual is refused: it is not bought.
- The order lists them as "Tidak dipesan". They never complete it or hide a part still to come, and
  they are on the bill made from it, marked "Tidak dipesan". They can go back to the supplier
  ("Retur barang"), and a new bill leaves out what went back.
- Every such delivery is flagged in Perlu dicek with who received it, until it is marked checked,
  also when the goods went back since. A voided delivery keeps its place in the order's history.
- Sent back before any bill counts them, their return is closed as "Tidak ditagih": no credit and no
  stock, and the store no longer owes for them in Neraca. Whoever may give credit chooses it.
- An item made Titip jual while the receiving phone was offline comes in all the same, flagged like
  the rest, so the ordered goods of that delivery are not refused with it.
- Devices need the update to add them; deliveries already saved are read the same way.

## Barang, Belanja and Gudang: prices and losses (2026-12-25)

The owner chose these six from the audit's list of what was missing.

- **Many prices at once.** "Tambah banyak" also takes the buy price of the counted stock and a sell
  price per price category. "Ubah harga" puts ticked items on one sheet (PC) or one step (phone);
  a list pasted from Excel lands on the items it names. "Belum ada harga" lists items Umum cannot
  buy, and "Isi harga" fills them in. The business's list is the main owner's; a store owner sets
  the store's own, also for one option alone. Options of one product share a row, except one priced
  apart, on the list or in the store: a store price saved on the sheet for the product keeps that
  option at what it paid. An option added to a product never changes the price of those it has. A price under cost, or
  far from the one it replaces, is warned about, never refused. A name pasted more than once with
  different prices is left out and said.
- **A mistyped Modal awal can be corrected** by whoever reads costs, also after later deliveries:
  the average is worked out again from that count on, as when a delivery's price is fixed. Once
  pieces went to another store or back to a supplier it stays, since those left at a cost taken from
  it. A correction far from the old price is flagged for the owner.
- **"Diganti" or "Ditolak" recorded by mistake can be undone** by an owner, with a reason, while
  the pieces it brought in are still in the store: they leave again, the return waits for the
  supplier once more, and the undone answer stays in its history. A credit is still undone with
  "Batalkan kredit".
- **Dead pieces count in "Sering rusak".** Besides failed warranty repairs, pieces put into Rusak
  as the supplier's fault count too: found dead on the shelf, tried on a servisan, or brought back
  by a buyer. They are measured against everything fitted, sold or dead in 90 days. "Kembali
  garansi" shows them as "Cacat dari supplier". When another own store did the repair, a claim's
  failed part is the one that store fitted, if it fitted only one.
- **A typed buy price far from the last one is asked about once.** At least twice, or at most half,
  the item's last price in the store: receiving, pricing a delivery and a supplier bill say the last
  price and save on a second press. The server flags it for the owner in Perlu dicek until it is
  checked or put right, again when a checked price is changed, and flags a single count of 100 or more that is ten times what the store
  held. Nothing is refused, and the first price or first count of an item is never asked about.
- **Pieces that arrive broken in a Kiriman are reported, with a photo,** while receiving. They enter
  nobody's stock until the sending store's owner decides, each time and per item, who pays (owner's
  choice, 2026-12-25). The sending store: they come back into its Rusak and the receiving store
  owes nothing for them. The receiving store: they come into its Rusak at harga kirim, and that
  arrival cannot be voided there; its owner sees each one in Perlu dicek ("Rusak dari toko lain").
  The report can be taken back until then, and one made on a phone that had not heard of a cancel
  stands, as an arrival does. "Kiriman dengan barang rusak" in Perlu dicek lists what
  waits.
- **Broken parts go back to a Gudang as Rusak.** "Kirim yang rusak ke Gudang" on an item with Rusak sends them
  by Kiriman, never more than Rusak holds and never to a shop. They come into the Gudang's Rusak,
  what the store owes falls by what they cost the store, and the Gudang's owner sees each arrival in
  Perlu dicek.

## Kas, bank and reports: what was missing (2026-12-26)

Joseph chose all eleven missing features of the Kas audit.

- **A second refund made offline stands and is flagged.** Two phones that each gave the same money
  back both keep their refund, since the cash is gone. The second shows in Perlu dicek as "Uang
  dikembalikan dua kali", with whose the other is. Online, a refund above what came in is still
  refused.
- **The owner's money goes in and out of a bank account.** "Diambil pemilik" and "Modal dari
  pemilik" may name a bank account as well as a drawer. Owners only; the record is in the owners'
  Kas history, moves no drawer, counts in no drawer count and is neither cost nor income.
- **"Biaya toko per kategori" stands under Untung rugi**, on screen and in Excel: each category
  beside the period before, the largest first, those without a category last. It adds up to the
  "Biaya toko" line. Whoever may not read pay sees pay folded into the last row, as everywhere.
- **"Untung per bulan"** shows the year's profit lines with a column per month and a total. A closed
  month reads as it was closed, and what came in late for it is in "Koreksi bulan lalu" of the first
  open month. It needs the right to see buying prices.
- **A loan may have a monthly instalment and a due day** (1 to 28), set with the loan or later. A
  payment answers the due date nearest to it. Unpaid instalments count in Perkiraan uang on their
  day, late ones today, at most two months back; payments on such a loan are then no usual cost.
- **A record may be entered late, on the day the money moved**, up to 92 days back: money through a
  bank account, and equipment, loans and loan payments. It counts on that day everywhere and shows
  "Dicatat {tanggal}" beside it. Never cash from a drawer, whose counts would no longer add up,
  never a day in a month the owner closed, and never a loan payment before its loan.
- **A bank file also checks the balance.** "Cocokkan mutasi" shows the bank's balance, Bolusi's, the
  QRIS and card money the bank still has to pay out, and how far apart they are. Bank lines Bolusi does not know are
  listed with "Catat", which records one as a store cost, other income or the owner's money on the
  bank's day, with the bank's words instead of a receipt. A file from before the store used Bolusi
  asks for nothing: that money is in the starting balance, which the file can fill in. Only for those
  who keep the owners' book, and only when the server can be asked.
- **Posisi kas shows owners what each bank account should hold**, with the QRIS and card
  machines paid into it. An account other stores use too is left out; one without a starting
  balance says so instead of a figure.
- **"Jurnal dan buku besar" is one Excel file under Untuk akuntan**, for the month or year on show:
  every account with its opening, moves and closing, every entry with its two sides, and each
  account's entries with its balance. It comes to the Neraca saldo above it. Stock is added up by
  day, and over more than a month so are charges and payments. Records that reached a closed month
  late are on their own day, not in "Koreksi bulan lalu". It shows each payment of pay, so it needs
  the right to see pay and buying prices in every store it covers.

## Counting a drawer while devices are offline (2026-12-26)

Settled while rechecking Kas; these keep the count rules above honest when devices sync late.

- A count is judged by what its own device had heard of. Cash or a count another device recorded
  meanwhile refuses none.
- A settled difference that a late record moves again shows what is left, and an owner settles that
  too. Before, the rest stayed in the book for good.
- Opening money ("Uang awal laci") never changes by itself. Cash dated before the first count that
  comes in after it shows as a shortage for an owner: a set-back clock would look the same.
- A count dated before cash its device already knew of goes to Perlu dicek.

## The web app on a phone (2026-12-27)

Agreed with the owner: the web app gets a layout for phones, complete, not only its busiest pages.

- On a phone the web app is the phone app: the same screens, words and steps, so nobody learns two.
  Tablets and computers keep the PC's pages, and the browser's "Situs desktop" opens those on a phone.
- It stays one person's browser: password, then PIN, the 15-minute lock, an owner's approval for a
  Manajer's or bookkeeper's browser, and "Keluar" that erases it.
- It uses the phone's camera, gallery, microphone, files and place. "Absen" records where the phone
  is, as the phone app does; a computer still has no place to record.
- The phone's Back closes what is open, then goes up a page, and leaves the site from the top.
- Nota, struk and labels go through the browser's print window, which also saves a PDF. A Bluetooth
  receipt printer needs the phone app. Barcodes are scanned where the browser can (Chrome on
  Android); elsewhere the code is typed.
- Loaded again, the page opens where the same person was, in this tab only. Bolusi installs from
  Pengaturan ("Pasang Bolusi"); it is never offered over someone's work (owner, 2026-12-27).

## Correcting a mistyped servisan price (2026-12-27)

Joseph chose this on a card. Before, a price could only be added to or discounted, so "350.000"
typed as "3.500.000" showed a discount nobody gave.

- **"Ubah harga" opens with "Harga salah ketik?"**, which puts one price right. The total, the bill
  and the reports follow the right price. The servisan's history keeps the old one, who changed it
  and why, and the line says "Sebelumnya Rp 3.500.000".
- **A lower price follows the discount rule**: the owner, or a Manajer within their limit; the
  counter asks. All that corrections took off a servisan counts with its discounts, and raising a
  price again gives none of the limit back.
- **A higher price needs the customer's yes.** On a warranty claim only an owner may charge more.
- Only an agreed price of an open servisan can be corrected: not a discount, not one still waiting
  for the customer, and never to below a bill already made ("Kurangi tagihan" lowers that).
  Technicians still only propose.
- The server is released before the apps: `repair.quote_corrected` is new.

## Correcting a mistyped servisan price (2026-12-27)

Joseph chose this on a card. Before, a price could only be added to or discounted, so "350.000"
typed as "3.500.000" showed a discount nobody gave.

- **"Ubah harga" opens with "Harga salah ketik?"**, which puts one price right. The total, the bill
  and the reports follow the right price. The servisan's history keeps the old one, who changed it
  and why, and the line says "Sebelumnya Rp 3.500.000".
- **A lower price follows the discount rule**: the owner, or a Manajer within their limit; the
  counter asks. All that corrections took off a servisan counts with its discounts, and raising a
  price again gives none of the limit back.
- **A higher price needs the customer's yes.** On a warranty claim only an owner may charge more.
- Only an agreed price of an open servisan can be corrected: not a discount, not one still waiting
  for the customer, and never to below a bill already made ("Kurangi tagihan" lowers that).
  Technicians still only propose.
- The server is released before the apps: `repair.quote_corrected` is new.

## Work that reaches someone (2026-12-27)

Joseph chose all the missing device and printing features of the audit; this is the first.

- **A phone or browser is notified, and Windows says so on the counter PC, when someone has
  something to do.** Each kind tells only the one it is for:
  - a servisan given by a colleague: its technician;
  - a servisan repaired, or one that cannot be: whoever took the phone in, to call the customer;
  - a phone another store sent for repair: whoever takes phones in there;
  - a Kiriman: whoever counts goods in at that store;
  - a Permintaan barang: whoever sends goods at the store asked; declined: whoever asked.
- **Nothing is sent that asks nothing of the reader** (owner, 2026-12-27, on clutter): no
  notification for goods another store counted in, a supplier order received or a phone on its way
  back. Those stay in their lists.
- Nobody is told of their own work, of what they may not do in that store, or of what no longer
  holds by the time the change syncs. A shared device tells only whoever is signed in on it.
- The words name no customer, amount or number. A tap opens the record, at its store.
- One line in Pengaturan, "Pekerjaan untuk Anda", turns them all off.

## More to write down on a servisan (2026-12-27)

The owner chose these from a list of missing features ("All 13") and asked that rarely used things
stay out of the everyday screens and read simply. Intake is no longer than before.

- **A new promised date.** Counter staff move "Estimasi selesai" with "Ubah" beside it, while the phone is
  being worked on, to one of the store's own choices, 7 or 14 days, or "Belum pasti". "Simpan dan kabari"
  also opens WhatsApp with the new date; "Simpan saja" does not. The history keeps every move.
- **The unlock code** shows only while the phone is in the store. A warranty claim asks for it again,
  since the customer may have changed it.
- **Notes.** Anyone who does intake or repair work in the store writes one under "Lainnya". Only staff
  read them, and none can be changed or removed. The section shows only once there is a note.
- **Who collected the phone.** "Diambil orang lain?" in the handover asks the name of whoever takes it
  and signs. It shows on the servisan and on the pickup slip.
- **A second number.** "Tambah nomor lain" under the customer's number, at the intake and in "Ubah data",
  since their own phone stays in the store. It belongs to that servisan, and
  their next phone and a claim start with it. WhatsApp still goes to the first number.
- **Calls.** Tapping a number on the servisan rings it, and then asks "Telepon diangkat?" with room for
  a note; leaving it records nothing. On the PC it is "Catat telepon" under "Lainnya".
  The last call shows under the numbers, so nobody rings twice.
- **The same phone before.** An IMEI that was here before says when, at the intake, with the servisan a
  tap away. On the servisan, earlier ones of that phone are marked "HP yang sama" among the customer's
  own, and listed apart when it came in under another name. Nothing shows for a phone without an IMEI.
- **A note on a customer.** One text on their page in Pelanggan, written by whoever takes phones in and
  read by everyone who reads the customer. It shows when they are picked at an intake and on their
  servisan. Nothing shows until there is one, and it never reaches the customer.
- **Two or three prices to choose from.** For a servisan that charges nothing yet, "Tawarkan 2 atau 3
  pilihan harga" sits in "Ubah harga" (and in a technician's "Ajukan tambahan biaya"). A repair done in part grades
  shows a row for each grade, filled from Daftar harga where the store has a price; any other is typed
  by name. Each price is for the whole servisan. The customer picks one at the counter, by WhatsApp or
  on their status page. The pick becomes the price and sets the part grade, so the warranty and the
  slip follow it; the others are off, and "Tolak semua" turns them all down.
  Nothing counts, no other price is added and the repairs stay the same until the pick, which is at
  the price offered. A warranty claim and a servisan with a price have no choices.
- **Risks the customer agrees to.** "Catat risiko dan izin data" is one line at the intake, and sits
  under "Lainnya" until the work is done, since a risk is often found on looking. Staff explain, then
  tick: the phone may die, the screen may crack, no longer water resistant, fingerprint or Face ID may
  stop, or one they type, and "Data di HP boleh dihapus?" Boleh or Jangan. The servisan shows it with
  who wrote it and when, the intake slip prints it above the signature, and the history keeps every
  change. After the work is done nothing can be added, so breakage is not explained away. A warranty
  claim asks anew.
- **Something the shop broke.** "Catat kerusakan oleh toko" under "Lainnya", while the phone is in the store:
  what broke, and what it costs the shop if known. Counter staff or a technician write it. The owner
  sees it in Perlu dicek, once a servisan; the customer never does. The cost is a note: only the part
  taken from stock or the money paid out in Kas counts in the books. It can be changed or removed; the
  history keeps every change, and a note made smaller before the owner looked shows what it said.
- **Parts from a dead phone.** Only from a phone the shop may keep. An owner lets go of one left past the
  store's days as before, or sooner when the customer gives it to the shop and signs ("HP diberikan ke
  toko", with a photo). Its servisan then has "Sparepart dari HP ini", where whoever may receive goods
  takes working parts into stock one at a time, at a cost of Rp 0. Only a sparepart that Barang lists for
  that phone, one of each. Barang shows which phone each came from. It never sets what bought pieces cost.
- The server is released before the apps: `repair.shop_damage_set`, the stock source `donor_phone`, `repair.ready_by_changed`, `repair.note_added`,
  `repair.customer_called`, `repair.other_phone_set`, `repair.customer_noted`,
  `repair.risks_agreed` and
  `repair.price_choices_offered` are new, `repair.device_returned` is v4 and `repair.device_released` is v2.

## Closing a store (2026-12-27)

Joseph chose "phones, stock and cash first" on a card. In Pengaturan, "Toko & Gudang", the main
owner opens a store and presses "Tutup toko".

- **A store closes only when nothing is left there**: customers' phones (one sent there by another
  store counts), bookings, stock, unfinished Kiriman, supplier orders, returns and opname, cash,
  customers' Titipan and money owed back to them, and requests or records that wait for an owner.
  Until then the page lists only what is left, in order, with what to do. The store's devices come
  last (move or block them). The last open store never closes.
- **Unpaid bon and bills stay.** An owner opens the closed store from "Ganti toko" and settles them
  into or from a bank account. No drawer there takes cash, and nothing else is recorded.
- A closed store stays in reports and history, and reads "Ditutup" where stores are
  picked. No Kiriman, servisan, booking,
  device or new staff member goes there. Its people stay members; the owner moves them in Tim.
- Work recorded before it closed and synced later is judged as ever, except a Kiriman or a phone
  another store sent it: that is refused, as nobody is there to take it in.
- "Buka lagi" opens it again. **A store never used is removed** instead.
- It needs internet, and is recorded in Riwayat perubahan.

## How long before the screen locks (2026-12-27)

The main owner picks 1 to 30 minutes in Pengaturan, "Kunci layar otomatis", for the phones and PCs
of every store. A browser keeps its own 15 minutes.

## Two printed pages (2026-12-27)

Chosen by the owner; the placement is ours, kept off the everyday screens.

- **"Cetak ringkasan"** in Riwayat kas, on a day its drawer was closed or handed over: what came in by
  method, payments cancelled since, cash put in and taken out, and each count with what should have been
  there and why. Whoever prints it signs. Someone who counts blind gets the counts alone, and signs
  only that page.
- **"Cetak tagihan"** on a customer's page once they owe for more than one thing: each with its date,
  due date and what is left, the total and the store's accounts.

## Quicker work on the PC (2026-12-27)

Chosen by the owner. Nothing is added to the everyday screens but the key's name on a button.

- **"Tombol pintas"** in Pengaturan > Komputer ini lists every key.
- **Ctrl+L** locks at once in the installed app, asking first about unsaved changes, as "Kunci
  layar" does; an open window is closed first. A browser keeps the key for its address bar.
- **A scan on any page** opens the one item, servisan (its slip's QR code) or sale (its struk) the
  code names; anything else is searched in "Cari". Pages that take scans themselves keep them, and a
  field being typed in keeps its keys.
- **Right click** offers Potong, Salin and Tempel in the installed app.
- **Kas**: F2 for "Uang keluar/masuk", F3 for "Tutup kas".

## Servisan staff did not record (2026-12-31)

In some small stores staff take cash for a repair and never record the servisan. Joseph chose
everything proposed but the gift for a customer who reports: no gift code, price or wording for it.

- **The counter sign.** The main owner prints one per store ("Cetak tanda"): always ask for the slip,
  no slip means no warranty, no slip given means scan this and tell the owner. The slip already says
  the warranty needs it.
- **The report page** (`/lapor/<code>`) needs no sign-in. A customer says what was repaired and when, how
  much they paid if they remember, their WhatsApp number, and may add a photo. It shows the store's
  name and address and nothing recorded. It is limited per address, per store and per number, and the
  sign's code can be replaced, which turns the old one off.
- **Only the main owner sees reports**, read from the server and never synced to a device: a report may
  be about a store owner or a Manajer. Nothing is sent as a notification, since a shop device may show it.
- **"Servisan tanpa nota"** (Pengaturan) lists each report beside the servisan with the same number and
  the store's servisan of about that time. The main owner answers **Benar** or **Tidak terbukti**, and
  can take the answer back. A card on Beranda appears only while something waits.
- **"HP tanpa nota" in Cek HP.** Whoever checks the phones adds each one that has no slip, with a photo or
  a short description. It goes to the same page and never blocks the check. It works offline.
- **Fewer servisan than usual.** The last 7 full days are compared with the average week of the 8 before.
  Under 70% shows on the page for a store with about 7 servisan a day or more, under 60% for a smaller one,
  where weeks vary more. A store needs those 8 weeks first, and one with a planned closure in the week is
  not compared. It says only that there are fewer, never why. One quiet day never shows.
- Left out: the gift, a warning for parts going missing, and a checklist for store visits.

## The weekly check (2026-12-31)

Joseph asked for Tanya AI to find by itself what reading old records by hand had shown (servisan entered twice, days with
nothing recorded, a slow decline), and said not to "special case everything, so it actually detects outliers".

- Every Monday morning the main owner gets the things to check, in the evening summary they already have: the five
  most important, and any others behind "Lihat 3 lainnya" so none is lost (Joseph, 2026-12-31). Each opens the records
  behind it. If nothing stands out, it says so. Staff get no new screen.
- What is usual is learned from the business's own records. The cases Joseph named are tests, never rules.
- AI reads the notes on just the unusual cases and drops those with a good explanation. It says what to check and never
  that somebody cheated.
- Only the main owner sees it, because it may be about a store owner or a Manajer (our choice, easy to change).
- "Berguna" and "Bukan masalah" teach it what to bring up again.

## Old servisan from before Bolusi (2026-12-31)

Joseph asked for the old servisan of PSC and Otto to be imported, so the weekly check need not wait eight weeks:
"it'll prob only be done once, so just setup the infra for that". It is a command run on the server
for each store ([production](production.md)), with no screen.

- They are read-only history, kept apart from Bolusi's own servisan. No balance, stock, report, commission,
  debt or customer message counts them, and no device receives them.
- The weekly check and "Fewer servisan than usual" learn from how many a store took in; the weekly check also
  from its prices, where the phone and the repair are certain. Entries made twice are not counted.
- Tanya AI finds an old nota for whoever may read that store's servisan. Prices need the right to read money.
- A warranty claim on an old nota is not linked to it, so an owner decides it, as before.
- Customers' phone passcodes and IMEIs are not taken over.

## Every method belongs to a bank account (2026-12-31)

A store may have a QRIS code from each bank and one card machine, or just one code. Joseph asked for all
combinations to work, simpler and easier to reason about.

- **Setup goes by bank account.** Metode pembayaran lists each bank account with its QRIS codes and card
  machines under it. One nobody knows the account of may stay blank; Bolusi lists it first and reminds in
  Cek catatan bank. With a single bank account, never another
  beside it, everything is paid into that one. A bank account still paid into cannot be switched off.
- **The counter picks Tunai, QRIS, Kartu or Transfer**, then which code, machine or account only where the
  store has several. One bill may still be split. QRIS shown by the card machine is recorded as that bank's
  QRIS, the same as its printed code. Transfer offers only accounts the owner lets customers transfer to.
- **One balance for each bank account**, with its QRIS and card money in it. Card money is no longer moved
  by hand. The list to check and the bank's file go by bank account too.
- **Xendit is removed.** Payments it confirmed stay as they were recorded.
- Who may change or see any of this is unchanged. It works offline. A direct connection to BNI's machine
  waits for BNI; it would belong to that machine.

## Fewer approvals and limits (2026-12-31)

Joseph asked whether approvals and money limits were "scattered everywhere". They were: five amounts per
role, one per drawer, four kinds for AI. He agreed to:

- **One amount per role** for discounts, refunds and Bayar nanti on one servisan or sale. Stock count
  differences and a Manajer's kasbon always need an owner. The role's switches still say who may do what. (Built.)
- **A total per person and day** beside that amount, over the three together, so many small ones cannot add
  up unseen. Past either, staff ask. (Built.)
  - A day is the store's, and adds up every servisan and sale at the store, on all its devices; a decision a
    Manajer approves counts in their own day. A sale or servisan counts once per kind, by the most it came to,
    with what an owner or an earlier day took off it. Undoing one gives nothing back, and taking a handover back
    counts in no day.
  - The day is known offline as far as the device has heard. Two devices that each stayed within it, but not
    together, both stand, and an owner sees "Melebihi batas sehari" in Perlu dicek.
    So does work stamped on days before the device last synced, once together it passes one day's amount.
  - A store starts with the lowest amount it had set, for the servisan and the day alike.
- **"Setor ke pemilik" is never asked first.** It waits in Perlu dicek under the person's name until an owner
  says "Sudah terima". (Built.)
- **One Biaya toko limit per store**, over all its drawers and bank accounts, set in Batas wewenang. Amounts set on
  drawers before are not taken over: each store starts at Rp 500.000. (Built.)
- **One AI limit**, for the whole business, set by the main owner, who also sees which store, feature and
  person it went to. (Built.)

Bon limits of customers, the lowest profit, the safe cash and the WhatsApp limit stay where they are.

Who records Uang keluar and Uang masuk (Joseph, 2027-01-01): a Manajer in the cash drawer only. Costs count
toward the Biaya toko limit, and Uang masuk lain has none. Money through a bank account stays with owners.
On the phone the two are buttons of their own at the top of Kas.

## Buying a sparepart and having it fitted (2027-01-01)

Otto's customers choose between an ordinary repair with a warranty, and buying the sparepart from the store
plus a fee for fitting it (usually Rp 50.000) with no warranty. Joseph agreed, and the owner still gives the
percentage:

- **A jenis servisan of its own, "Beli + pasang sparepart"**, with no warranty. It is not on the list from
  the start: the main owner adds it in Pilihan servisan with one tap, and a store that does not offer it hides
  it. It stands alone on a servisan, as its warranty, price and commission differ from a repair's.
  Once priced, a servisan becomes one or stops being one only by the counter or an owner, never by its own
  technician, whose share would change with it.
- **The sparepart is picked from Barang** and comes in at its Jual price for that customer. A lower price is a
  discount, with the usual limits and approval; one without a Jual price is priced by hand. The fee is a line
  of its own. Parts are still taken from stock by the technician as on any servisan. Finished with parts worth
  more than was charged for them, it waits in Perlu dicek.
- **The technician earns a percentage of the fee**, not of the profit. The store may set one for this work in
  Atur komisi toko; without it the ordinary percentage counts, still on the fee. It is never counted on more
  than the job's profit, so a part written down as labour earns nothing extra.

## Customers to bill (2027-01-01)

Comparing with Omega POS showed that Bolusi knew who owed money but not whom to bill today. Joseph agreed:

- **Pelanggan gets "Perlu ditagih"**, beside "Belum lunas", on phone and PC. It covers everything a customer
  still owes the store: bon and the unpaid part of a servisan handed over. A customer joins when a debt is
  past due or due within 3 days. A debt with no due date joins 7 days after it was made.
- **Only owners and a Manajer see it, send bills and note promises.** The counter still prints a bill and
  takes payments. It is a switch of its own for other roles ("Tagih pelanggan"), and needs no approval PIN.
- **A person always presses "Kirim tagihan"**, which opens WhatsApp with the bill. The customer then leaves
  the list for 7 days. Who sent the last bill, and when, stays on the customer's page.
- **A promise to pay** is a day within 60 days, noted on the customer's page. The customer stays off the list
  until the promised day. Whoever passed it still owing something to bill goes to the top. A promise covers
  what was owed when it was made, not later debts, and changes neither the due date nor the bon limit.
- It works offline, apart from WhatsApp itself. An owner also bills for their other stores, closed ones included.

## Reports by payment method (2027-01-01)

Joseph: reports must be separated by payment method, "because the cash isn't immediately transferred to
the owner". QRIS, card and transfer money reaches the bank by itself; cash waits at the store.

- **Laporan › Cara bayar** shows, besides all stores together, each store's payments by Tunai, QRIS,
  Transfer and EDC, beside the period before.
- **"Uang tunai di toko"** follows each store's cash over the days: still in the drawers, and what it adds
  up from (at the start, from customers, to the bank, to the owner, everything else). Cash handed to the
  owner that no owner has marked "Sudah terima" has its own figure. What never arrived and became a kasbon
  or a loss counts under everything else, not as money the owner got.
- Each figure opens its records, except the start, the rest and what is left. Only whoever may see what a drawer should hold reads
  the cash table, and a drawer kept to other roles is left out of theirs, as on Beranda.
- **"Bayar nanti per toko"** (Joseph: "a lot of customers pay by hutang"): each store's unpaid sales and
  servisan, goods on bon included: owed as the days began, newly taken, paid back, and still owed. Taken unpaid
  means still owed when the store day it left ended, so what is paid off the same day is a plain payment.
  Bills lowered, cancelled or paid out of a Titipan are "Lainnya". Payments less what paid back older
  debts, plus what was newly taken unpaid, is near what was sold, not equal: a DP is paid before its
  servisan is handed over.
- Laba rugi is not split: it counts what was earned, paid or not, and costs have no payment method.

## Supplies for repair work (2027-01-01)

Technicians take glue and tools for their work, from the store's stock or by buying them with the drawer's
cash. The repair side and the sales side count their costs apart. Joseph agreed:

- **Anything in stock may be taken, without asking**: whoever may use parts presses "Ambil untuk kerja" on the
  item. It leaves stock under their name, with no servisan. A tool is the same as glue: used up, a cost the
  day it is taken, with nothing to return. What was not used goes back into stock, put back by whoever took it
  or someone who may correct parts used.
- **Cash stays with whoever runs the drawer.** They record it in Uang keluar as "Lem & alat servis" with the
  technician's name and a photo of the receipt, inside the day's usual amount. Technicians get no right to the
  drawer.
- **The owner looks afterwards**: Laporan › Servisan lists what each technician took and bought, and every
  figure opens its records. It is a line of its own in Laba rugi, "Lem dan alat servis", not Biaya toko and
  not the sparepart of a servisan. Stock counts at its buy price.
- It is a cost of the store, never taken from a technician's pay or commission.

## Orders sent to the cashier (2027-01-02)

Joseph: several people serve customers, one cashier takes the money; staff "pre-enter" the sale so the
cashier checks a list instead of typing. It is "a separate role of sorts", not for technicians, and the
list is live.

- **Role "Penjual"** (Sales staff), a preset every business gets: looks up goods and prices, fills a cart
  at Jual and taps "Kirim ke kasir". No payments, discounts, drawer or servisan, and no customer list:
  the cashier picks the customer. The right is `sales.prepare`; whoever may sell has it too.
- **The cashier** sees orders arrive at Jual ("2 belum dibayar"), opens one, checks the goods, may change it
  and takes the payment. They can still sell directly. An order moves no stock and no money: the sale made
  from it does, with its prices checked then.
- **Credit** goes to whoever sent the order, in reports and commission; the cashier is kept as who took the
  money. For a sale the cashier types in, "Dilayani oleh" can name the salesperson (the cashier unless
  changed). It shows only where the store has sales staff.
- **One order, one cashier:** once opened, other devices show who has it. Paid twice offline, both sales
  stand and the owner sees it in Perlu dicek.
- **No internet:** the sender's phone says the order has not arrived and shows the list, and the cashier
  types it in. No QR code.
- **End of the store day:** unpaid orders leave the list and stay on record.
- **The owner** sees in Laporan > Cek karyawan the orders nobody paid and those the cashier took something
  off, each with both names.

## Open product choices

- **Going live:** server hosting, Windows installer signing, phone release accounts
  (Play, Apple) and a pilot store on real phones.
- Later ideas, undecided areas and exclusions are in
  [product direction](product-direction.md).
