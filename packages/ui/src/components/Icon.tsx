/**
 * Icon — the ONLY sanctioned path to `@expo/vector-icons` (design-system §7).
 *
 * Screens name a SEMANTIC role (`pending`, `rejected`, `back`), never a glyph. Two reasons this
 * indirection is load-bearing rather than ceremony:
 *   1. §1.1 fixes semantic meaning ("primary = act, danger = destructive/failed"). A glyph name at
 *      a call site lets a screen quietly pick an alarming icon for a calm state — the exact
 *      mistake §4.3 ("pending is a chip, not a warning") is written to prevent.
 *   2. It keeps the icon set closed and auditable: adding a role is a visible diff here, and
 *      direct glyph imports in screens fail review (§7).
 *
 * Every glyph below was verified to exist in the `@expo/vector-icons` 15.1.1
 * MaterialCommunityIcons glyphmap; a typo would otherwise render an invisible tofu box.
 */
import MaterialCommunityIconsModule from '@expo/vector-icons/MaterialCommunityIcons.js';
import type { ColorValue } from 'react-native';

/** Semantic role → MaterialCommunityIcons glyph. The set is CLOSED (design-system §7). */
export const ICON_GLYPHS = Object.freeze({
  /** §3.5 pending sync chip — a clock, deliberately calm: the action already succeeded locally. */
  pending: 'clock-outline',
  /** §3.5 rejected sync chip / §3.6 danger banner. */
  rejected: 'alert-circle',
  /** §3.6 info banner. */
  info: 'information',
  /** The header's help button: outline, like the sync chip beside it. */
  help: 'information-outline',
  /** §3.6 warning banner / §3.2 TextInput error adornment. */
  warning: 'alert',
  /** §3.7 success toast. */
  success: 'check-circle',
  /** §8.1 SyncChip `synced` — the silent default. */
  syncSynced: 'cloud-check-outline',
  /** §8.1 SyncChip `syncing`. */
  syncSyncing: 'cloud-sync-outline',
  /** §8.1 SyncChip `offline` — neutral, NOT an error (§4.6). */
  syncOffline: 'cloud-off-outline',
  /** §3.4 ListRow trailing chevron. */
  chevron: 'chevron-right',
  /** A pager: the day (or page) before and after, beside what is shown. */
  previous: 'chevron-left',
  next: 'chevron-right',
  /** A row that opens more rows under it, closed / open. */
  expand: 'chevron-down',
  collapse: 'chevron-up',
  /** §8.1 header back. */
  back: 'arrow-left',
  /** §3.3 PinPad backspace key. */
  backspace: 'backspace-outline',
  /** §3.8 EmptyState. */
  empty: 'inbox-outline',
  /** §5 Error state. */
  error: 'alert-circle-outline',
  /** §5 Unauthorized state — a lock, never an empty box. */
  unauthorized: 'lock-outline',
  /** §5 Error state retry action. */
  retry: 'sync',
  /** §3.8 EmptyState create CTA. */
  add: 'plus',
  /** §8.6 module rows: a note/ticket carries a media attachment. A paperclip, not a camera —
   *  the glyph marks "has a photo", it does not invite capture (that is `media.action.takePhoto`). */
  attachment: 'paperclip',
  /** §8.1 header: the Settings entry, beside its label "Pengaturan"/"Settings" (§0 forbids an icon
   *  without a label). A cog, so a user stranded in a locale they cannot read still finds the
   *  language rows at the top of Settings by shape. */
  settings: 'cog-outline',
  /** A markup in percent, such as the Gudang's markup on harga kirim. */
  markup: 'percent-outline',
  /** A PIN that is locked, or the screen lock. */
  lock: 'lock-outline',
  /** Open again: a month's books not closed (Tutup bulan). */
  unlocked: 'lock-open-variant-outline',
  /** Latihan done over from the first lesson. */
  restart: 'restart',
  /** A PIN the server did not take: sign in again (not "no access", which is the lock). */
  key: 'key-outline',
  /** Settings: PIN rows (change your own, manage staff PINs). */
  pin: 'dialpad',
  /** Settings: how far a limited role (a manager) may go. */
  limits: 'shield-account-outline',
  /** A group's admin made an ordinary member again. */
  limitsOff: 'shield-off-outline',
  roles: 'account-cog-outline',
  /** Settings: the language rows. */
  language: 'translate',
  /** Settings: notification rows. */
  notifications: 'bell-outline',
  /** Chat: a conversation the person muted. */
  muted: 'bell-off-outline',
  /** A person named in a chat message ("@Ani"). */
  mention: 'at',
  /** A chat announcement, which its readers confirm. */
  announcement: 'bullhorn-outline',
  /** Chat: a message made into a task. */
  task: 'clipboard-check-outline',
  /** Chat: a task not done yet, pressed to finish it; `success` once done. */
  todo: 'checkbox-blank-circle-outline',
  /** Settings: this device's facts. */
  phoneDevice: 'cellphone',
  /** Settings: the counter's PC. */
  computer: 'monitor',
  /** Settings: the store, on the device facts. */
  store: 'storefront-outline',
  /** Settings: staff (PIN karyawan). */
  staff: 'account-group-outline',
  /** Someone no longer active at the store (Gaji keeps them while their pay is settled). */
  former: 'account-off-outline',
  /** Jual: who the cart is sold to, in place of a "Pelanggan" caption. */
  customer: 'account-outline',
  /** Settings: a business list someone edits (intake options). */
  list: 'format-list-bulleted',
  /** Settings: a money setting (cancel fees). */
  money: 'cash',
  /** Gaji: staff pay and kasbon, on its own where a pure Gudang keeps no drawer. */
  pay: 'hand-coin-outline',
  /** Settings: the store's payment methods (QRIS, EDC, bank accounts). */
  paymentMethods: 'credit-card-outline',
  /** Settings: printed slips (header, terms, paper). */
  print: 'printer-outline',
  /** The paper a device prints on. */
  paper: 'file-outline',
  /** A chat: a document sent with a message, each kind by its own. */
  document: 'file-document-outline',
  wordFile: 'file-word-outline',
  slideFile: 'file-powerpoint-outline',
  /** Tanya AI: an Excel or CSV file sent with a question. */
  sheetFile: 'file-table-outline',
  /** Tanya AI: a price in a file that is above, or below, what was paid last. */
  priceUp: 'arrow-up',
  priceDown: 'arrow-down',
  /** Settings: how long until something is flagged (phones not collected). */
  clock: 'clock-outline',
  /** A report's period. */
  calendar: 'calendar-month-outline',
  /** PhotoSlot: an empty slot asks for a photo. */
  camera: 'camera-outline',
  /** ToggleChip / PhotoSlot: selected or done — always beside a label. */
  check: 'check',
  radioOn: 'radiobox-marked',
  radioOff: 'radiobox-blank',
  /** A row ticked for a bulk step, and one that can be ticked; the row says what it is. */
  ticked: 'checkbox-marked',
  tickable: 'checkbox-blank-outline',
  /** Search fields: the leading glyph of a search box. */
  search: 'magnify',
  /** Repair: a technician's work (queue rows, "start work"). */
  repair: 'wrench-outline',
  /** Repair: a customer's phone number. */
  phone: 'phone-outline',
  /** PhotoSlot: an empty slot that takes the customer's signature, not a photo. */
  signature: 'draw',
  /** A compact inline action that removes one row (a price line), always beside a label. */
  remove: 'close',
  /** A compact inline action that reopens a section for editing, always beside a label. */
  edit: 'pencil-outline',
  /** SearchField: clears what was typed. */
  clear: 'close-circle',
  /** PhotoViewer: closes the full-screen view. */
  close: 'close',
  /** PhotoViewer: saves or sends the photo through the system share sheet. */
  share: 'share-variant-outline',
  /** PhotoStrip: opens every photo at once. */
  photos: 'image-multiple-outline',
  /** A web address in a list of them. */
  link: 'link-variant',
  /** ReorderableList: the handle a row is dragged by, as on iOS lists; it carries an accessible
   *  label and move up/down actions, so it is never the only way to reorder. */
  dragHandle: 'drag-horizontal-variant',
  /** Avatar menu: switch to another staff member. */
  switchUser: 'account-switch-outline',
  /** Repair: a phone model with no picture to show (yet). */
  device: 'cellphone',
  /** TextInput: shows what a hidden field holds (a phone's PIN), beside its label for readers. */
  reveal: 'eye-outline',
  /** TextInput: hides it again. */
  conceal: 'eye-off-outline',
  /** Sparepart and stock: the parts list. */
  parts: 'package-variant-closed',
  /** A parcel opened to count what came in it. */
  unpacked: 'package-variant',
  /** A supplier's bill ("Tagihan supplier"). */
  bill: 'receipt-text-outline',
  /** Buying parts from suppliers ("Belanja"). */
  buy: 'cart-outline',
  /** Selling over the counter: the Jual place. */
  sell: 'shopping-outline',
  /** A cart set aside at the counter ("Tahan"), to carry on with later. */
  hold: 'pause-circle-outline',
  /** A buyer's message read into the cart ("Isi dari pesan"). */
  order: 'message-text-outline',
  /** A few items sold together at one price ("Paket"). */
  paket: 'gift-outline',
  /** Titip jual: a supplier's goods kept at the store. */
  consigned: 'handshake-outline',
  /** Perlu dicek: what waits on an owner or Manajer. */
  attention: 'clipboard-alert-outline',
  /** Beranda: the owner's saved charts. */
  beranda: 'view-dashboard-outline',
  /** Mulai: the page of the few jobs a Kasir or Teknisi does. */
  start: 'home-outline',
  /** Terima HP and Serahkan HP: a phone coming in, and one going back to its owner. */
  receivePhone: 'cellphone-arrow-down',
  handPhone: 'cellphone-check',
  /** Ambil servisan berikutnya: a hand takes the next work. */
  takeWork: 'hand-back-right-outline',
  /** Semua servisan saya: what is in the technician's hands. */
  myList: 'format-list-checks',
  /** Latihan: trying the jobs in a made-up store. */
  practice: 'school-outline',
  /** Latihan said aloud: press to hear it, or it is off. */
  voice: 'volume-high',
  voiceOff: 'volume-off',
  /** Tutup kas: counting the drawer. */
  closeKas: 'cash-register',
  /** Laporan: which report is open. */
  report: 'chart-box-outline',
  /** QuantityStepper: one fewer. (`add` is one more.) */
  decrease: 'minus',
  /** Stock: a count of what is on the shelf. */
  count: 'clipboard-check-outline',
  /** Stock: find or fill in an item by scanning its barcode or QR code. */
  scan: 'barcode-scan',
  /** Lists: narrow what is shown (category, values, tags, stock). */
  filter: 'filter-variant',
  /** PhotoSlot: an empty slot that takes a video clip, not a photo. */
  video: 'video-outline',
  /** A chat: a video already on the phone. */
  videoFile: 'file-video-outline',
  /** A recorded clip: plays it, always beside a label. */
  play: 'play-circle-outline',
  /** Tanya AI: earlier conversations. */
  history: 'history',
  /** Tanya AI: a new conversation. */
  newChat: 'message-plus-outline',
  /** Tanya AI: a suggested question that follows on from an answer. */
  followUp: 'subdirectory-arrow-right',
  /** Between an old price and the new one. */
  becomes: 'arrow-right',
  /** Tanya AI: stops waiting for an answer. */
  stop: 'stop-circle-outline',
  /** A record the store let go of for good (a phone released uncollected). */
  ban: 'cancel',
  /** The evening summary: what the nightly AI look found, written by a model, not counted. */
  aiFinding: 'creation-outline',
  /** What Tanya AI remembers for the person. */
  remembered: 'bookmark-outline',
  forgotten: 'bookmark-off-outline',
  /** Tanya AI: an answer helped, not yet said / said. */
  helpful: 'thumb-up-outline',
  helpfulChosen: 'thumb-up',
  /** Tanya AI: an answer did not help, not yet said / said. */
  notHelpful: 'thumb-down-outline',
  notHelpfulChosen: 'thumb-down',
  /** Tanya AI's welcome and suggested questions: ask a question. */
  ask: 'message-question-outline',
  /** Tanya AI: deletes a kept conversation, after asking. */
  discard: 'trash-can-outline',
  /** Tanya AI: ask a question out loud. */
  speak: 'microphone-outline',
  /** A voice note's round button: plays it, or pauses it while it plays. */
  playSound: 'play',
  pauseSound: 'pause',
  /** Voice notes play at the listening ear instead of the speaker. */
  ear: 'ear-hearing',
  /** What a customer sent on WhatsApp besides words. */
  sticker: 'sticker-emoji',
  location: 'map-marker-outline',
  /** A chat: send the message. */
  send: 'arrow-up',
  /** A chat: stop the answer that is coming, inside a filled round button. */
  stopSending: 'stop',
  /** Tanya AI: today's summary of the stores. */
  summary: 'text-box-check-outline',
  /** Lists: "Unduh Excel", the list as a spreadsheet file (owners). */
  download: 'file-download-outline',
  /** Chat: a sent document is handed to the app that opens it. */
  openFile: 'open-in-new',
  /** Why a part broke: it came faulty from its supplier, or it broke in the store. */
  supplierFault: 'truck-alert-outline',
  /** Why a claim's phone came back: the part failed, the customer damaged it, nothing is wrong. */
  partFault: 'package-variant-remove',
  customerFault: 'account-remove-outline',
  noFault: 'cellphone-check',
  /** A phone that cannot be repaired, and why: its board, water, or locked to an account. */
  unrepairable: 'cellphone-off',
  boardFault: 'chip',
  water: 'water-alert-outline',
  phoneLocked: 'cellphone-lock',
  storeFault: 'store-alert-outline',
  /** How a parcel travels: the courier and resi of a supplier return. */
  shipping: 'truck-delivery-outline',
  /** Chat: the place where staff write to each other. */
  chat: 'message-text-outline',
  /** Chat: a message everyone it was for has read. (`check` is sent, `pending` is waiting.) */
  read: 'check-all',
  /** Chat: answer a message. */
  reply: 'reply-outline',
  /** A chat: sends a message on to other conversations. */
  forward: 'share-outline',
  /** A chat: keeps a message at the top of the conversation, or lets it go. */
  pinned: 'pin-outline',
  unpin: 'pin-off-outline',
  /** Chat: a message the person starred for themselves, or its star taken back. */
  star: 'star',
  unstar: 'star-off-outline',
  /** Chat: several messages ticked at once. */
  select: 'checkbox-multiple-marked-outline',
  /** What else can be done, beside the few steps shown. */
  more: 'dots-horizontal',
  /** A chat: marks a conversation as having something still to read. */
  markUnread: 'message-badge-outline',
  /** Chat: copy a message's text. */
  copy: 'content-copy',
  /** Chat: leave a group. */
  leave: 'logout',
} as const);

export type IconName = keyof typeof ICON_GLYPHS;

/**
 * Interop normalisation, and why it is not paranoia:
 *
 * `@expo/vector-icons` ships bundler-only ESM inside `.js` files while declaring no
 * `"type": "module"` and no `exports` map. tsc (NodeNext) therefore models this subpath as CJS and
 * types the default import as the module NAMESPACE, whereas Metro — the only bundler this
 * Hermes-only package ever runs through — unwraps it to the component. Normalising once here keeps
 * both the compiler and the device correct.
 *
 * The single-family subpath is deliberate. The barrel (`@expo/vector-icons`) resolves to
 * `IconsLazy.js`, whose "lazy" applies only to its property getters: it eagerly `require`s all 19
 * families at module scope, pulling ~1.6 MB of glyphmaps into the bundle versus 216 KB for
 * MaterialCommunityIcons alone (measured against 15.1.1). §0's dependency-weight constraint does
 * not carry 1.4 MB for one icon set.
 */
const MaterialCommunityIcons = ('default' in MaterialCommunityIconsModule
  ? MaterialCommunityIconsModule.default
  : MaterialCommunityIconsModule) as unknown as (props: {
  name: (typeof ICON_GLYPHS)[IconName];
  size: number;
  color: ColorValue;
  testID?: string | undefined;
  accessibilityElementsHidden?: boolean;
  importantForAccessibility?: 'no';
}) => React.JSX.Element;

export interface IconProps {
  readonly name: IconName;
  readonly size: number;
  readonly color: ColorValue;
  readonly testID?: string | undefined;
}

/**
 * Icons are decorative here: they always accompany a text sibling (§6.3 forbids color-only — and
 * icon-only — signalling), so they are hidden from the screen reader to avoid double-announcing
 * what the adjacent label already says.
 */
export function Icon({ name, size, color, testID }: IconProps): React.JSX.Element {
  return (
    <MaterialCommunityIcons
      testID={testID}
      name={ICON_GLYPHS[name]}
      size={size}
      color={color}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
