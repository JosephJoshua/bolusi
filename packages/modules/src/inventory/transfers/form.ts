// What the transfer screens (phone and PC) work out from a transfer before they call a command: the
// send draft, what a receive starts at, and what a settlement offers. The commands and rules judge
// the result again; these only keep the screens from offering what they would refuse.
import type { PickOption } from '../../screen-kit/pick-options.js';
import type { MediaRef, StoreKind } from '@bolusi/schemas';

import type { StockPlace, TransferStage } from '../constants.js';
import { ti, type InventoryKey } from '../i18n.js';
import type { ItemRow } from '../queries.js';
import type { TransferDetailRow, TransferRow } from './queries.js';
import type { BrokenPayer } from './damage.js';
import { stillToCome, unanswered, type TransferLineState } from './state.js';

export const TRANSFER_STAGE_CHIP: Readonly<
  Record<
    TransferStage,
    {
      readonly tone: 'neutral' | 'warning' | 'success' | 'danger';
      readonly icon: 'pending' | 'check' | 'warning' | 'remove';
    }
  >
> = {
  sent: { tone: 'neutral', icon: 'pending' },
  partial: { tone: 'warning', icon: 'pending' },
  done: { tone: 'success', icon: 'check' },
  cancelled: { tone: 'neutral', icon: 'remove' },
  over: { tone: 'danger', icon: 'warning' },
};

/** What the Kiriman section lists: transfers still open, all of them, or Permintaan barang. */
export type KirimanView = 'open' | 'all' | 'requests';

/** The settling screen is called what its button was: a shortage is recorded, a surplus settled. */
export const settleTitle = (over: boolean): string =>
  ti(over ? 'inventory.transfer.action.settleOver' : 'inventory.transfer.action.settle');

export interface StoreChoice {
  readonly id: string;
  readonly name: string;
  /** A shop when left out. */
  readonly kind?: StoreKind | undefined;
  /** Closed: named on what it once sent, never sent to again. */
  readonly closed?: boolean | undefined;
}

/** What a send says once it left. */
export const sentNotice = (draft: Pick<SendDraft, 'place'>): InventoryKey =>
  draft.place === 'rusak' ? 'inventory.transfer.rusak.doneSent' : 'inventory.transfer.done.sent';

/** A store's Gudang: where broken parts can go back to (transfers/rules.ts `rusakToGudang`). */
export const gudangsOf = (stores: readonly StoreChoice[]): readonly StoreChoice[] =>
  stores.filter(
    (store) => store.kind !== undefined && store.kind !== 'store' && store.closed !== true,
  );

/** The stock a Kiriman moves, as its sentences name it: "stok" or "Rusak". */
export const placeWord = (place: StockPlace): string => ti(`inventory.transfer.place.${place}`);

/** A store's name, or a plain "Toko lain" for one this device has not heard of yet. */
export function storeName(stores: readonly StoreChoice[], storeId: string): string {
  return (
    stores.find((store) => store.id === storeId)?.name ?? ti('inventory.transfer.list.otherStore')
  );
}

/** "Ke Toko B" or "Dari Toko A": the other store, from this one's side. */
export function otherStoreText(
  row: Pick<TransferRow, 'direction' | 'fromStoreId' | 'toStoreId'>,
  stores: readonly StoreChoice[],
): string {
  return row.direction === 'out'
    ? ti('inventory.transfer.list.to', { store: storeName(stores, row.toStoreId) })
    : ti('inventory.transfer.list.from', { store: storeName(stores, row.fromStoreId) });
}

/** The store a transfer went to or came from, from this one's side. */
export const otherStoreId = (
  row: Pick<TransferRow, 'direction' | 'fromStoreId' | 'toStoreId'>,
): string => (row.direction === 'out' ? row.toStoreId : row.fromStoreId);

/** "3 barang", and "3 barang rusak" for broken parts going back to a Gudang. */
export const transferSize = (row: Pick<TransferRow, 'lineCount' | 'place'>): string =>
  ti(row.place === 'rusak' ? 'inventory.transfer.rusak.parts' : 'inventory.transfer.list.parts', {
    count: row.lineCount,
  });

/** How a transfer list searches: by the other store, who sent it and its number. */
export function transferSearch(stores: readonly StoreChoice[]): {
  readonly id: (row: TransferRow) => string;
  readonly document: (row: TransferRow) => { readonly text: string[]; readonly codes: string[] };
} {
  return {
    id: (row) => row.id,
    document: (row) => ({
      text: [otherStoreText(row, stores), row.sentByName ?? ''],
      codes: [row.transferNumber],
    }),
  };
}

// ── sending ────────────────────────────────────────────────────────────────────────────────────

export interface SendLine {
  readonly itemId: string;
  readonly name: string;
  /** How many are here to send: in stock, or in Rusak when broken parts go back. */
  readonly onHand: number;
  readonly qty: number;
  /** How many the store asked for, when the send answers its Permintaan barang. */
  readonly asked?: number | undefined;
  /** The servisan here waiting for this part, by number, when it was filled in for them. */
  readonly waiting?: readonly string[] | undefined;
}

export interface SendDraft {
  /** Where the parts go; on a Permintaan barang, the store asked. */
  readonly toStoreId: string | null;
  readonly lines: readonly SendLine[];
  readonly note: string;
  /** The Permintaan barang this send answers, or null. */
  readonly requestId: string | null;
  /** Rusak when broken parts go back to a Gudang. */
  readonly place?: 'rusak' | undefined;
  /** When that request was made. */
  readonly requestedAt?: number | undefined;
  /** The answer of Tanya AI it was filled in by; it is sent under that id, with the AI mark. */
  readonly aiTurnId?: string | undefined;
  /** The transfers it is sent in place of, by the answers that filled them in. */
  readonly replaces?: readonly string[] | undefined;
}

export const EMPTY_SEND: SendDraft = { toStoreId: null, lines: [], note: '', requestId: null };

/** Broken parts going back to a Gudang: all of a part's Rusak, to the only Gudang if there is one. */
export function sendRusakDraft(
  item: Pick<ItemRow, 'id' | 'name' | 'rusak'>,
  stores: readonly StoreChoice[],
): SendDraft {
  const gudangs = gudangsOf(stores);
  return {
    ...EMPTY_SEND,
    place: 'rusak',
    toStoreId: gudangs.length === 1 ? (gudangs[0]?.id ?? null) : null,
    lines: [{ itemId: item.id, name: item.name, onHand: item.rusak, qty: item.rusak }],
  };
}

/** Where a send may go: broken parts only back to a Gudang. */
export const sendStores = (
  draft: SendDraft,
  stores: readonly StoreChoice[],
): readonly StoreChoice[] =>
  draft.place === 'rusak' ? gudangsOf(stores) : stores.filter((store) => store.closed !== true);

/** A picked part joins the draft at 1, or adds one more when it is already on it. */
export function addSendLine(
  draft: SendDraft,
  item: Pick<ItemRow, 'id' | 'name' | 'onHand' | 'rusak'>,
): SendDraft {
  const onHand = draft.place === 'rusak' ? item.rusak : item.onHand;
  const existing = draft.lines.find((line) => line.itemId === item.id);
  return {
    ...draft,
    lines:
      existing === undefined
        ? [...draft.lines, { itemId: item.id, name: item.name, onHand, qty: 1 }]
        : draft.lines.map((line) =>
            line.itemId === item.id ? { ...line, qty: line.qty + 1 } : line,
          ),
  };
}

export function setSendQty(draft: SendDraft, itemId: string, qty: number): SendDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) => (line.itemId === itemId ? { ...line, qty } : line)),
  };
}

export function removeSendLine(draft: SendDraft, itemId: string): SendDraft {
  return { ...draft, lines: draft.lines.filter((line) => line.itemId !== itemId) };
}

/**
 * A send answering a Permintaan barang gives only what was asked, up to how many: the first line that
 * does not (a part not asked for, or more than asked), or null. The server refuses the same.
 */
export function unaskedLine(draft: SendDraft): SendLine | null {
  if (draft.requestId === null) return null;
  return (
    draft.lines.find(
      (line) => line.qty > 0 && (line.asked === undefined || line.qty > line.asked),
    ) ?? null
  );
}

/** Broken parts are never sent past what Rusak holds: the first line that is, or null. */
export const overRusakLine = (draft: SendDraft): SendLine | null =>
  draft.place === 'rusak' ? (draft.lines.find((line) => line.qty > line.onHand) ?? null) : null;

/** Goods that leave more than the stock here holds; allowed, since a count can be behind. */
export const overStockLines = (draft: SendDraft): readonly SendLine[] =>
  draft.place === 'rusak' ? [] : draft.lines.filter((line) => line.qty > Math.max(0, line.onHand));

export function canSend(draft: SendDraft): boolean {
  return (
    draft.toStoreId !== null &&
    draft.lines.some((line) => line.qty > 0) &&
    unaskedLine(draft) === null &&
    overRusakLine(draft) === null
  );
}

export function sendChanged(draft: SendDraft): boolean {
  return draft.toStoreId !== null || draft.lines.length > 0 || draft.note.trim() !== '';
}

export function sendInput(draft: SendDraft) {
  return {
    toStoreId: draft.toStoreId ?? '',
    note: draft.note.trim() === '' ? null : draft.note.trim(),
    lines: draft.lines.map((line) => ({ itemId: line.itemId, qty: line.qty })),
    ...(draft.place === undefined ? {} : { place: draft.place }),
    ...(draft.requestId === null ? {} : { requestId: draft.requestId }),
    ...(draft.aiTurnId === undefined ? {} : { transferId: draft.aiTurnId }),
    ...(draft.replaces === undefined ? {} : { replaces: [...draft.replaces] }),
  };
}

// ── receiving ──────────────────────────────────────────────────────────────────────────────────

/** The lines a receive offers: the parts that can still be counted in. */
export function receivableLines(transfer: TransferDetailRow): readonly TransferLineState[] {
  return transfer.lines.filter((line) => stillToCome(line) > 0);
}

/**
 * Each part opens at what is still awaited (not what the sender wrote off or took back, nor what came
 * broken); the person sets what actually came.
 */
export function receiveStart(transfer: TransferDetailRow): Readonly<Record<string, number>> {
  return Object.fromEntries(
    receivableLines(transfer).map((line) => [line.itemId, unanswered(line)]),
  );
}

/** Pieces among those that came that are broken, and the photo that shows it. */
export interface BrokenDraft {
  readonly counts: Readonly<Record<string, number>>;
  readonly photo: MediaRef | null;
}

/** Of a part, how many came in broken: never more than came. */
export const brokenOf = (
  counts: Readonly<Record<string, number>>,
  broken: BrokenDraft,
  itemId: string,
): number => Math.min(broken.counts[itemId] ?? 0, counts[itemId] ?? 0);

export type ReceiveProblem = 'nothing' | 'needPhoto';

/** Why what came cannot be saved yet, or null. */
export function receiveProblem(
  counts: Readonly<Record<string, number>>,
  broken: BrokenDraft,
): ReceiveProblem | null {
  if (countTotal(counts) === 0) return 'nothing';
  const anyBroken = Object.keys(counts).some((itemId) => brokenOf(counts, broken, itemId) > 0);
  return anyBroken && broken.photo === null ? 'needPhoto' : null;
}

export function receiveInput(
  transfer: TransferDetailRow,
  counts: Readonly<Record<string, number>>,
  note: string,
  broken: BrokenDraft = { counts: {}, photo: null },
) {
  const said = note.trim() === '' ? null : note.trim();
  const lines = receivableLines(transfer).map((line) => ({
    itemId: line.itemId,
    came: counts[line.itemId] ?? 0,
    broken: brokenOf(counts, broken, line.itemId),
  }));
  const reported = lines.filter((line) => line.broken > 0);
  const whole = {
    transferId: transfer.id,
    lines: lines.map(({ itemId, came, broken: bad }) => ({ itemId, qty: came - bad })),
    note: said,
  };
  if (reported.length === 0 || broken.photo === null) return whole;
  // One note for the whole receive: with broken pieces it is about them, for the sender's owner.
  return {
    ...whole,
    note: null,
    broken: {
      lines: reported.map((line) => ({ itemId: line.itemId, qty: line.broken })),
      photo: broken.photo,
      note: said,
    },
  };
}

export function countTotal(counts: Readonly<Record<string, number>>): number {
  return Object.values(counts).reduce((sum, qty) => sum + qty, 0);
}

// ── settling ───────────────────────────────────────────────────────────────────────────────────

/** An open transfer settles what is missing; an over one settles the excess as arrived. */
export type SettleMode = 'missing' | 'over';

export function settleMode(transfer: Pick<TransferDetailRow, 'stage'>): SettleMode {
  return transfer.stage === 'over' ? 'over' : 'missing';
}

/** The parts a settlement is about: missing ones, or ones with more recorded than sent. */
export function settleLines(transfer: TransferDetailRow): readonly TransferLineState[] {
  return settleMode(transfer) === 'over'
    ? transfer.lines.filter((line) => line.missing < 0)
    : transfer.lines.filter((line) => unanswered(line) > 0);
}

/** How many of a part a settlement closes: missing with nothing said about them, or the excess. */
export const settleOpen = (line: Pick<TransferLineState, 'missing' | 'broken'>): number =>
  line.missing < 0 ? -line.missing : unanswered(line);

export interface SettleCounts {
  /** Missing parts: back on this store's shelf. */
  readonly back: Readonly<Record<string, number>>;
  /** Missing parts: written off. */
  readonly lost: Readonly<Record<string, number>>;
  /** An excess: arrived after all. */
  readonly arrived: Readonly<Record<string, number>>;
}

/**
 * Missing parts open empty: whether they are back on the shelf or lost is the person's to say, and a
 * guess saved unread would put stock on the shelf that is not there. An excess opens as all arrived.
 */
export function settleStart(transfer: TransferDetailRow): SettleCounts {
  const lines = settleLines(transfer);
  const over = settleMode(transfer) === 'over';
  return {
    back: {},
    lost: {},
    arrived: over ? Object.fromEntries(lines.map((line) => [line.itemId, -line.missing])) : {},
  };
}

/**
 * One count changed: missing parts go back or are written off, never more than are missing between
 * them, so raising one lowers the other.
 */
export function settleCountSet(
  transfer: TransferDetailRow,
  counts: SettleCounts,
  outcome: keyof SettleCounts,
  itemId: string,
  qty: number,
): SettleCounts {
  const line = settleLines(transfer).find((one) => one.itemId === itemId);
  const open = line === undefined ? 0 : settleOpen(line);
  const value = Math.max(0, Math.min(qty, open));
  const next = { ...counts, [outcome]: { ...counts[outcome], [itemId]: value } };
  if (outcome === 'arrived') return next;
  const other = outcome === 'back' ? 'lost' : 'back';
  const left = open - value;
  if ((next[other][itemId] ?? 0) <= left) return next;
  return { ...next, [other]: { ...next[other], [itemId]: left } };
}

export type SettleProblem = 'nothing' | 'tooMany' | 'needReason';

/** Why the settlement cannot be saved yet, or null. */
export function settleProblem(
  transfer: TransferDetailRow,
  counts: SettleCounts,
  reason: string,
): SettleProblem | null {
  const lines = settleLines(transfer);
  const qty = (map: Readonly<Record<string, number>>, itemId: string) => map[itemId] ?? 0;
  let total = 0;
  for (const line of lines) {
    if (settleMode(transfer) === 'over') {
      const arrived = qty(counts.arrived, line.itemId);
      if (arrived > -line.missing) return 'tooMany';
      total += arrived;
    } else {
      const closing = qty(counts.back, line.itemId) + qty(counts.lost, line.itemId);
      if (closing > settleOpen(line)) return 'tooMany';
      total += closing;
    }
  }
  if (total === 0) return 'nothing';
  const writesOff = lines.some((line) => qty(counts.lost, line.itemId) > 0);
  if (writesOff && reason.trim() === '') return 'needReason';
  return null;
}

export function settleInput(transfer: TransferDetailRow, counts: SettleCounts, reason: string) {
  const lines: { itemId: string; outcome: 'back' | 'lost' | 'arrived'; qty: number }[] = [];
  for (const line of settleLines(transfer)) {
    for (const outcome of ['back', 'lost', 'arrived'] as const) {
      const qty = counts[outcome][line.itemId] ?? 0;
      if (qty > 0) lines.push({ itemId: line.itemId, outcome, qty });
    }
  }
  return {
    transferId: transfer.id,
    reason: reason.trim() === '' ? null : reason.trim(),
    lines,
  };
}

// ── deciding on broken pieces ──────────────────────────────────────────────────────────────────

/** Who pays, by part; a part is absent until the owner picked. */
export type BrokenPayers = Readonly<Partial<Record<string, BrokenPayer>>>;

/** The parts with pieces reported broken and not decided. */
export const brokenLines = (transfer: TransferDetailRow): readonly TransferLineState[] =>
  transfer.lines.filter((line) => line.broken > 0);

/** Every part has its payer. */
export const canDecide = (transfer: TransferDetailRow, payers: BrokenPayers): boolean =>
  brokenLines(transfer).every((line) => payers[line.itemId] !== undefined);

export function decideInput(transfer: TransferDetailRow, payers: BrokenPayers, note: string) {
  return {
    transferId: transfer.id,
    toStoreId: transfer.toStoreId,
    note: note.trim() === '' ? null : note.trim(),
    lines: brokenLines(transfer).flatMap((line) => {
      const payer = payers[line.itemId];
      return payer === undefined ? [] : [{ itemId: line.itemId, qty: line.broken, payer }];
    }),
  };
}

// ── what this person may do ────────────────────────────────────────────────────────────────────

export type TransferStep = 'receive' | 'decide' | 'settle' | 'cancel';

/**
 * What the person looking may do with the transfer now: the receiving store receives what is still
 * to come; the sender cancels before anything moved; the sending owner says who pays for broken
 * pieces and settles what is left open.
 */
export function transferSteps(
  transfer: Pick<TransferDetailRow, 'direction' | 'can'>,
  holds: { readonly receive: boolean; readonly transfer: boolean; readonly settle: boolean },
): readonly TransferStep[] {
  const steps: TransferStep[] = [];
  if (transfer.direction === 'in') {
    if (holds.receive && transfer.can.receive) steps.push('receive');
    return steps;
  }
  if (holds.settle && transfer.can.decideBroken) steps.push('decide');
  if (holds.settle && (transfer.can.settleMissing || transfer.can.settleOver)) steps.push('settle');
  if (holds.transfer && transfer.can.cancel) steps.push('cancel');
  return steps;
}

/** The other stores as choices on the form and in the pick step. */
export function storeOptions(stores: readonly StoreChoice[]): readonly PickOption[] {
  return stores.map((store) => ({ id: store.id, title: store.name }));
}
