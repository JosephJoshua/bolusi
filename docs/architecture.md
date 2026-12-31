# Architecture and current limits

This is a map to the implementation, not a second schema/API registry. Versions
live in manifests and the workspace catalog; tables live in migrations and types.

## Data flow

Mobile persists work in SQLite. Commands check local permissions and produce
append-only operations, canonicalized, hashed, chained per device, and signed.
Projections derive queryable state. Sync pushes pending operations and pulls
accepted ones. The server verifies device identity, scope, signatures and chain
continuity, and persists operations in PostgreSQL. Replay must not duplicate effects.

| Concern               | Implementation                                                                  |
| --------------------- | ------------------------------------------------------------------------------- |
| Registered modules    | `packages/modules/src/index.ts`                                                 |
| Commands/runtime      | `packages/core/src/runtime`, `packages/core/src/module`                         |
| Wire format/integrity | `packages/schemas/src`, `packages/core/src/crypto`, `packages/core/src/oplog`   |
| Sync/projections      | `packages/core/src/sync`, `packages/core/src/projection`                        |
| Server acceptance     | `apps/server/src/oplog`, `apps/server/src/sync`                                 |
| HTTP routes           | `apps/server/src/app.ts`, `apps/server/src/routes`                              |
| Device core           | `packages/device` (boot, runtime, PIN session, sync, media queue; phone + PC)   |
| Identity/permissions  | `packages/core/src/auth`, `packages/core/src/authz`, `apps/server/src/identity` |
| Media                 | `packages/device/src/media`, `apps/server/src/media`                            |
| Translations          | `packages/i18n/catalogs`, module screen catalogs                                |
| Search                | `packages/core/src/search`, each module's `search.ts`                           |
| Printing              | `packages/core/src/print` (HTML, ESC/P), each module's `print.ts` templates     |

Search is shared: modules declare a `SearchSource` (what to load, which entity
changes affect it) and query through `searchIndexFor`. Matching is fuzzy for
anything typed (edit distance over names, digits and codes, never exact). On a
device the index lives in memory per store, loads once, and reloads only the
entities the projection engine reports as changed.

Screens are live the same way: a module's screen reads through `useLiveQuery`
(`packages/modules/src/screen-kit/live.tsx`), which re-reads whenever the
projection engine's invalidation bus reports a write to the module's tables, or
a push changes op sync status (`OP_SYNC_STATUS_TABLE`). Local commands and
pulled operations take the same path, so another device's change shows on an
open screen with no extra wiring. A device pushes 1 s after a local change and
pulls on the server's realtime poke, so a colleague's change normally reaches
other screens in the store within a couple of seconds online. A step a user has
open re-checks its ticket against the same rule that offered it and says so when
a synced change has made it impossible to finish.

Unfinished work is kept per user. Each screen writes its draft (and where the user
was) through `SessionManager.saveWork`, which also stores it sealed in the device's
`user_work` table, so it survives a lock, Android recreating the activity, or the app
being killed. Only that user's next PIN unlock reads it back. Saved work of users who
leave the roster is deleted. Modules get this by publishing drafts into the workspace;
they need no storage of their own.

The phone catalog is global reference data, not ops: Postgres `phone_models`
(no RLS; the app role can only read it), crawled by `apps/server/src/catalog`.
Devices pull rows by `revision` from `GET /v1/catalog/phones` into SQLite
`phone_models` and fetch a photo from `/v1/catalog/phones/:id/photo` only when
shown, keeping it in the evictable cache after checking its sha256. Each row
carries the model's spec sheet (`PhoneSpecs`). Intake model search
(`repair/device-models.ts`) joins it with models this store took in before.

Every `AppShell` lifts its content and bottom action above the on-screen keyboard
and scrolls a focused `TextInput`/`SearchField` into sight (`ui/src/shell/keyboard.tsx`);
Android is edge to edge, so the window no longer resizes for the keyboard.

Shared core runs on Node and mobile Hermes. Native storage, crypto and UI belong
behind adapters. Node tests do not establish native performance or correctness.

## Invariants worth protecting

- Signed history is immutable; corrections are new operations. Sync bookkeeping
  can change without rewriting signed facts.
- Apply operations transactionally and make replay idempotent. Interrupted rebuilds
  and reordered sync must preserve resulting business state.
- Folding sorts ops by each phone's clock, but the server judged them as they arrived,
  so an applier must reach what the server judged in either order: a final state
  (a cancel) is not undone by an earlier-judged op folded after it, and a change
  folded before the record it changes exists is not lost (repair replays it from
  the ticket's history entries when the ticket is opened).
- A command's ops are stamped after the newest op the device holds on each record they write to
  (core `commandTimestamp`), so a void, an answer or a cancel made on a phone whose clock runs
  behind the record's phone still folds after that record. Nor is it stamped before the last time
  the server gave the device (`notBeforeServer`), so parts received after hearing of a count come
  after that count; only clocking in keeps the phone's own time, which its photo has (`ownClock`).
- An applier reads only its own entity's rows, or names in its payload what it needs from
  another (a cash adjustment names its drawer), and stores JSON with `canonicalJson`
  (`bolusi/canonical-json-in-appliers`), so every device folds the same bytes.
- A projection version bump rebuilds on the device in the background, re-folding one
  entity at a time from the op log. Appliers write only their own entity's rows, so
  screens and commands keep working while it runs.
- Tenant-bound access and PostgreSQL row-level security isolate tenants. Within a
  tenant, store scope still matters; a store owner is not a tenant administrator.
- Signatures establish device attribution/integrity, not user authorization or
  payment settlement.
- The server is the authority. Devices sync signed events, and every change type
  declares a permission and a `rule` (a legal state change, a target in this
  store, values only this device may mint, or `null` with a reason). The device
  runs both before saving; the server runs both again against its own records and
  refuses what fails. The device then re-folds the record without the refused
  change and lists it under sync problems.
- A stock movement that names another module's record is checked through a target
  registry wired in `packages/modules/src/index.ts`, never by inventory reading that
  module's tables: `PartUseTargets` for a part taken for a servisan,
  `StockSourceTargets` for stock received from a purchase order.
- A change stamped more than 10 minutes ahead of the server clock is refused, so
  a wrong clock cannot win last-writer-wins. A device whose last sync found its
  clock that far ahead saves nothing until the clock is fixed. Nor does a device
  whose clock reads before the server time it last saw by more than a day, or by
  more than those 10 minutes on an earlier store day, so work cannot land
  silently on the wrong day.
- Old and new app versions share one tenant. A pulled change this build cannot fold
  (an unknown type, or a newer `schemaVersion`) stops the pull before its batch with
  `APP_UPDATE_REQUIRED`; the device keeps working and pushing, sync status asks for an
  update, and the updated app resumes from the same cursor. The server keeps every older
  version, so release the server before the apps that emit a new type or version.
- Pending, rejected, and conflicting offline work stays visible and recoverable.
- A phone whose token the server refuses (401 `AUTH_TOKEN_INVALID`) 3 times over
  10+ minutes stops syncing (`device_unrecognised`) but keeps working; the sync
  screen offers re-enrolment. Re-enrolling a phone that holds a store's data binds
  it to that store only, and its unsynced changes are re-signed under the new
  device after one `auth.device_changes_transferred` record
  (`packages/core/src/auth/carry-over.ts`), keeping their ids, authors and times.
  The server checks each one like any other push; one it already holds comes back
  `duplicate` and still uses up its chain position. A value an earlier registration
  minted offline (a ticket number) stays valid: rules ask `carriedRegistrations`,
  which follows the transfer records. The open session ends before the bind, and
  sync restarts under the new device as soon as the bind succeeds.
- **A restored server.** A backup ends before the last changes the devices synced. The deploy after
  a restore records where (`log_restores`) and numbers new changes from a million higher, so a pull
  cursor from the lost stretch is recognisable. Such a device is told where the backup ended and how
  far it holds each device's chain: it drops the pulled changes the server lost, puts its own back on
  the queue with their files, and pulls again from there (`packages/core/src/sync/restored.ts`). A
  push that meets a shorter chain does the same from `CHAIN_GAP`'s `lastSeq`. Refused changes are
  sent only to fill their chain positions, never judged again. For two hours after the first device
  sends to the restored server, an older change that breaks a rule waits on its device, since what
  it builds on may still be on another one; after that the oldest such change is refused first, and
  what its device holds behind it comes in before the others are judged. What only the server had is gone: its own records are written anew, a QRIS payment's
  notice and work done in the web app's online calls are not. A shared device clears the text of an
  owner's change (least-privilege sync) an hour after sending it, and cannot send it again after that; it stops pushing and asks to be
  enrolled again, which carries the rest over. An owner's decision whose approval session the server
  lost is refused and shows as such.
- Every date and time a screen shows or computes is store time (WIT, UTC+9), whatever the
  device's own time zone: formatters in `@bolusi/i18n` format on the store clock, and day math
  uses `storeClock`, `storeTime`, `storeDayBounds` and `storeDayOf` from `@bolusi/schemas`.
  Lint (`bolusi/store-clock`) refuses `Date`'s local getters and setters outside tests.
- Money uses integer IDR. Stock receipt, consumption, shipment, and payment are
  distinct events; business modules need direct tests for their effects.
- Preserve evidence integrity and keep credential/PIN material out of projections,
  sync responses, logs, and attachments.

## Adding a module or change type

These rules hold for every module. Most are checked by code, so a missing piece
fails a build, a boot or a test rather than waiting for review:

- Register the module once in `ALL_MODULES`; the server and the phone both fold from it.
- `defineModule` refuses a manifest whose op type is not past tense, whose payload
  schema is not `.strict()`, or which lacks a reversal note, an applier or retained
  schemas for older versions.
- Every op type declares its `permission`, its `entityType` and its `rule`: what
  must hold in the records for it to be recorded (`module/op-rules.ts`), run by the
  device before saving and by the server before accepting a push. `null` is only for
  a type nothing in the records constrains. A module with rules lists its refusal
  reasons with `defineRefusals`, and each reason needs id and en copy at
  `<module>.refusal.<reason>` (`apps/mobile/test/refusal-copy.test.ts`).
  A command never refuses on its own (`bolusi/refusals-in-rules`): it calls a
  check exported from `rules.ts`, or `refuseOnDevice` for a reason declared
  device-only in `defineRefusals` (a check the server cannot judge, such as the
  drawer figure).
- Every op type also declares `read`: the permission a person needs to see its ops.
  Sync follows least privilege, the same rule for every person and role. A device is
  sent only the ops its read set covers (`sync/read-scope.ts`): a shared store device
  gets what its store's active non-owner staff may read (when they have all left, what the
  last of them could read, from `staff_departures`; its owners' reads only for a store that
  never had staff), and a phone set up as one
  person's own (`devices.personal_user_id`, chosen at setup) gets what that person may
  read, and only they sign in on it. The server takes a personal phone's ops only as
  that person (its genesis and re-enrolment record aside), so a deactivated person's
  phone writes nothing more. When the set shrinks, the device drops those pulled ops
  and re-folds; when it grows, it catches up on the older ones. `null` is for records
  every device needs (sign-in, PIN, device).
- A conflict (and its acknowledgement) is read with the changes it names (2026-12-11): it
  goes only to a device that may read them, it is dropped with them when the read set
  shrinks, and a catch-up brings it with them. An owner signed in on a shared device reads
  the store's conflicts whole in their person store, online.
- Photos and videos follow the same reads: each accepted op notes the media it names
  under its own type and device (`media_reads`), and `GET /v1/media/:id` and Tanya AI's
  paper reads serve an item only to a reader that may read one of those op types from the
  device that took the item (the device's read set, plus the signed-in person's extra
  when the download sends their `bps_` session), or to that device before any op names it
  (`apps/server/src/media/reads.ts`). Citing another device's media id opens nothing. A
  download only the person's extra allowed comes back `X-Media-Read: person`, and the
  device shows it from memory, never its media cache (`device media/remote-cache.ts`).
  A photo of a change the device may not hold, such as a customer's KTP, is deleted from
  it right after upload (`device media/pruning.ts`).
- Someone who may read more than the device holds (an owner on the counter PC) gets
  the rest only while signed in: the server checks their PIN (`POST
/v1/sync/person-session`, a `bps_` token bound to device and person), and their
  extra (their reads minus the device's) is pulled with `person: true` into an
  in-memory store (core `sync/person-store.ts`, device `person-access.ts`). It is the
  same pull, verification and appliers, folding into SQLite temp tables that shadow
  the device's own, so module queries read it unchanged; it is dropped on sign-out,
  switch, idle lock and close. Their own changes of types the device does not hold
  stay in its log as chain links and lose their text once sent (`sync/device-reads.ts`).
  The extra is worked out when the PIN goes to the server: after a new device's first
  pull, and after any PIN change made on the device has been sent. Until they leave, the
  PIN stays in memory on a device that holds all they read, so if it comes to hold less
  (the store's first staff person is added) their extra opens without asking again. A query whose data is still coming down waits for that pull;
  one whose data is not here throws `NOT_ON_DEVICE` ("Perlu internet"), never an empty list. Limits, accepted for now: the extra is pulled
  again at every sign-in (nothing stays between sessions); a person granted more while
  signed in sees it from their next sign-in; and the server's PIN check guards against
  a modified app, not a rooted device, which holds every person's argon2 PIN verifier
  for offline sign-in, so a 6-digit PIN can be cracked off it. A new PIN ends the
  person's other sessions. Queries declare nothing for this: the query runtime checks
  every statement a handler runs against the read of each table it touches
  (`core/src/query/reads-here.ts`), so a new module's queries are covered as written;
  a table named inside raw SQL is refused, so build subqueries with Kysely. A
  handler that shows optional data to some readers only (refunds on a servisan) asks
  `qctx.hasPermission` before selecting it, as for any gated field. Each projection table must be read with one permission, so a record with
  fields for different readers is split into separate op types and tables, one per
  reader (part costs live apart from stock moves; `projectionTableReads` throws otherwise).
- An idle lock keeps the person's open screens in memory, never on disk, so a half-typed form is
  there when their own PIN brings them back. Nobody else reaches them: they are out of sight, of
  the keyboard and of a screen reader, and are let go when anyone else signs in and when the
  device is blocked, on the PC also at "Kunci layar" and a switch. What is recorded or played stops. A typed PIN or
  password and the person's own pay go at the lock on any device; chats, Tanya AI and the business
  figures go on a shared one, and are read again from the server.
  - Phone (`apps/mobile/src/bootstrap/HeldApp.tsx`): what else only the server answers goes on a
    shared phone too, and someone who has read more than the device holds since they signed in
    keeps no screens at all.
  - PC and web (`openCounter` in `apps/desktop/src/renderer/App.tsx`): the page stays with the rows
    it shows, also rows this PC does not store. Its reads do not: the person store above is gone,
    and the page reads nothing until the PIN.
- A person who works at several stores can visit another one from any device (2026-12-09):
  the signed-in pull sends `store`, and the server serves everything the person reads at
  that store (`personalDeviceReadSet`) into the same in-memory store, which then holds
  that store only. While visiting, the runtime acts as that store and writes only op
  types declared `anyStore: true` (decisions: approvals, Perlu dicek checks, Cocokkan
  mutasi, price-list keeps and prices), and what an approval decides, right behind it; anything
  else throws `HOME_STORE_ONLY`, since numbers, drawers and printers belong to a store's own
  devices. The server takes an op whose
  `storeId` is not the device's only of such a type (or led by its approval) and from a member of that store
  (`user_stores`), judges its
  permission and rules at that store (`actingStoreOf`), and on a shared device only with
  the author's approval-PIN session, judged as the decision was made (its seq and time
  inside the session), so a visit's decision pushed late still counts. The first op the device
  pushes stamped after the session ended seals it there; later seqs are not its. The device's own folds write `main` tables only and
  skip these ops (`withSchema('main')`, `skipVisits`), so a visit never touches the
  device's store. Media of another store is served only to such a visitor.
  The switch is a store button beside the avatar (phone) and the store name in the title
  bar (PC), both driven by screen-kit `useStoreSwitch`. A visit shows every place of that
  store to read (Joseph 2026-12-10), under a banner naming the store with the way back;
  Beranda, settings, intake and the sale cart stay home. Screens hide what a visit refuses
  without knowing about visits: `hasPermission` (module port) answers false for a permission
  whose every op is home-store-only (`OperationRegistry.homeStoreOnly`). A permission an op
  type reads with stays offered. Approving asks the approval's own permission, so it stays too.
- An op that records what already happened (cash handed over) must not be refused for a
  record its device had not heard of: the money is gone either way. Its rule throws
  through `refuseUnlessUnheard(ctx, refusal, because)` (core `module/op-rules.ts`),
  naming the records that make it wrong. The server then takes the op, flags it under
  the refusal's own key, and an owner sees why in Perlu dicek. Gaji and kasbon use it
  (`pay/stands-flags.ts`), and money through an account turned off meanwhile
  (`accountUsed` in `money/rules.ts`). Where an owner has nothing to put right (goods sold after
  they left the list, a payment on a voided bill, which is the supplier's credit), ask
  `isUnheard` instead: the op stands with no flag. A rule that reads a dated history (prices,
  a customer's category) reads it from `knownFrom`, never from `deviceSyncedAt` itself: a change
  is dated by the phone that made it, before it reached the server. A right the author lacks is still refused.
- When a type's rule judges only newer versions, set `minPushVersion` on the type. The
  server refuses a new push below it as `SCHEMA_INVALID`; stored ops still fold at every version.
  Signed ops can't be upgraded, so raise a floor only once the app that signs the newer
  version has reached every device and old queues have synced.
- A change that lowers what a customer owes (a price, a down payment, a fee) needs
  an owner-only permission, checked in the type's `permission` or its `rule` with
  `holdsPermission` (repair's `requireDiscountPermission`), so the server refuses it too.
- Every op type needs a label (`apps/mobile/test/op-type-labels.test.ts`). Every
  error and rejection code needs id and en copy (`pnpm i18n:check`).
- Every op type a device can push needs a sample in
  `apps/server/test/integration/sync/every-op-type-folds.test.ts`, which pushes it
  through the real pipeline on PostgreSQL. An applier that Postgres refuses fails the
  whole push, and the device would resend that batch forever.
- Screens read through `useLiveQuery` (`screen-kit/live.tsx`). The platform adapter
  subscribes the module runtime to the module's tables, so a pulled change re-runs
  every open read.
- What another device just changed glows once where it shows. The engine flags pulled
  changes `remote` on the invalidation bus, each app feeds them to `markFresh`
  (`@bolusi/ui/fresh`), and shared parts glow by record id: every PC `DataTable` row on
  its own, phone `ListRow` and `Card` (and both apps' cards) with `freshId`, anything
  else with `FreshGlow`. Pass the id the module's ops name as `entityId`. An op that
  changes how another record looks (a payment on a servisan) declares `concerns`, and
  that record glows too.
- In `packages/modules`, the extension says where code runs. A `.ts` file is
  platform-free: the server and the PC's background process load it, so it never
  imports React, a UI package, a `.tsx` file or a `screens/`/`desktop/` folder, not
  even a type (`bolusi/react-only-in-tsx`). Hooks and components shared by the phone
  and the PC go in `.tsx`; what the server also needs stays in `.ts`.
- Counter PC screens live in `src/<module>/desktop/`. The PC's stylesheet picks up their
  classes from that folder, and the PC window is told every module's permissions
  (`apps/desktop/src/core/permissions.ts`), so a new module needs no PC wiring for either.
- A form's state, rules and command live in one shared hook in the module's `.tsx`
  (`repair/work-steps.tsx`, `purchasing/actions.tsx`); the phone screen (`screens/`) and
  the PC screen (`desktop/`) only lay it out. The web app draws both: the PC's on a computer or
  tablet, the phone's on a phone (`apps/web/src/phone`).
  Running a command from either is refused (`bolusi/commands-in-hooks`).
- Typed search goes through a `SearchSource` and `searchIndexFor`, which match fuzzily.
- A step that stays open (a form, photos, a signature) re-checks its target against
  the same rule that offered it, and says why it can no longer finish. See repair's
  `staleStep` in `flows.ts` and the `stale` prop on `FlowScreen`.

## Money

The `money` module (`packages/modules/src/money`) owns the ledger. Other modules
never write its tables: their commands add money ops (`chargeOp`, `paymentOp`,
`refundOp`) next to their own ops, and each money op's applier posts balanced
lines from `postings.ts`. A line on `receivable` names its document, so a
document's balance is a sum (negative while paid ahead). A module that charges
customers registers a document source (`money/documents.ts`) in
`packages/modules/src/index.ts`; the charge rule asks it for the exact amount.

The server judges each pushed op by its own rule, so each money rule is safe on
its own: a charge equals the document's price, a refund by
the counter returns at most the overpayment through the account it came in by
(payments cover the bill in the order they came in, `overpaidByAccount`), nobody
refunds more than was paid, and lowering a bill, voiding a payment or settling a
cash difference are owners'. Settling a cash difference always names its count.
Money another module's record moves (a kasbon, a repayment, a supplier payment,
and their cancels) is recorded first under the record's id and stands alone;
the record's rule then requires that entry exactly (`payoutEntryMatches`), so a
record never says money moved that did not (`money/payouts.ts`). The money and
its record form a unit (`core module/op-units.ts`): ops whose types declare
`unit` and share its id, pushed next to each other, are accepted whole or
refused together (`oplog/pipeline.ts`), so no money stands without its record.
An approval leads its decision the same way: its kind's `records` names the ops
the approving command writes after it, each once and with its amount and account,
and a kind without them does not compile. Only a waiting request, approved in the
same push, takes a decision along.
A voided delivery or Kiriman arrival is the same: its parts leave stock only
with the void. A device's push batch never ends inside a command that holds a unit
(core `sync/push.ts`): a full batch leaves that trailing command for the next one,
and a command longer than a batch is sent whole. A batch aims at 500 ops, but a
request holds up to `MAX_PUSH_REQUEST_OPS` so the largest command fits, and the
command runtime refuses a command with more ops than that. A full push that still
ends inside a command's unit is answered as a gap.
A cash count records what was counted; the difference is computed against the
book at the count's time, so late-synced cash shows up correctly. Stock and
purchasing post through the same module (reserved accounts in `constants.ts`).

QRIS through Xendit (`apps/server/src/qris`) is online only. An owner connects a
QRIS account with its Xendit secret key; the server points that Xendit account's
QR webhook at `/xendit/qr/<tenant>` and keeps the key sealed and the callback
token hashed. The counter asks the server for a dynamic QR (checked by the same
rule as a device's own payment); each QR keeps the key and token it was made
under. A callback or a device's status check makes the server read the payment
back from Xendit, then record it as a `money.payment_received` signed by the
tenant's system device, with the charge id as its entry id, so one QR records at
most one payment. Devices pull it like any other payment. Test-mode payments
carry a `test:` reference, and only a test business (`QRIS_TEST_TENANTS`) may
connect a Xendit test key, make a test-mode QR or have Xendit pay one.

A QR lives 10 minutes, and a bill has at most one open QR: the server refuses a
second (`QRIS_CHARGE_OPEN`), and while one is open the counter takes no other
method. Xendit cannot withdraw a dynamic QR, so "Batalkan QR" is the server's own
mark; a QR paid after it is still recorded and shows as an overpayment to give
back. The server also sweeps every unpaid QR with Xendit every 30 seconds (a
definer lookup across tenants, like token auth), so a payment is recorded even
with no webhook and no device asking. One it could not ask about in time (an outage)
is still asked about for three days. Connecting a method is
optional, and no payment line starts on it by itself. `test/integration/xendit-live.test.ts` runs
the flow against Xendit's test mode when `XENDIT_TEST_SECRET_KEY` holds a test
key.

WhatsApp messages the server sends by itself go through `apps/server/src/whatsapp`:
the store's own connected number, or else the personal one a main owner chose for that store
(`whatsapp_personal_stores`, `storeConnection` in `sends.ts`), approved templates only, and at most
once per message id. A message with no answer stays `unconfirmed` and is not sent again;
delivery events, in any order, only move it forward. `automatic.ts` looks every minute for
the messages each store owes (modules `repair/auto-messages.ts`), claims each before sending
it, keeps to the hours and the monthly limit, and records on the servisan whether the
customer was told. The port names no partner; `dualhook.ts` is the one we send through.

What happens on a linked number comes in at `POST /whatsapp/:tenantId/:connectionId/:secret`
(`whatsapp/incoming.ts`). The address ends in that number's own secret, kept sealed and never
logged, since Meta signs its posts with the partner's app secret, which we cannot check.
`events.ts` reads WhatsApp's format; messages both ways, edits, deletions and contact names are
kept once each in `whatsapp_messages` and `whatsapp_contacts`, whatever order they arrive in. A
deleted message loses its words. Devices never hold any of it: a servisan's page reads what its
customer wrote back live, from the number the store sends from (`GET /v1/whatsapp/replies`,
`whatsapp/replies.ts`), and from a personal number only for its own person.

A number is linked in Pengaturan, "Nomor WhatsApp" (`whatsapp/linking.ts`), by the main
owner only, with their approval PIN on a shared device. The server makes the address and the
verify token to paste at Dualhook. The number is heard from when Dualhook posts its first chat; one
from another number is answered 503, so WhatsApp sends it again after the owner corrects the
number. Then the API key is checked with Dualhook, sealed with `PAYMENT_SECRETS_KEY`, and never
shown again. Without that key and `PUBLIC_URL` nothing can be linked. Every hour the server asks
Dualhook how each number is, and the page says when one can no longer send. A personal number whose
person is no longer a main owner is unlinked then, and its stores' messages are switched off.

## Current limits

- Every op type declares the permission its author needs and the record kind it
  writes. The server checks each pushed op with the same `evaluatePermission`
  the device runs, against the server's roles in the device's store. A refused
  op is stored in `refused_operations`, still uses up its place in the device
  chain (so later ops keep syncing), and gets the same answer when pushed again.
  A deactivated user's unsynced ops are all refused, and an op is only credited
  to an employee of the device's store (PINs are verified on the device, so
  within a store the device's claim of who is signed in is trusted). One refused
  on a permission its author held when they made it (they left, were deactivated
  or moved, or the owner changed their roles or took rights from one of their
  roles: each a `staff_departures` row keeping those roles' rights then) is also
  kept whole, with the rest of its command, in `held_operations`
  (`oplog/steps/departed.ts`). A later change of theirs from that device, made
  before the change of role and refused by its rules while such work waits, may
  build on it (a part taken for a repair whose start waits): it waits too, and is
  judged again after it. Photos of held work go back on the device's upload queue
  when it is taken in. Owners who may deactivate staff there see it in
  Perlu dicek and take in or turn down one person's changes from one device at
  one store together (`/v1/held-work`, an owner's decision, so the approval PIN on
  a shared device). A store visit's change is held at the store visited, and its
  scope step lets through someone who worked there when they made it, so it is
  refused as theirs who left rather than as tamper. Taking in judges them again through the push pipeline
  (`judgeHeldOps`) with the author as they were at the store: every other rule
  still applies, a decision's lost session is stood for by the owner's own proof
  in taking it in (Joseph 2026-12-10), and the device's chain head does not move. The device that made them pulls them back and marks
  them synced again (core pull `reinstate`). Before deactivating someone the
  owner is told which of their stores' shared devices are not connected now,
  with when each last synced (`GET /v1/users/:id/unsynced-devices`): the server
  cannot see what an offline device holds, so this is a warning, not a block.
  Refused
  positions leave gaps in a device's logged chain that `refused_operations`
  (seq and hash) accounts for. Each refusal carries a reason the module
  declares (`defineRefusals`), with its own copy in every language.
- A device's own pull is tied to its enrolled store. A visit reads one other store at a
  time and writes only `anyStore` op types, so a new cross-store workflow needs sync and
  authorization work, not just screens.
- Physical 2 GB Android performance was deferred, not measured. Emulator/Simulator
  results are not hardware benchmarks. Signed iOS and physical iPhone verification
  are also still owed.
- Without `COPY_DIR` (fast setup, below), or for a small business, first sync on a new
  device replays the store's whole history. `pnpm --filter @bolusi/modules bench:first-sync` measures it with
  realistic repair tickets. On a laptop (Node, October 2026), one year at 50
  tickets a day is about 122k ops: about 28 MB gzipped on the wire, about 250 s
  to pull, verify and apply, and a 304 MB device database (555 MB before client
  migration 6 stopped storing each payload twice and compressed the signed text;
  the op log went from 394 MB to 143 MB). Phone timings are still unmeasured; on
  Hermes the compression costs about 0.8 ms per pulled op.
- Board volume: `pnpm --filter @bolusi/modules bench:board` times the board's
  reads on a device holding a store's history, and `apps/mobile/e2e-web/board-perf.mjs`
  times the board itself in throttled Chromium (`?tickets=N` fills the web demo).
  Screens must keep lists windowed: the `AppShell` content slot is fixed in height
  so a `List` only renders what is near the screen, and rows should be memoized.
  The first search of a session builds the search index (about 0.25 s on a laptop
  for 5k tickets, roughly 1 s or more expected on a cheap phone; unmeasured there).
- Server sync capacity (`bench:sync-load`, one Node process on one core, Postgres
  16 on two cores, October 2026). A busy hour is light even at 1,000 stores and
  4,000 devices: push p50 about 100 ms, and changes reach the store's other
  devices within 0.1 s at p95. The limit is ingest: each change is about 13
  sequential statements under the tenant's counter lock, so one business takes
  about 90 changes a second and one server process about 250. A 100-store
  business reconnecting after two hours offline (23k changes) catches up in
  about 3.5 minutes. Pushes are queued per tenant in memory and at most 6 run at
  once (`apps/server/src/sync/tenant-queue.ts`), so pulls keep their connections.
  Batching the per-change statements is the next lever.
- Op-log values are deflated with a frozen preset dictionary
  (`db-client/src/crypto/compression.ts`). Changing the dictionary makes stored
  ops unreadable; a better one needs a new scheme prefix.
- Local confidentiality uses application-layer encryption; SQLCipher is disabled.
  Old comments/report names do not establish whole-database encryption.
- Extended chaos (`pnpm chaos:extended`) failed from October 14 to 24 in CHAOS-03
  (HTTP 429) and CHAOS-08 (timeout). Both were harness problems, fixed October 26:
  the harness server's fake clock never advanced, so its per-device rate limit
  never refilled, and CHAOS-08's timeout had no room for four workers sharing a
  box. Reproduce a bounded seed before attributing a failure to the application
  or test workload.
- A future rekey/pre-key-tag fleet migration may need verified key-tag backfill.
  It was deferred because current creation tags the DB before enrollment. Add a
  migration when a real upgrade needs it, not to satisfy a historical task entry.

## Push notifications

The server composes every push in `apps/server/src/push/payload.ts` and chooses
recipients in `fanout.ts`. A payload carries a category and ids (or a store day)
only, never amounts, names or reasons, since it shows on a lock screen. The one
exception is `chat` on someone's own phone, decided by `wordsPhoneOf` in `fanout.ts`.
Each visible category has its own Android channel, which the phone creates at boot
and lists in Settings, Notifikasi; muting is the phone's own setting. Android fixes a
channel's importance and sound when it is made, so what pops up (`chat`, `approval`,
`reminder`) and each chat tone has its own id (`phoneChannelId` in `@bolusi/schemas`).
A phone reports its platform and tone when it registers (`push_tokens`); until it has,
the server sends to the older `bolusi.<category>`, and only then does the phone drop
those (`apps/mobile/src/push/channels.ts`), since a push naming a channel the phone
does not have is not shown.

- `sync`: data-only wake for devices with no live connection, at most one a minute. Own
  Android phones get none: a data-only push starts their app, for `chatWake`.
- `chat`: `sendChatMessage`; the rules are in product-scope.md, "Internal chat". Android
  draws a sent notification without buttons, so an own Android phone also gets a
  data-only `chatWake`, on which the app puts the same notification up again with "Balas"
  and "Tandai dibaca" (`apps/mobile/src/push/notices.ts`), or takes it away once the chat
  was read elsewhere up to that message, or the message deleted. `ChatPacer`
  (`apps/server/src/push/chat-pace.ts`) keeps chats within Google's allowance per phone;
  it lives in memory, so a restart drops what waited there (the app fetches it anyway). If the system holds that push back, only the
  buttons are missing.
- `conflict`: whoever may check the flagged record in Perlu dicek (`mayCheckFlag` in
  repair, and nobody checks their own change but the main owner); a tap opens it there.
  A flag Perlu dicek does not list is told to nobody.
- `device` and `summary`: devices whose current person holds `auth.device_read`, or
  asks Tanya AI and reads supplier bills (the evening summary, docs/ai.md); the weekly check tells the main owner
  alone. A person's
  own sign-out tells nobody, nor does a registration replaced by whoever made it or one
  never used; a block, and replacing a registration someone else made, tell everyone but
  whoever did it.
- `approval` (2026-12-08): a request that waits, 30 s after the server accepts it,
  to devices of its store whose current person can decide it as Perlu dicek reads
  it (approvals `decisionNeeds`: the decision's and command's permission, within
  their limit for what approving counts, not the asker). Withdrawn, decided or
  changed by then, it is told to nobody. A decider's own phone is told wherever it
  is kept, if they work at the request's store; shared devices of other stores are
  not. The push names the request's store, and a tap opens that store (a visit)
  and then the request in Perlu dicek.
  Each request is claimed in `approval_pushes` before it is told, and a sweep every
  30 s tells any request from the last day whose timer a restart dropped, so it is
  told once. A claim is a 2-minute lease, and it counts as told only once the push went
  out, so the sweep tries again a send that failed. The PC has no push.
  Its answer (2026-12-25) goes to whoever asked, on that store's devices where they are the
  current person, once the approval or refusal syncs. The push says only that it was answered;
  a tap opens the servisan or sale, or shows the answer in the app (`AnsweredRequests`).
- `part` (2026-12-09): a part a servisan waits for (Tunggu sparepart names it) comes
  into its store's stock from a supplier delivery or a Kiriman's arrival; the
  technician holding the servisan is told once per servisan and delivery. The text names no servisan
  number (lock screen); a tap opens the servisan.
- `work` (2026-12-27): servisan, phones and goods that reached someone, by the
  rules in product-scope.md, "Work that reaches someone". `reachedBy` in `@bolusi/modules/reached`
  reads the accepted changes' records as they stand; to tell of another change, add it to `TELLS`
  there. The installed PC app reads the same records (`useWorkReached`).

News of one store (`conflict`, `part`, `price`, `work`, `order`, `booking`, `reorder`,
`messages`) goes to that store's devices and, wherever it is kept, to the own phone or
browser of someone who works there and may read it. It names the store, so a tap opens
that store first.

A device's current person is the owner of a personal phone, or on a shared device
whoever holds a live person session there (signed in, online). A push token's
registrant is not used: on a shared device that is whoever registered it last.

## Server configuration

`apps/server/.env.example` lists configuration names; a blank value counts as unset.
Production values and the deploy kit are in [Production server](production.md).
`DATABASE_URL` selects the DB. Media goes to an S3-compatible bucket when the five
`MEDIA_S3_*` names are set (endpoint, region, bucket, access key id, secret), otherwise to
`MEDIA_STORAGE_DIR` on disk, which then needs its own backups. The server refuses to start
with neither, both, or a partial bucket (`media/config.ts`).

`ALERT_URL` (https) receives every error the server logs as a plain-text POST, at most
once per 10 minutes for each kind (`alerts.ts`).
`EXPO_ACCESS_TOKEN` is required by the production push transport at boot. Tests
inject their transport and need no production push credentials.

`PUBLIC_URL` is the origin clients reach the server at. Cookies are marked `Secure`
unless it is a plain-http origin, so leave it unset or https in production and set it
to `http://<lan-ip>:3000` only for a local server phones reach over plain HTTP.

`TRUSTED_PROXY_CIDRS` lists the reverse proxies in front of the server (addresses or
CIDR ranges, comma-separated). Unset, `X-Forwarded-For` is ignored and per-IP login
limits key by the socket address, which behind a proxy is the proxy's, so all
clients share one bucket. Set it to the proxy's address in production; a request from
it is keyed by the rightmost forwarded address that is not a trusted proxy.

`SYSTEM_KEY_DIR` is required. The server signs its own records with these keys:
conflicts, its stock prices (a delivery counted in after its bill gets the bill's
price, and a Kiriman arrival the sender's average when sent; `sync/stock-pricing.ts`),
the charge of a kept down payment, and QRIS payments. It contains one mode-0600
`system-device-<tenantId>.key` per tenant: a base64 Ed25519 private key created by
tenant provisioning. The server refuses to boot without the directory, or while a
business with an active device has no key there that matches its system device
(`assertSystemKeys`), so put a new business's key in place before restarting. Signers
are cached, so restart after changing keys. See `apps/server/src/sync/system-key-store.ts`
and the provisioning CLI.

`COPY_DIR` turns on fast setup for new devices. The server keeps there a device
database per store and read set, folded in a worker thread by the same client code
from the same pull such a device gets (`apps/server/src/sync/copy`), and a new
device installs it in parts instead of replaying every change (`core/src/sync/copy.ts`).
A store's first copy folds its whole history; later ones fold only what arrived since,
and a copy up to a day old is offered while a newer one is built. Once installed, the
device checks every copied change in the background as a pull would (a bad one goes to
the quarantine) and stores it compressed. Businesses under 5,000 changes get no copy.
It holds the same business data as the database, so keep it on the server's own disk;
it needs no backup. Unset, a new device replays every change.

`PAYMENT_SECRETS_KEY` (32 bytes, base64) and `PUBLIC_URL` together turn on QRIS
through Xendit (production: `PUBLIC_URL=https://api.bolusi.id`, or wherever the
server is reachable under bolusi.id); it also needs `SYSTEM_KEY_DIR`. `QRIS_TEST_TENANTS` (comma-separated
tenant ids) names the test businesses allowed Xendit test keys; unset, every
business needs a live key. Losing the secrets key means
reconnecting every Xendit account.

`AI_GEMINI_API_KEY`, `AI_QWEN_API_KEY`, `AI_DEEPSEEK_API_KEY` and `AI_GLM_API_KEY` turn on AI through
those providers (each optional); any of them needs `AI_RP_PER_USD`, the rupiah per
dollar used for owners' budgets. See [AI features](ai.md).

`WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT` (`mailto:` or https), all
three or none, turn on browser notifications for the web app: the server encrypts each alert for
the browser (RFC 8291), signs it with this VAPID key (RFC 8292), and sends it only to the
browser vendors' push services. `pnpm --filter @bolusi/server web-push-keys` makes a pair.
Browsers get alerts, never the silent sync wake phones get.
