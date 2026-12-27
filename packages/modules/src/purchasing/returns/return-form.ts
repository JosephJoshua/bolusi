// What the return screens (phone and PC) work out before they call a command: the return being
// written, how a return reads in the list, and what settling some of it offers. The commands and
// rules judge the result again; these only keep the screens from offering what they would refuse.
// Platform-free and pure.
import { formatDayInText, formatDayTime, formatDayTimeInText } from '@bolusi/i18n';

import type { StockPlace } from '../../inventory/constants.js';
import { parseRupiah } from '../../shared/rupiah.js';
import {
  bringsStock,
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  MAX_PAYMENT,
  RETURN_ANSWERS,
  type ReturnAnswer,
  type ReturnOutcome,
} from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { extraPieces, isUnordered, type OrderLineRow } from '../queries.js';
import type { ReturnCreditRow, ReturnDetailRow, ReturnRow } from './queries.js';
import { returnStage } from './machine.js';
import type { ReturnLineState } from './state.js';

// ── writing a return ───────────────────────────────────────────────────────────────────────────

/** A part on the return being written, with what this store holds of it in each place. */
export interface ReturnLine {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  /** Where the pieces come from: good stock, or Rusak. */
  readonly place: StockPlace;
  readonly stock: number;
  readonly rusak: number;
}

export interface ReturnDraft {
  readonly supplierId: string | null;
  readonly lines: readonly ReturnLine[];
  readonly reason: string;
  /** The order the parts came on, when the return sends back what came in over it. */
  readonly orderId?: string | null | undefined;
}

export const EMPTY_RETURN: ReturnDraft = { supplierId: null, lines: [], reason: '' };

/** The pieces this store holds of a part in one place. */
export function heldIn(line: Pick<ReturnLine, 'stock' | 'rusak'>, place: StockPlace): number {
  return place === 'rusak' ? line.rusak : line.stock;
}

/** The most a line may send back: what its place holds here. */
export function returnLineMax(line: ReturnLine): number {
  return Math.min(MAX_LINE_QTY, heldIn(line, line.place));
}

/**
 * A picked part, or one more of it. A part held in Rusak starts from Rusak, since damaged parts
 * are what usually goes back; the owner can switch it to good stock.
 */
export function addReturnLine(
  draft: ReturnDraft,
  item: {
    readonly id: string;
    readonly name: string;
    readonly onHand: number;
    readonly rusak: number;
  },
): ReturnDraft {
  const known = draft.lines.find((line) => line.itemId === item.id);
  if (known !== undefined) return setReturnQty(draft, item.id, known.qty + 1);
  if (draft.lines.length >= MAX_ORDER_LINES) return draft;
  const stock = Math.max(0, item.onHand);
  const rusak = Math.max(0, item.rusak);
  const line: ReturnLine = {
    itemId: item.id,
    name: item.name,
    qty: 1,
    place: rusak > 0 ? 'rusak' : 'stock',
    stock,
    rusak,
  };
  return { ...draft, lines: [...draft.lines, line] };
}

/**
 * Sending back what came in over an order: its supplier, and each part over by its extra, from good
 * stock and never more than the store holds there, saying why; the owner may change any of it.
 */
export function overReturnDraft(
  order: {
    readonly id: string;
    readonly orderNumber: string;
    readonly supplierId: string;
    readonly lines: readonly OrderLineRow[];
  },
  items: readonly {
    readonly id: string;
    readonly name: string;
    readonly onHand: number;
    readonly rusak: number;
  }[],
): ReturnDraft {
  const held = new Map(items.map((item) => [item.id, item]));
  const lines = order.lines.flatMap((line): ReturnLine[] => {
    const item = held.get(line.itemId);
    const extra = extraPieces(line);
    if (item === undefined || extra <= 0) return [];
    const stock = Math.max(0, item.onHand);
    return [
      {
        itemId: item.id,
        name: item.name,
        qty: Math.max(1, Math.min(extra, stock, MAX_LINE_QTY)),
        place: 'stock',
        stock,
        rusak: Math.max(0, item.rusak),
      },
    ];
  });
  return {
    supplierId: order.supplierId,
    lines,
    reason: tp(
      lines.length > 0 && order.lines.filter((line) => extraPieces(line) > 0).every(isUnordered)
        ? 'purchasing.return.unorderedReason'
        : 'purchasing.return.overReason',
      { order: order.orderNumber },
    ),
    orderId: order.id,
  };
}

/** Another supplier: a return linked to an order keeps the link only while it is that order's. */
export function setReturnSupplier(draft: ReturnDraft, supplierId: string): ReturnDraft {
  return {
    ...draft,
    supplierId,
    orderId: supplierId === draft.supplierId ? draft.orderId : null,
  };
}

export function setReturnQty(draft: ReturnDraft, itemId: string, qty: number): ReturnDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) =>
      line.itemId === itemId
        ? { ...line, qty: Math.max(1, Math.min(qty, Math.max(1, returnLineMax(line)))) }
        : line,
    ),
  };
}

/** Moves a line to the other place, keeping its count within what that place holds. */
export function setReturnPlace(draft: ReturnDraft, itemId: string, place: StockPlace): ReturnDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) =>
      line.itemId === itemId
        ? { ...line, place, qty: Math.max(1, Math.min(line.qty, heldIn(line, place))) }
        : line,
    ),
  };
}

export function removeReturnLine(draft: ReturnDraft, itemId: string): ReturnDraft {
  return { ...draft, lines: draft.lines.filter((line) => line.itemId !== itemId) };
}

/** Which places a line can come from: only those holding the part here, else good stock. */
export function placesOf(line: ReturnLine): readonly StockPlace[] {
  const places: StockPlace[] = [];
  if (line.stock > 0) places.push('stock');
  if (line.rusak > 0) places.push('rusak');
  return places.length === 0 ? ['stock'] : places;
}

export type ReturnProblem = 'supplier' | 'parts' | 'notHere' | 'reason';

/** What still stops the return from being sent, the first thing the owner needs to fix. */
export function returnProblem(draft: ReturnDraft): ReturnProblem | null {
  if (draft.supplierId === null) return 'supplier';
  if (draft.lines.length === 0) return 'parts';
  if (draft.lines.some((line) => line.qty > heldIn(line, line.place))) return 'notHere';
  if (draft.reason.trim() === '') return 'reason';
  return null;
}

export const RETURN_PROBLEM_KEY: Readonly<Record<ReturnProblem, PurchasingKey>> = {
  supplier: 'purchasing.return.form.pickSupplier',
  parts: 'purchasing.return.form.pickParts',
  notHere: 'purchasing.return.form.notHere',
  reason: 'purchasing.return.form.needReason',
};

export function returnChanged(draft: ReturnDraft): boolean {
  return draft.supplierId !== null || draft.lines.length > 0 || draft.reason.trim() !== '';
}

export function returnInput(draft: ReturnDraft) {
  return {
    supplierId: draft.supplierId ?? '',
    orderId: draft.orderId ?? null,
    reason: draft.reason.trim(),
    lines: draft.lines.map((line) => ({ itemId: line.itemId, qty: line.qty, place: line.place })),
  };
}

export const PLACE_LABEL: Readonly<Record<StockPlace, PurchasingKey>> = {
  stock: 'purchasing.return.place.stock',
  rusak: 'purchasing.return.place.rusak',
};

// ── reading a return ───────────────────────────────────────────────────────────────────────────

/** A return's chip: still with the supplier, done, or cancelled. */
export function returnChip(row: Pick<ReturnRow, 'open' | 'cancelled'>): {
  readonly key: PurchasingKey;
  readonly icon: 'pending' | 'check' | 'remove';
  readonly tone: 'neutral' | 'success';
} {
  if (row.cancelled) {
    return { key: 'purchasing.return.stage.cancelled', icon: 'remove', tone: 'neutral' };
  }
  return returnStage(row) === 'out'
    ? { key: 'purchasing.return.stage.open', icon: 'pending', tone: 'neutral' }
    : { key: 'purchasing.return.stage.settled', icon: 'check', tone: 'success' };
}

/** "3 pcs" once settled; "2 dari 3 masih di supplier" while some are out. */
export function returnProgress(row: Pick<ReturnRow, 'sent' | 'open'>): string {
  return returnStage(row) === 'settled'
    ? tp('purchasing.return.parts', { count: row.sent })
    : tp('purchasing.return.progress', { open: row.open, sent: row.sent });
}

export const OUTCOME_LABEL: Readonly<Record<ReturnOutcome, PurchasingKey>> = {
  replaced: 'purchasing.return.outcome.replaced',
  refused: 'purchasing.return.outcome.refused',
  credited: 'purchasing.return.outcome.credited',
  unbilled: 'purchasing.return.outcome.unbilled',
  cancelled: 'purchasing.return.outcome.cancelled',
};

/** What came of a returned part so far: "Diganti 1 · Ditolak 1"; empty while all of it is out. */
export function lineSettled(line: ReturnLineState): string {
  const parts: string[] = [];
  if (line.replaced > 0) parts.push(tp('purchasing.return.line.replaced', { qty: line.replaced }));
  if (line.refused > 0) parts.push(tp('purchasing.return.line.refused', { qty: line.refused }));
  if (line.credited > 0) parts.push(tp('purchasing.return.line.credited', { qty: line.credited }));
  if (line.unbilled > 0) parts.push(tp('purchasing.return.line.unbilled', { qty: line.unbilled }));
  return parts.join(' · ');
}

// ── settling ───────────────────────────────────────────────────────────────────────────────────

/** The parts still with the supplier. */
export function openReturnLines(row: ReturnDetailRow): readonly ReturnLineState[] {
  return row.lines.filter((line) => line.open > 0);
}

export interface SettleReturnDraft {
  readonly outcome: ReturnAnswer | null;
  /** Pieces this outcome closes, per part. */
  readonly counts: Readonly<Record<string, number>>;
  readonly note: string;
  /** The credit note's amount as typed, for `credited`. */
  readonly amount: string;
  /** The bill the credit lowers; null holds it as the supplier's credit. */
  readonly billId: string | null;
  readonly reference: string;
}

/** Everything still out is the start: the supplier usually answers for the whole return at once. */
export function settleReturnStart(row: ReturnDetailRow): SettleReturnDraft {
  return {
    outcome: null,
    counts: Object.fromEntries(openReturnLines(row).map((line) => [line.itemId, line.open])),
    note: '',
    amount: '',
    billId: null,
    reference: '',
  };
}

/**
 * The answers a return's open parts may get. A credit is for whoever records the store's bills, and
 * so is "Tidak ditagih", offered only while no bill counts the parts: goods never ordered, or over
 * the order, that went back before the bill was made.
 */
export function returnOutcomes(
  row: ReturnDetailRow,
  canCredit: boolean,
  /** The return's order with the pieces its bills count, by part; null without one. */
  order: {
    readonly goods: readonly Pick<OrderLineRow, 'itemId' | 'qty' | 'received'>[];
    /** Null while the order has no bill. */
    readonly billed: ReadonlyMap<string, number> | null;
  } | null,
): readonly ReturnAnswer[] {
  const goods = new Map(order?.goods.map((line) => [line.itemId, line]));
  const free = (itemId: string): number => {
    const line = goods.get(itemId);
    if (line === undefined) return 0;
    // Before any bill, what was ordered is still to be billed: only what came over it is not.
    const owed = order?.billed == null ? line.qty : (order.billed.get(itemId) ?? 0);
    return line.received - owed;
  };
  const answered = (line: ReturnLineState): number => line.open + line.unbilled;
  const unbilled = openReturnLines(row).every((line) => answered(line) <= free(line.itemId));
  const offered = RETURN_ANSWERS.filter(
    (outcome) => bringsStock(outcome) || (canCredit && (outcome === 'credited' || unbilled)),
  );
  // First when it can be the answer: a credit for goods no bill counts is money never owed.
  return [...offered].sort((a, b) => Number(b === 'unbilled') - Number(a === 'unbilled'));
}

/** What cancelling a return does, and when it is the right thing to do. */
export function cancelReturnText(row: ReturnDetailRow, shippingPaid: boolean): string {
  return [
    tp('purchasing.return.cancelHint'),
    backWhere(row.lines),
    ...(shippingPaid ? [tp('purchasing.return.cancelShipping')] : []),
  ].join(' ');
}

export type SettleReturnProblem = 'outcome' | 'nothing' | 'tooMany' | 'amount';

export function settleReturnProblem(
  row: ReturnDetailRow,
  draft: SettleReturnDraft,
): SettleReturnProblem | null {
  if (draft.outcome === null) return 'outcome';
  const lines = openReturnLines(row);
  if (lines.some((line) => (draft.counts[line.itemId] ?? 0) > line.open)) return 'tooMany';
  if (lines.every((line) => (draft.counts[line.itemId] ?? 0) === 0)) return 'nothing';
  if (draft.outcome === 'credited' && parseRupiah(draft.amount, MAX_PAYMENT) === null) {
    return 'amount';
  }
  return null;
}

export const SETTLE_RETURN_PROBLEM_KEY: Readonly<Record<SettleReturnProblem, PurchasingKey>> = {
  outcome: 'purchasing.return.settle.pickOutcome',
  nothing: 'purchasing.return.settle.nothing',
  tooMany: 'purchasing.return.settle.tooMany',
  amount: 'purchasing.return.settle.needAmount',
};

export function settleReturnInput(row: ReturnDetailRow, draft: SettleReturnDraft) {
  const outcome = draft.outcome ?? 'refused';
  const amount = parseRupiah(draft.amount, MAX_PAYMENT);
  const note = draft.note.trim();
  const reference = draft.reference.trim();
  return {
    returnId: row.id,
    outcome,
    lines: openReturnLines(row)
      .map((line) => ({ itemId: line.itemId, qty: draft.counts[line.itemId] ?? 0 }))
      .filter((line) => line.qty > 0),
    note: note === '' ? null : note,
    credit:
      outcome === 'credited' && amount !== null
        ? { amount, billId: draft.billId, reference: reference === '' ? null : reference }
        : null,
  };
}

/** What the chosen outcome does with the parts, said under the choice. */
export function outcomeHint(outcome: ReturnAnswer, lines: readonly ReturnLineState[]): string {
  if (outcome === 'replaced') return tp('purchasing.return.settle.replacedHint');
  if (outcome === 'credited') return tp('purchasing.return.settle.creditedHint');
  if (outcome === 'unbilled') return tp('purchasing.return.settle.unbilledHint');
  return backWhere(lines);
}

/** Where parts that come back unchanged go: "Barang kembali ke stok." */
export function backWhere(lines: readonly Pick<ReturnLineState, 'place'>[]): string {
  return tp(
    lines.some((line) => line.place === 'rusak') && lines.some((line) => line.place === 'stock')
      ? 'purchasing.return.settle.refusedBothHint'
      : lines.some((line) => line.place === 'rusak')
        ? 'purchasing.return.settle.refusedRusakHint'
        : 'purchasing.return.settle.refusedHint',
  );
}

/** Who recorded a voided credit and who voided it, each with when. */
export function creditWho(credit: ReturnCreditRow): readonly string[] {
  return recordedAndUndone(
    { name: credit.createdByName, at: credit.createdAt },
    { name: credit.voidedByName, at: credit.voidedAt ?? 0 },
  );
}

/** Who recorded something on a return and who undid it, each with when. */
export function recordedAndUndone(
  recorded: { readonly name: string | null; readonly at: number },
  undone: { readonly name: string | null; readonly at: number },
): readonly string[] {
  const who = (
    key: 'purchasing.return.creditRecorded' | 'purchasing.return.creditVoidedBy',
    name: string | null,
    at: number,
  ) => (name === null ? formatDayTime(at) : tp(key, { name, date: formatDayTimeInText(at) }));
  return [
    who('purchasing.return.creditRecorded', recorded.name, recorded.at),
    who('purchasing.return.creditVoidedBy', undone.name, undone.at),
  ];
}

/** "Dikirim hari ini", or when it was recorded for a cancelled one, which never went anywhere. */
export function returnWhen(row: Pick<ReturnRow, 'cancelled' | 'sentAt'>): string {
  return tp(row.cancelled ? 'purchasing.return.recorded' : 'purchasing.return.sent', {
    date: formatDayInText(row.sentAt),
  });
}
