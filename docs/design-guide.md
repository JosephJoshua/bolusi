# Design guide

How Bolusi screens should look, read and behave. It collects the owner's
feedback on the repair screens (2026-10-25/26) and the general rules behind it,
backed by established guidance (references at the end). The redesigned repair
phone screens in PR #19 are the **minimum** bar: new work matches or beats them.

Tokens live in `packages/ui/src/tokens.ts`; components in `packages/ui`. Use
them instead of one-off values.

## 1. Who we design for

- Counter staff and technicians on cheap Android phones or a Windows counter PC,
  often with a customer standing in front of them. They are not technical.
- Owners on a phone or desktop who want to see everything at a glance.
- So: fast to scan, hard to make mistakes, works offline, readable at arm's
  length, one-handed on a phone. Every role can do its whole job on a phone
  only or a computer only.
- **Design for someone who may never have finished primary school** (owner,
  2026-12-16). Many staff read slowly or barely. Every screen must work for
  them: clear, complete words (cut a word only where an unmistakable icon
  carries the meaning), a clear icon and colour beside each state and action,
  one obvious next step, no jargon or abbreviations, numbers and dates said
  the way people speak ("besok", "2 hari lagi"), and forgiving input (typos,
  any number format, an undo or a confirm before anything that loses work).
  If a screen needs reading to be understood, it is not done.
- **And it must still look beautiful:** calm layout, smooth transitions, and
  small responses to every tap (§11). Simple never means plain or cheap.

## 2. Hierarchy: one thing leads

The owner's first complaint was "looks cheap". Almost always this was weak or
competing hierarchy, not missing decoration.

- **One primary action per screen**, filled, in the fixed bottom bar. Everything
  else is visibly quieter.
- **Action levels:** primary (filled `Button`), secondary (outlined `Button`,
  `size="compact"` inside content), tertiary (`TextButton`, coloured text).
  Never style two different importance levels alike, and never put two
  different levels side by side as if they were alternatives.
- **Choices that answer one question are equals.** A yes/no ("Pelanggan setuju
  dengan harga ini?") is a question above two same-size buttons, "no"
  outlined and "yes" filled (`FlowScreen` `question` + `secondary`); when the two
  labels do not fit as halves they stack with the filled one on top. On the PC a
  dialog with two ways to finish shows just those two; its ✕ leaves. A rare or
  risky escape ("Pakai tanpa konfirmasi pelanggan") is a `TextButton` in the
  body, away from the answers.
- **Leaving says one of two words.** "Kembali" leaves a task or a question
  without doing anything (a form dialog's footer, a confirm's safe answer);
  "Tutup" closes something that is only looked at (a list, a detail, a result),
  and labels every ✕. A confirm's safe answer may instead name what it keeps
  ("Lanjutkan mengisi"). Never "Batal": beside "Batalkan …", which takes a
  record back, the two read alike (the i18n glossary gate refuses it). On the
  PC every dialog has ✕ and Escape; `TaskDialog` adds "Kembali" to the footer
  only when there is one way to finish.
- **Offer the next step, not every transition.** A record shows the one step
  this person takes next for where it stands, at most one real alternative
  ("Tunggu sparepart" while working), and the rarer moves under "Lainnya".
  A row of every status change is CRUD thinking (`arrangeTicketActions`).
  Corrections to a finished record (money back on a settled bill, a part taken
  after pickup) also wait under "Lainnya".
- **"Lainnya" is a map, not a pile** (owner, 2027-01-01: "no icons", "sorted very randomly").
  Its moves stand in groups with a heading, each move with its picture, in one order that
  never changes with the record's state: the work, the customer, what is written down, and
  last, in red, the final moves. A servisan's groups and pictures are in `ticket-moves.ts` and
  `move-icons.ts`, for the phone and the PC alike; the same picture is on the move's button.
- **Ways to pay are picture tiles** under "Dibayar dengan", the same everywhere money is taken
  or given (`MethodPicker`, over `PictureChoice` and `OptionGrid`). Which QRIS code, machine or
  bank account is a second question under them, by its full name, searched when there are many.
  Cash that pays everything asks only "Uang diterima". On the PC, options to tick show
  a tick box (`ChipGrid`; `one` for a single answer), never a centred pill that reads as a button.
- Status data leads with "Tandai sudah dicek" when changes were refused and with
  "Sinkronkan sekarang" only when work waits; otherwise sending is a quiet link (`syncLead`).
  Refusal and error codes are for support, behind "Lihat detail untuk laporan"
  (`ErrorState` requires that link's label with any `errorCode`).
- **Destructive actions** are danger `TextButton`s placed apart at the end
  ("Batalkan servisan"), then confirmed in `ConfirmSheet`. They are never a
  solid red block that looks like the next step.
- **Emphasise with weight and colour before size.** Muted text (`textMuted`)
  for metadata, bold for the thing the eye should land on. Saturated colour is
  only for actions, links, status and warnings.
- **The number that matters is big.** A price being decided is `type.title`
  with tabular figures; a total gets a divider above it.
- **Squint test:** blur the screenshot. The title, the key fact and the primary
  action should still stand out, in that order.

## 3. Scale: a ladder, not a pile

Use the type scale and nothing in between: display 32, title 24, heading 20,
body 18, bodySm 16, caption 14. Limit a component to 2 or 3 sizes.

- Screen title in the header, entity name (customer) `title`, section titles
  `heading` (a step above the bold values inside), values `bodySm` 600, labels
  `caption` muted.
- Controls are sized to their importance. Chips, filters, segmented controls
  and in-content buttons are compact (36 dp drawn, 48 dp hit area via hitSlop);
  an answer cell in a form is 44 dp. So `size="compact"` is for filters, views and
  a line's own unit, never for a form's question.
  Many long answers take `size="long"`: the same height, two to a row.
  The status filter once took a quarter of the board; filters stay one row.
- What a list row is known by, and the figure beside it, is `type.name` (16
  semibold) in every list: `ListRow`, `NameLine`, or an `AmountRow` with
  `named`. The one chosen row alone may step up to 18.
- Photos are thumbnails in one scrolling `PhotoStrip` with "Lihat semua (n)",
  not grids that eat the screen. Tap opens `PhotoViewer` (zoom, swipe, share).
- Avatars and icons sit inside their bar with padding (36 dp disc), never
  touching its edges.
- The counter PC app (`packages/ui-web`) is read closer and denser, so its
  ladder is a step smaller: display 28, title 22, heading 17, body 15, small 14.
  The 14 floor is the same. Mouse-first controls are 32 to 40 px tall; tables,
  not cards, carry lists.
- On the PC, what stands in one row has one height: 40 in a form (fields,
  `Segmented`, a `field` button), 32 over a list or a page's figures (filters,
  `size="sm"`). A page's one main button may be 44.
- The PC window goes down to 1024 × 520 (a small laptop at 125% scaling) and
  nothing is cut off there: a list's view tabs stay on one line and scroll
  sideways (the mouse wheel scrolls them, an edge with more fades, the picked
  tab is brought into sight), filters wrap to a second row, and an open servisan sits beside
  the table, which folds to number, customer and status, never over it.
- The web app opens the same pages in any browser window from 720 px wide (half a laptop's screen).
  Under 1024 px columns fold, a pane covers its page (`LIST_PANE`), and no name is
  squeezed to part of a word. `apps/desktop/e2e/browser-window.spec.ts` walks them.

## 4. Alignment and spacing

- Everything snaps to the spacing scale (xs 4, sm 8, md 12, lg 16, xl 24,
  2xl 32, 3xl 48). Screen gutter is `space.lg`.
- One left edge per column. Text links that sit under content align their text
  with that edge (offset the `TextButton` padding), not with their hit box.
- Label left, control right on the same row (condition checks); controls in a
  list line up on one right edge, with real room (`space.md`) above and below
  each row's divider. When the control does not fit beside its label (narrow
  phone, large font), every row stacks the same way, label on top and the
  control under it. Never squeeze a control to make it fit.
- Amounts are right-aligned and top-aligned with their description.
- In every table, grid and list with columns, numbers (amounts, stock, counts,
  quantities) are right-aligned with tabular figures, and their column heading
  is right-aligned over them, so digits line up by place value. Never centre a
  number: centred numbers of different lengths stagger their digits. Text,
  names and codes stay left. Only a lone mark (a checkbox, an icon) is centred.
  `meta.align: 'end'` in the shared table and `numeric` in the editable grid do
  this.
- Related things close, unrelated things far: a section's title sits `space.sm`
  over its own content and `space['2xl']` below the section before it (`Section`
  on the phone, `Section` in ui-web on the PC), so the eye groups each title with
  what follows it. Items in a group are `space.sm` to `space.md` apart. A line
  about the whole section is its `note`, right under the title. A muted line about
  one row, field or figure sits against that row, field or figure, never halfway
  between two things. `Section` takes back the first and last row's own padding, so
  rows sit as close to their title as plain text does; a hand-made label over a row
  does the same.
- Use the width. One answer from a short set (how it was paid, which day, a
  filter) is a `SegmentedControl`: equal cells across the whole content width,
  as many to a row as keep every label on one line (a set that would otherwise
  stack may share one row with labels on two lines), never a few pills sized to
  their text with half the row empty. A short checklist is a `CheckGrid`. Lint
  `bolusi/single-choice-control` refuses `ToggleChip`s used as radios, on the
  phone and the PC. On the PC one choice is `Segmented`: one line, and a list
  of radio rows when the options do not fit beside each other, or for a filter
  over a page one button that opens them (`crowded="menu"`); it never wraps
  into ragged lines (layout check `uneven-choice`).
- On the phone a choice says what it is by its look, the same on every page: an **underlined word**
  is where the person is (a place's sections, `SectionTabs` through `PlaceHeader.sections`), a
  **filled pill** is a view of the list under it (`layout="scroll"`), a **tinted box** is an answer in
  a form, a list's filter page included (several to pick have tick boxes). Sections step their words down a size before one has to wait past the edge.
- A field to fill in is white inside a clear outline (`color.fieldBorder`), on the phone. Grey means
  fixed, or not usable now, for a field as for a button.
- On the PC the views of a page's list (Semua, Belum lunas) are always underlined `Tabs`, first in
  the table's bar. `Segmented` is for a choice inside a tab, or one that is not a list's view. With
  a `more` menu, tabs that do not fit wait in it; no tab is cut in half.
- Height is the scarce thing on a phone. Every row must carry something:
  - One level of tabs. A place's sections are the tabs; a list's views and
    filters are one compact line under them (`SegmentedControl`
    `layout="scroll"` `size="compact"`, with a filter or link chip at its end),
    never a second full row of choices or a second tab bar.
  - No hint rows. A line of help sits beside the control it explains (beside
    the tabs, in the field's label or placeholder), behind the header's info
    button (`AppShell`/`FlowScreen` `help`, which opens it in a sheet), or is
    left out; never a row of its own above a list or a button.
  - Text and its one action share a row: the text wraps, the button stays at
    the end (`InlineAction`). A fact's action sits at the end of its label
    (`Fact`), a section's at the end of its title (`Section` `action`). A short
    button never drops to a line of its own at the left. The exception is a
    sentence the button would squeeze into three lines or more: it keeps the
    whole width and the button goes under it (`InlineAction besideMax={0}`).
  - A record page's other moves live in "Lainnya" beside the next step at the
    bottom (`BottomActions`), not in a row of pills on the page. With no next
    step, the likeliest other move takes its place; never a lone "Lainnya"
    across the bar. Cancelling stays apart, centred at the end of the page, and
    last and in red in "Lainnya". Every move in the sheet has its picture (`MoreSheet`, `RecordView`),
    and so has a bottom button that adds, prints or sends.
  - Scanning sits inside the end of the search field (`ListSearchBar`, an action with the `scan` icon);
    filter and download stay beside it, so the field keeps room for what it says.
  - A few equal actions share the full width (`ButtonRow`); a lone full-width
    outlined button inside a card is a row wasted.
  - Buttons that answer together stay on one line. A PC dialog gives its
    `footer` only buttons, a sentence as `note` and a total or a quiet move
    (Arsipkan) as `aside` (`Dialog`, `ActionRow`): the words wrap or take their
    own line, the buttons never part.
  - A save that asks "Sudah benar? Tekan lagi" goes through `useAskOnce`, which ignores the second tap of
    a double tap.
  - Over the bottom buttons, one line at most: what still blocks the primary,
    else the question the buttons answer. On a page longer than the screen, `AskedPart` marks
    the part that line is about: pressing the line, or the grey button, scrolls there.
  - What is added to a list is taken out in the same place (`AddStepper`), never only on the
    next step.
- Things side by side line up: values beside each other start on the same line,
  and nothing a button adds (its 36 dp, its hit area) pushes its neighbour down.
- Every button has room: `space.sm` at least from the edge of its card, bar or
  panel and from the button under it, and the dock's buttons from the screen's
  bottom edge.
- The layout check (`packages/test-support/src/layout-audit.ts`, run on every
  screenshot of both apps) refuses `stranded-action`, `actions-split`,
  `row-misaligned`, `stacked-tabs`, `nested-scroll`, `cramped-edge`, `uneven-choice`,
  `edge-missed`, `uneven-heights`, `placeholder-cut`, `number-cut`, `amount-dropped`, `note-adrift`,
  `title-offset`, `question-adrift`, and on phones `label-broken` and `name-squeezed`, so these come
  back as a failing test. It does not judge hierarchy or readability: §10's fresh-eyes review does.
- Group with background (`surfaceAlt` box, card) or spacing before reaching for
  borders. Dividers are hairlines. No coloured stripe down the side of a card, a banner or a
  message: a chip, an icon or a tint says what is different. Only a quoted message and the open
  row of a PC table keep a bar.
- Corners step down as things nest: a card, a dialog or a banner in the page `md`, what stands
  inside it `sm`, a small mark `xs`. A banner that `AppShell` draws edge to edge is square. On the
  PC only `rounded-xs`, `-sm`, `-md` and `-full` draw anything. The message box is a pill that
  grows, on both apps.
- Rows in a list are edge to edge, with no chevrons when the whole row is
  tappable.
- Dividers sit between rows only, never under the last row. Rows draw none
  themselves; `Rows` and `List` draw them (lint: `bolusi/no-row-divider`).
- Nothing touches. Every label sits `space.xs` above its field, fields in a
  group are `space.md` apart, groups and sections `space.xl` apart, and the
  primary action lives in the fixed bottom bar, never glued under the last
  field. Forms are steps with a `StepHeader` title, like intake (the first
  device-setup screens broke all of this and read as unfinished).
- The keyboard opens only when someone taps a field. A step never focuses a
  field on its own (it covered "Lanjut" on intake); `autoFocus` is only for a
  field that appears because the person just asked to type (Tambah, Ubah biaya).

### Phones and tablets

- Lay out by the room on screen (`useViewport().widthClass`: compact under
  600 dp, medium, expanded from 840 dp), never by device type. Phones are
  locked upright; tablets turn.
- `AppShell` keeps content and the bottom action in one centred column of at
  most `size.contentMax` (`size.wideMax` for both on a `wide` page, so the button lines up with the
  columns over it); sheets rise at the phone column's width. Never stretch a form,
  a button or a line of text across a tablet.
- The place tabs (Perlu dicek, Servisan, Kas, Barang) show only on a place's top level, inside its
  screen's bottom dock under the action, so a sheet covers them. A screen with
  a back arrow (a servisan, intake, Serah terima, a Kas step) owns the bottom
  for its action alone. On any tablet, upright or turned (wider than a phone,
  `useTabsAsRail`), the tabs stand down the left edge as a rail and `RailFrame`
  sizes the places to the room beside it.
- A list with a detail (the servisan board, parts, Belanja, opname, Kiriman)
  shows both side by side once its box fits two 360 dp panes (`listDetailMin`,
  so an upright 800 dp tablet does), through `ListDetail`; a task from start to
  finish (intake, a new order) keeps the whole screen. Exactly one filled
  primary across both panes.
- A record's page (servisan, Serah terima, Kas, a part, an order) splits into
  `Columns` with `AppShell` `wide`: the record and its next step on the start
  side, photos, history and reference on the end side. They sit side by side
  once two phone-width columns fit and stack on a phone, so each column is laid
  out exactly as on a phone.
- Photo and capture tiles go in a `TileGrid`, which adds tiles to a row rather
  than letting each grow far past `size.tileTarget`. Strips and edge-to-edge rows bleed
  through `useBleed()`, so beside another column they never run into the gap.
- Check every changed screen at 360 x 640, 800 x 1280, 960 x 600 and
  1280 x 800, and at 1.3x font. The web preview has no phone frame: a browser
  window at a tablet's size shows that tablet's layout. A short landscape tablet is the tightest case:
  put things side by side rather than making the person scroll to a key.

### Places and the way back

The app is organised by the job a person does, not by table (agreed with the owner
2026-11-25, reshaped 2026-12-12). Each place is one job, and one table
(`packages/modules/src/repair/place-map.ts`) says which places and sections exist and
who sees them; both apps draw from it:

- **Mulai**: where a Kasir and a Teknisi open. Each job they do is one large button (picture,
  name, what it is for) that opens its place on that job and comes back here. The first job is
  the filled one; a Teknisi's servisan to repair now leads instead. New jobs go here only when
  a Kasir or Teknisi does them every day.
- **Latihan**: opened from Mulai or the account menu, the same screens under an amber strip that never leaves (what
  this is, and Keluar). Amber with the graduation cap means practice and nothing else is drawn so.
  In a lesson the strip says one thing to do in the words of the control, a ring stands round that
  control and a hand glides over from the last one and taps with its fingertip on it, clear of its
  words (`coach-hand.ts`: it turns about the fingertip and never jumps). Where the choice is the person's (Setujui or Tolak) both are ringed and the hand
  stays away. On the PC the sentence stands in a bubble beside the control. The helper's picture
  carries a speaker badge: it says each sentence aloud, and a press repeats it or turns it off.
  Screens open links and share only through `openLink` / `shareText`, which practice holds back.
  A page people open rarely (Belanja, Kiriman, Stok opname, Absensi, Gaji, Karyawan) offers its own
  lesson in one blue line at the top, until that person has done it or closed it, and leaving the
  lesson comes back to the page (`repair/learn-pages.ts`). A new rarely opened page gets its lesson
  there, not a help text of its own.
- **Beranda**: Perlu dicek | Ringkasan | Laporan; on the phone "Laporan" opens
  a sheet of Perkiraan uang and the reports. Owners open here. Perlu dicek is one
  list ranked in three groups (`repair/attention-rank.tsx`): what waits on the person, oldest
  first; money and stock that may be lost, most rupiah first; then the rest. A request opens
  on its answer, a list worked off elsewhere opens there, and one kind can be read alone. Requests
  have no queue on the board.
- **Jual** (with Cek harga), **Servisan** (intake to pickup), **Kas** (the drawer; Uang saat ini
  also holds Peralatan dan pinjaman).
- **Barang**: Stok | Belanja | Kiriman | Stok opname. Belanja's views are
  Pesanan | Tagihan | Retur | Supplier.
- **Tim**: Absensi, Gaji, Karyawan (PIN, Jabatan, Batas). On the phone it opens from the
  person menu.
- **Pengaturan**, grouped Saya | Usaha | Perangkat ini. On the phone a business
  section of three or more settings is one row naming what it holds, which opens them on a page of
  their own; so are the notification kinds. The PC's side list already shows one section at a time.

A person sees only the places they work in. Absen is asked once after a person's first PIN
of the day (not of whoever sets the attendance rules), and stays in the person menu.

- A place with several sections shows them as underlined tabs right under the title
  on the phone (`PlaceHeader.sections`). The PC sidebar lists places; the open place
  unfolds its sections.
- Back goes one level up the way the person came, on both apps. A record another
  place opened (a servisan from Perlu dicek) goes back to that place. On the phone the
  header arrow and Android back do the same thing. On the PC, every page below a
  place has a trail in its `PageHeader` (`trail`: "Servisan › Terima HP") and a
  back arrow (`onBack`), which the mouse's back button and Alt+Left also press.
- The person's photo, which opens their menu, and the app's search stand in the phone's header only on
  a place's top level. A record, a step or a form shows the way back and its own name (`avatar={null}`);
  only a task that staff hand over halfway (intake, a stock count) keeps the photo.
- A page's header buttons stand in one order: its other actions, then "Lainnya", then the one filled
  button last, all one height (`browser-window.spec.ts` checks it).
- A record open beside its list has its steps in one row under its name (`PaneActions`), the filled one
  first and each as wide as its words. Only what must be read before it is judged (a flagged record in
  Perlu dicek) has its answers at the foot, as a dialog does.
- No name twice: a place whose first section has its name (Jual, Servisan) is opened by its own row in
  the sidebar, and a page of Tim's settings carries its title only in the page header.
- An empty page says what fills it in one line that names its main button. It carries a button of its
  own only for a step the header does not offer.
- A record open beside its list is not a new level; a full-page task is.
- **Batalkan** takes back a small slip right after it: a status change or a
  technician change says what it did in a toast with "Batalkan" for 8 seconds
  (`useDoneNote` with an undo), over the dock on the phone and at the bottom of the window on
  the PC. Pressing it records the reverse change, which the server checks (only
  the person who made it, within 2 minutes, nothing changed since). Money, stock
  leaving, a cancel and anything the customer signed keep a confirm and a formal
  reversal instead.

### Laptop and PC pages

Every area's pages follow these, so a person who learned one page knows the next.

- From the top: the page's name, its search, its buttons (`PageHeader`); then the list's views as
  `Tabs`; then filters, with the download and column buttons at the far end (`TableFrame`); then the
  rows. A page of figures or cards has one width and one right edge for everything in it.
- A row opens its record by clicking anywhere on it. A button stands in a row only for a step taken
  from the list many times a day, always in the last column, one width down the column.
- The record's pane reads: its name or number, its state, its steps, then what it holds. The steps
  are ordered by how the work goes, the next one filled. "Lainnya" (`MoreMenu`) stands beside the
  close button, or with the steps when the heading is a long name; red moves are last in it.
- Every step has an icon and a verb that names what happens ("Tutup kas", never "Proses"). The same
  move has the same word and icon on every page (`ACTION_ICON` for records).
- A dialog asks in the order a person answers: what it is, how much, to or from whom, then the note
  and the photo. Each label sits on the edge of its control. What still blocks the save is one line
  in the footer.
- One answer of a few fills the dialog's width (`Segmented fill`); four or more short ones are equal
  cells; only answers that need a line of explanation are a list of rows. A count is one joined
  control (`QtyField`).
- Amounts are right-aligned under each other, and level with the button that acts on them.
- Check a page at 756, 900, 1024, 1366 and 1440 wide. In the narrow ones nothing scrolls sideways
  except a table's filters.

## 5. No redundancy

- No label that repeats the placeholder or the obvious ("Cari" above a search
  field that says "Cari nama, nomor, IMEI…").
- No restating the screen title in the body, no "Status:" before a status chip.
- Contextual actions sit beside the fact they change ("Ganti" next to the
  technician, "Ubah harga" in the price header). The visible label can be
  short when the full meaning is in its `accessibilityLabel`.
- What a whole page shares is said once over it: Beranda's day stands by its switches, and a card
  repeats only a day that differs.
- A row leads with what the person knows it by (the supplier's nota, how many barang), and our own
  number (TG-, PO-, RT-) stands under it. A servisan number is on the customer's slip, so it may lead.
- Show empty sections only when the emptiness is information; otherwise hide
  them.

## 6. Use real, modern components

Prefer a proper component over a hand-made approximation. Already built:
`SearchField`, `SegmentedControl` (full-width grid; `sections` for a place's sections; `scroll` for a list's views; `inline` beside a label), `CheckGrid`, `TextButton`, `Timeline`
(history, "Riwayat"), `PhotoStrip`, `ChipRow` (choice chips that scroll sideways; an edge with more to swipe to fades), `Sheet` (bottom sheet to show more, never a
form), `PhotoViewer` (pinch and double-tap zoom, pager, share), `ConfirmSheet`,
`Chip`/`StatusChip`, `FactGrid`/`Fact`, `Banner`, `EmptyState`,
`ReorderableList` (drag a handle to reorder, iOS style), `SwitchRow` (an on/off
setting).

- Charts are `TrendChart` (a figure over time: a line with a gradient wash for
  many points, columns for a few, the comparison period in grey) and
  `RankChart` (a figure split by store, person or part, largest first), the
  same on the phone and the PC over `@bolusi/ui/chart`. The number and a plain
  sentence lead; the chart supports them. Every point answers a touch or a
  hover with its exact value and comparison; a tap or click opens what it is
  made of. Axis amounts are short (`formatShortAmount`, "1,2 jt"), figures
  never. Blue is ours (a ranking's bars in its lighter step, so the figures lead), grey the comparison; red or amber only for something to
  act on, always with words.
- **Few choices in sight, the rare ones one press away** (owner, 2026-12-27: "are you sure it's
  not turning into a feature clutter"). A list shows at most five everyday views; the rest wait
  under "Lainnya" (`splitViews`), and one comes forward by itself while it is open or while its
  count says something waits. What is set up once, or opened less than weekly, goes in "Lainnya",
  in Pengaturan or at the end of its page, never above the day's work. Before adding a view, a
  button or a row, say who uses it and how often: that decides where it goes.
- When a screen needs something these do not cover, build a reusable
  component in `packages/ui` (with a gallery entry), not a screen-local hack.
- Flows, not modals or CRUD: each task is a full-screen step with a back arrow
  and one bottom action. Capture is guided (photo walk with angle labels).
- Design every input for the on-screen keyboard, which covers about half a phone
  screen. Put fields inside `AppShell` (it lifts the content and bottom action
  above the keyboard and scrolls the focused field into sight); a field whose
  suggestions open below it uses `revealOnFocus="to-top"` and comes first on its
  step; picking a suggestion closes the keyboard. Check a screenshot at a
  keyboard-up height (about 390 x 520).
- Design for the realistic amount, not the demo's three items: owner-edited
  lists, catalog data and records grow. Suggestion chips from such a list
  (colours, brands, accessories) sit in one `ChipRow` that scrolls sideways
  instead of wrapping down the screen; long lists
  get search or paging; tables keep their header and scroll. Try each screen
  with 20+ options, long names and an empty list.
- Desktop and admin screens: enterprise-grade tables with sorting, filtering,
  column control, drag where it helps, and Excel-like inline bulk editing.
- Every list that is a record of the business offers owners "Unduh Excel"
  (permission `platform.export_data`, owners only): the PC toolbar button before
  Kolom, the last round action on a phone list. The file holds exactly the rows
  the search and filters let through, and says so on its first line. `TableFrame`
  and `ListSearchBar` require a `download` (a sheet in the module's `sheets.ts`),
  or `null` with the reason for a worklist or picker.
- No paid component libraries.

## 7. States are part of the design

Every screen ships loading (skeleton for lists, not spinners), empty, error and
offline or stale states. A new device still on its first sync shows loading rows,
never "Belum ada …" (`List` and `DataTable` read `setDataArriving`).

Feedback has four forms, the same on the phone and the PC:

- **Toast** says a step is done ("Servisan mulai dikerjakan."): one short line at
  the bottom (on the PC, the bottom left of the page, clear of a side pane) that goes
  by itself after 5 seconds, with "Batalkan" (8 seconds) when the step can be taken
  back. An answer about paper that comes after its dialog was closed stays 8 seconds. Quick steps in a row stack, newest at the bottom, at most two, each with its
  own timer. A toast stays with the screen its step lands on and goes when the person
  moves to another screen or another record (opening a step, `FlowScreen`, or a
  task dialog, `TaskDialog`, counts): a screen that moves between records
  in place (the people in Gaji, the parts in Barang) names the one shown with
  `useToastScope`. Once a newer step changes the same record, an earlier toast loses
  its "Batalkan" (pass the record ids as `subjects`). Every done message goes through
  `useDoneNote`; a screen never draws its own success box.
- **Inline** says what went wrong: an error or a refusal sits beside the field or
  button it is about, or in the fixed banner slot of the page, never only in a
  toast that goes away.
- **Dialog** asks first, only before a destructive or money-heavy step.
- **Banner** holds a lasting state that is still true while you look at it
  ("Menunggu persetujuan pemilik", offline, a refused change).

A refused action shows a banner in the fixed slot, never
only at the top of a scrolled page. Refused changes on the record you are looking
at show the same strip at the top of the page (`AppShell` `pageBanner`), so it
scrolls away instead of covering rows at a large font. Sync state is a quiet chip, not an alarm.

## 8. Indonesian copy

Natural, formal Indonesian, as a good bank or marketplace app writes it:
short, exact, polite, never stiff. All copy lives in the `id.json` catalogs
(`packages/i18n/catalogs/*`, `packages/modules/src/*/i18n`); the phone, the PC,
the status page and the printed slips read from them. Reuse a key before
adding one, and use the glossary below for every term.

- Address the user as "Anda", and leave the pronoun out when the sentence
  works without it ("Melebihi batas Anda", "PIN berhasil diganti").
- Standard words, not chat words: jika (not kalau or bila), agar (biar), gunakan
  (pakai), ingin (mau), tidak (nggak), saja (aja). Spoken words, not stiff
  ones: bisa (not dapat), punya (memiliki), dulu (terlebih dahulu), lewat
  (melalui).
  Write "HP pelanggan" or "HP tersebut" rather than piling up "-nya".
- Say what happened or what to do, in plain words: "Belum dikonfirmasi
  pelanggan: Rp 180.000", not "Usulan belum diputuskan".
- Buttons are verbs or direct answers: "Mulai kerjakan", "Serahkan HP",
  "Setuju" / "Tidak setuju". No "OK", no "Submit", no "Proses".
- Validation names the next step: "Tulis alasan dulu." Errors say what
  failed and what to try: "Foto gagal disimpan. Coba lagi." Without internet:
  "Tidak ada internet." Leaving unsaved work asks "Keluar tanpa menyimpan?".
- State the consequence before an irreversible step, in one sentence:
  "Servisan dihentikan dan biaya perbaikan tidak ditagih."
- No translated-English structure ("Apakah Anda yakin…"), no bureaucratic
  phrasing, no code jargon (op, entity, sync conflict).
- **One message, said once.** One short sentence per element; two only when
  the second tells the person what to do. No paragraph explains the screen.
  Never repeat what the title, a label or the button already says.
- **One heading per page or dialog.** It names what the person does here, and
  the fields or the list follow it directly. A line under it needs a fact the
  person acts on; a line that only describes the screen is deleted.

### Glossary

Use the established Indonesian word where one exists; keep the shop's own
words where staff really say them. Do not coin forms like "tersinkron".

| Concept                         | Use                                            | Not                                          |
| ------------------------------- | ---------------------------------------------- | -------------------------------------------- |
| Repair order (noun) / to repair | servisan / servis, diperbaiki                  | tiket, order                                 |
| Phone                           | HP                                             | ponsel, perangkat (for the customer's phone) |
| The app's devices               | perangkat; HP toko; komputer                   | device, PC                                   |
| Customer / owner / staff        | pelanggan / pemilik / karyawan                 | user, owner                                  |
| Role (Kasir, Teknisi, Manajer)  | jabatan                                        | tugas, role                                  |
| Parts                           | sparepart                                      | part, suku cadang                            |
| Stocked goods                   | barang (sparepart only for a servisan)         | sparepart                                    |
| Stock count                     | stok opname                                    | stock opname                                 |
| Supplier                        | supplier                                       | pemasok                                      |
| Purchase order                  | pesanan                                        | order, PO                                    |
| Deposit / receipt slip          | DP / nota                                      | uang muka, struk                             |
| Sale receipt (thermal roll)     | struk                                          | nota (that is the repair slip)               |
| Cash drawer and its records     | Kas, laci kas                                  | cash                                         |
| Handover                        | Serah terima, serahkan                         | pengambilan                                  |
| What is earned after costs      | untung                                         | laba (only in the accountant's books)        |
| The bank's list of moves        | catatan bank; Cek catatan bank                 | mutasi (once, where it is downloaded)        |
| Closing the card machine        | tutup EDC                                      | settlement (once, the machine's button)      |
| Where the money is now          | Uang saat ini                                  | posisi kas                                   |
| What a supplier owes back       | saldo supplier                                 | kredit supplier                              |
| Equipment losing value          | turun nilai                                    | penyusutan                                   |
| Refund                          | pengembalian dana; button "Kembalikan uang"    | refund                                       |
| Sync                            | disinkronkan, belum disinkronkan, sinkronkan   | tersinkron, terkirim                         |
| Upload                          | dikirim, mengirim foto                         | upload, unggah                               |
| Offline / online                | tanpa internet, tidak ada internet             | offline, online                              |
| Form field                      | kolom                                          | isian, field                                 |
| Webcam                          | kamera (webcam only to tell two cameras apart) |                                              |
| Sign in                         | masuk; PIN                                     | login                                        |
| Customer greeting (WhatsApp)    | "Halo {name},"                                 | Kak, Yth.                                    |

## 9. Accessibility floor

48 dp touch targets, 4.5:1 text contrast (3:1 for borders and large text),
labels on every control (including icon-only and shortened ones), no meaning
carried by colour alone (chips have icons), text scales without clipping.

**Labels never truncate or clip.** A button, pill, chip, tab, title or
choice shows its whole text at every supported width and font size. The
Android run showed "Tidak" for "Tidak dicek"; that is a defect, not a style.
When text does not fit, change the layout (wrap, stack the label above its
control, share the width equally), or shorten the copy so it still reads
naturally. Never rely on `numberOfLines` to hide the overflow. A chip
that runs past a scrolling row's edge sits under that edge's fade, so it
reads as "more", never as a cut label. The only
ellipsis allowed is a long user-entered value in a list row (a customer
name), whose full text is one tap away.

**What fits on one line stands on one line.** On a phone, text wraps only when the
whole row is too short for it, never because of what stands beside it:

- An item's name in a list is 16 px semibold (`NameLine`, `ListRow item`). Its price,
  stock or button stands beside it while both fit; else the name has the whole
  line and the rest goes on the line under it, at the end. A label and its amount
  do the same (`AmountRow`).
- A line's "Hapus" sits beside its stepper, not beside the name.
- A button, an option or a tab never breaks its label. A pair of buttons shares the
  row by what each label needs and stacks when they do not fit (`ButtonRow`);
  answers share the row the same way (`SegmentedControl`).
- A fact too long for half the row takes all of it (`Fact`).
- If the copy still spills by a word or two, shorten the copy.

These components work out the width from the letters (`textWidth`) before drawing.

**Values never split mid-phrase.** A money amount, a date or a name stays on
one line ("Rp" and "50.000" together). Let the label beside it wrap instead
(`repairStyles.rowText` beside `rowValue`), or give the value its own line.

**Lines end where a reader would pause.** A short word never stands alone on
the last line: the shared text components hold it to the word before
(`holdLastWord`). Instructions read one at a time, as in Latihan, give each
sentence its own line and break it only at a pause, never inside a button's or a
person's name (`lessonLines`).

**Dates are picked, never typed.** A form's date is a `DayField` (phone:
`screen-kit/screens/day-field.tsx`, PC: `screen-kit/desktop/day-field.tsx`):
the month opens under the field, on the store's clock, with days outside the
allowed range shown but shut. Quick choices ("Hari ini", "Kemarin") may sit
beside it.

Supported range: 360 dp wide phones and the system font up to 1.3×.

## 10. Review before showing anyone

Run the app, take screenshots of every changed screen and state (the layout check in
[QA](qa.md) catches cut, overlapping and split text for you), and check:

1. Squint test: does the right thing lead? Is there exactly one primary?
2. Is every size on the type ladder, every gap on the spacing scale?
3. Do edges line up? Any control wrapped under its label? Any row that carries
   nothing (a hint line, a lone button, a second tab bar, a big gap)?
4. At 360 dp and at the system font at 1.3×: any label cut off, clipped or
   ellipsized? Anything touching with no space between?
5. Any redundant label, chevron, title, or full-width secondary button?
6. Are paired choices equal, and risky or destructive ones set apart?
7. Does each Indonesian string read as natural, formal Indonesian and use
   the glossary terms? Is it short, and is nothing on the screen said twice?
8. Loading, empty, error, offline and success states all present?
9. Would this look at home next to Tokopedia, Traveloka or a good banking app?

Then the fresh-eyes review, before a UI change is shown to the owner or merged:
a separate reviewer (a new agent that has not seen the work) reads every
screenshot of the changed screens, phone at 1× and 1.3× font and PC, Android
emulator shots where there are any, against this checklist and the repair
screens' bar (PR #19). It reports hierarchy, alignment, density, readability,
wasted height, wrapping, ragged choices and stacked bars, screen by screen.
Every finding is fixed, or answered in the PR with why it stays or which
thread owns it. The author's own glance does not count: a reviewer that did
not write the screen sees what the author has stopped seeing.

Share the screenshots with the owner along with what was verified on a real
device vs only in the browser.

## 11. Motion

Motion explains what changed; it never decorates or makes anyone wait.

- Timings and curves are the `motion` tokens (`packages/ui/src/tokens.ts`),
  published to the PC as `--b-duration-*` and `--b-ease-*`. Nothing runs
  past 220 ms. Things arriving decelerate (`enter`), leaving accelerates.
- Only transform and opacity move. On the phone use the helpers in
  `packages/ui/src/motion.ts` (`useEntrance`, `useSheetEntrance`, `usePop`,
  `usePressScale`), which run on the native driver so cheap Androids keep
  their frames. Never animate width, height, colour or layout.
- Latihan is the exception to the 220 ms: its pictures, its hand and the paper that falls at the
  finish keep moving, because they show someone who cannot read well what to do. It stands above
  the work, never inside it, and still moves only transform and opacity.
- Reduce motion in the OS means no movement: things appear in place.
- Sheets rise as the scrim dims; toasts rise in; pressed buttons shrink a
  touch; a success disc lands with a small overshoot and its tick draws in.
  A spinner is never the logo.
- Intake steps slide in from the side they come from. A new servisan number
  lands like a stamp, on its first open only.
- A money figure that changes while on screen (a balance after a QR payment,
  a total after a price change) uses `RollingText`: a rise rolls in from
  below, a drop from above. Never roll a figure the person is typing.
- A row or card another device just changed glows once (`FreshGlow`): a soft
  highlight fading out over a second, the one thing allowed past 220 ms because it
  shows a change rather than moving anything. Only what is on screen when the change
  arrives, or what it brings in (a new Kas row), glows; the person's own edits and a
  catch-up burst (first sync, back online) stay calm.

## References

When unsure, look at how mature products solve the same problem (order
detail, approvals, timelines, photo capture) rather than at concept shots.
Dribbble is good for visual ideas but shows unusable concepts too; check
patterns against shipped apps.

- Refactoring UI (Wathan, Schoger): hierarchy through weight and colour,
  spacing scales, one primary button, fewer borders.
- Material Design 3 and Apple Human Interface Guidelines: button emphasis
  levels, bottom sheets, touch targets.
- Gojek Asphalt Aloha principles (consistency, usability, accessibility,
  aesthetics): https://asphalt.gojek.io/pages/principles.html
- Button hierarchy and placement:
  https://cieden.com/book/atoms/button/how-to-create-button-hierarchy
- Laws of UX (Hick, Fitts, Miller, proximity): one task per screen, primary
  within thumb reach, chunked content.
- Shipped Indonesian apps for copy and patterns: Gojek, Tokopedia, Grab,
  Traveloka, BCA mobile.
