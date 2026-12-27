// What the order and receive forms hold, on the phone and the PC alike: the same lines, the same
// checks before saving, the same input to the commands. Platform-free and pure.
import { formatDayInText, formatDayTime, formatPhone } from '@bolusi/i18n';
import type { MediaRef } from '@bolusi/schemas';

import { INVENTORY_PERMISSION, MAX_UNIT_COST } from '../inventory/constants.js';
import type { PickOption } from '../screen-kit/pick-options.js';
import { parseRupiah } from '../shared/rupiah.js';
import { wholeParts } from '../shared/whole-parts.js';
import { MAX_LINE_QTY, MAX_ORDER_LINES, buysParts, type OrderStage } from './constants.js';
import { tp, type PurchasingKey } from './i18n.js';
import type { ItemPack } from '../inventory/item-pack.js';
import type { NotaOrderItem } from './nota-order.js';
import {
  isUnordered,
  stillToCome,
  type OrderDetailRow,
  type OrderLineRow,
  type OrderRow,
  type ReceiptRow,
  type SupplierRow,
} from './queries.js';

export interface DraftLine {
  readonly itemId: string;
  readonly name: string;
  /** In `pack`s when `inPacks`, else in pieces. */
  readonly qty: number;
  /** The part's "Satuan beli" (or the one the order was written in); null when it has none. */
  readonly pack: ItemPack | null;
  /** Whether `qty` counts `pack`s. */
  readonly inPacks: boolean;
}

/** Lines counted in pieces (a Tanya AI draft), as the form holds them. */
export function linesInPieces(
  lines: readonly { readonly itemId: string; readonly name: string; readonly qty: number }[],
): readonly DraftLine[] {
  return lines.map((line) => ({ ...line, pack: null, inPacks: false }));
}

/** The pieces a draft line orders. */
export const linePieces = (line: Pick<DraftLine, 'qty' | 'pack' | 'inPacks'>): number =>
  line.qty * (line.inPacks && line.pack !== null ? line.pack.size : 1);

/** One nota line the person settled: its part, or null for one left out. */
export type NotaPick = readonly [key: string, item: NotaOrderItem | null, bothCame: boolean];

/** A part the nota names: how many it put on the order, and the pages (media ids) that say so. */
export interface NotaFilled {
  readonly itemId: string;
  readonly qty: number;
  /** None for a part the person had on the order already: it is never taken off with a page. */
  readonly pages: readonly string[];
}

export interface NotaFill {
  readonly picks: readonly NotaPick[];
  readonly items: readonly NotaFilled[];
}

export interface OrderDraft {
  readonly supplierId: string | null;
  readonly note: string;
  readonly lines: readonly DraftLine[];
  /** The Tanya AI answer that drafted it, so the order carries the AI mark; absent otherwise. */
  readonly aiTurnId?: string | null;
  /** The id a new order is saved under, so one draft never becomes two orders; else a new one. */
  readonly orderId?: string | undefined;
  /**
   * The pages of the supplier's nota it was read from ("Isi dari foto nota"): kept on the order as
   * it is placed, and Terima barang opens on them. Absent otherwise.
   */
  readonly notaPhotos?: readonly MediaRef[];
  /** What the nota put on this order and the person's own choices, to go on from when it is opened again. */
  readonly notaFill?: NotaFill;
  /** The nota lines the person matched to a part by hand, kept as the supplier's words for it. */
  readonly notaWords?: readonly { readonly itemId: string; readonly text: string }[];
}

/** Whether the order was read from a nota: it is placed and received in one go, never kept a draft. */
export const fromNota = (draft: Pick<OrderDraft, 'notaPhotos'>): boolean =>
  (draft.notaPhotos?.length ?? 0) > 0;

/** When an order was made or placed, and that Tanya AI drafted it when it did; one part each. */
export function orderDates(
  row: Pick<OrderDetailRow, 'createdAt' | 'orderedAt' | 'aiDrafted'>,
): string[] {
  return [
    row.orderedAt === null
      ? tp('purchasing.order.created', { date: formatDayInText(row.createdAt) })
      : tp('purchasing.order.ordered', { date: formatDayInText(row.orderedAt) }),
    ...(row.aiDrafted ? [tp('purchasing.order.fromAi')] : []),
  ];
}

export const EMPTY_ORDER: OrderDraft = { supplierId: null, note: '', lines: [] };

/** A draft order as the form opens it, to finish or change. */
export function draftOf(order: OrderDetailRow): OrderDraft {
  return {
    supplierId: order.supplierId,
    note: order.note ?? '',
    lines: order.lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      qty: line.inPack === null ? line.qty : line.qty / line.inPack.size,
      pack: line.inPack ?? line.itemPack,
      inPacks: line.inPack !== null,
    })),
  };
}

/** A line's count within what an order holds: at most MAX_LINE_QTY pieces, in packs too. */
const clampQty = (qty: number, line: Pick<DraftLine, 'pack' | 'inPacks'>): number =>
  Math.min(
    line.inPacks && line.pack !== null ? Math.floor(MAX_LINE_QTY / line.pack.size) : MAX_LINE_QTY,
    Math.max(1, Math.round(qty)),
  );

/** A part added; one already on the order gets one more instead of a second line. */
export function addLine(
  draft: OrderDraft,
  item: { readonly id: string; readonly name: string; readonly pack: ItemPack | null },
): OrderDraft {
  const at = draft.lines.findIndex((line) => line.itemId === item.id);
  if (at >= 0) return setQty(draft, item.id, draft.lines[at]!.qty + 1);
  if (draft.lines.length >= MAX_ORDER_LINES) return draft;
  // A part the supplier sells in packs is ordered in packs unless switched.
  const line = { itemId: item.id, name: item.name, qty: 1, pack: item.pack };
  return { ...draft, lines: [...draft.lines, { ...line, inPacks: item.pack !== null }] };
}

/** The line switched between pieces and packs, keeping about the same pieces. */
export function setLineUnit(draft: OrderDraft, itemId: string, inPacks: boolean): OrderDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) => {
      if (line.itemId !== itemId || line.pack === null || line.inPacks === inPacks) return line;
      const qty = inPacks ? line.qty / line.pack.size : line.qty * line.pack.size;
      return { ...line, inPacks, qty: clampQty(Math.max(1, qty), { pack: line.pack, inPacks }) };
    }),
  };
}

/** "Jumlah", or "Jumlah Pak" while the line counts packs. */
export function lineQtyLabel(line: Pick<DraftLine, 'pack' | 'inPacks'>): string {
  return line.inPacks && line.pack !== null
    ? tp('purchasing.bill.packQty', { pack: line.pack.name })
    : tp('purchasing.form.qty');
}

/** "3 Pak = 30 pcs" while the line counts packs; null in pieces. */
export function linePiecesText(line: Pick<DraftLine, 'qty' | 'pack' | 'inPacks'>): string | null {
  if (!line.inPacks || line.pack === null) return null;
  return tp('purchasing.bill.packPieces', {
    qty: line.qty,
    pack: line.pack.name,
    pieces: linePieces(line),
  });
}

/** "Satuan" or "Pak isi 10": the line's choice, offered only for a part with a pack. */
export function lineUnits(
  line: Pick<DraftLine, 'pack'>,
): readonly { readonly value: 'piece' | 'pack'; readonly label: string }[] {
  if (line.pack === null) return [];
  return [
    { value: 'piece', label: tp('purchasing.bill.unitPiece') },
    {
      value: 'pack',
      label: tp('purchasing.bill.unitPack', { pack: line.pack.name, size: line.pack.size }),
    },
  ];
}

/** An ordered line's count: "3 Pak (30 pcs)" when ordered in packs, else "30 pcs". */
export function orderedQtyText(line: Pick<OrderLineRow, 'qty' | 'inPack'>): string {
  return line.inPack === null
    ? tp('purchasing.order.qty', { qty: line.qty })
    : tp('purchasing.order.packQty', {
        packs: line.qty / line.inPack.size,
        pack: line.inPack.name,
        qty: line.qty,
      });
}

export function setQty(draft: OrderDraft, itemId: string, qty: number): OrderDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) =>
      line.itemId === itemId ? { ...line, qty: clampQty(qty, line) } : line,
    ),
  };
}

export function removeLine(draft: OrderDraft, itemId: string): OrderDraft {
  return { ...draft, lines: draft.lines.filter((line) => line.itemId !== itemId) };
}

/** Ready to save: a supplier and at least one part. */
export function canSave(draft: OrderDraft): boolean {
  return draft.supplierId !== null && draft.lines.length > 0;
}

/** What the order still lacks before it can be saved, or null when it has both. */
export function orderMissing(draft: OrderDraft): PurchasingKey | null {
  if (draft.supplierId === null && draft.lines.length === 0) return 'purchasing.form.pickFirst';
  if (draft.supplierId === null) return 'purchasing.form.supplierFirst';
  return draft.lines.length === 0 ? 'purchasing.form.partsFirst' : null;
}

/** Whether the form holds anything a back press would lose. */
export function draftChanged(draft: OrderDraft, from: OrderDraft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(from);
}

/** The command input for this draft: new (`draftOrder`) or a change to one (`editOrder`). */
export function orderInput(draft: OrderDraft, place: boolean) {
  return {
    supplierId: draft.supplierId ?? '',
    note: draft.note.trim() === '' ? null : draft.note.trim(),
    lines: draft.lines.map((line) => ({
      itemId: line.itemId,
      qty: linePieces(line),
      inPack: line.inPacks ? line.pack : null,
    })),
    place,
  };
}

// ── receiving ──────────────────────────────────────────────────────────────────────────────────

/** What arrived, per part, as the receive form opens: what is still to come on each line. */
export function receiveStart(order: OrderDetailRow): Readonly<Record<string, number>> {
  return Object.fromEntries(order.lines.map((line) => [line.itemId, stillToCome(line)]));
}

/**
 * The receive command's input. `prices` holds what was typed per part (digits); a part left blank,
 * or one that did not come, carries no price.
 */
export function receiveInput(
  orderId: string,
  /** The order's parts, and those the person added that were never ordered. */
  goods: readonly Pick<OrderLineRow, 'itemId'>[],
  counts: Readonly<Record<string, number>>,
  note: string,
  prices: Readonly<Record<string, string>> = {},
) {
  return {
    orderId,
    lines: goods.map((line) => {
      const qty = counts[line.itemId] ?? 0;
      const unitCost = qty > 0 ? parseRupiah(prices[line.itemId] ?? '', MAX_UNIT_COST) : null;
      return { itemId: line.itemId, qty, unitCost };
    }),
    note: note.trim() === '' ? null : note.trim(),
  };
}

interface PricedLine {
  readonly qty: number;
  readonly unitCost: number | null;
  /** What all its pieces cost, when a bill's ongkir does not split into whole rupiah a piece. */
  readonly totalCost?: number | null;
}

/** What a priced line cost in all: its exact total, or its price a piece times its pieces. */
export function lineCost(line: PricedLine & { readonly unitCost: number }): number {
  return line.totalCost ?? line.qty * line.unitCost;
}

/** The total of the prices typed, for the lines that have one; null when none has. */
export function pricedTotal(lines: readonly PricedLine[]): number | null {
  const priced = lines.filter((line) => line.unitCost !== null);
  return priced.length === 0
    ? null
    : priced.reduce((sum, line) => sum + lineCost({ ...line, unitCost: line.unitCost! }), 0);
}

/** How many delivered pieces still have no buy price, counted as each row reads ("2 barang"). */
export function unpricedCount(
  lines: readonly { readonly qty: number; readonly unitCost: number | null }[],
): number {
  return lines.reduce((sum, line) => sum + (line.unitCost === null ? line.qty : 0), 0);
}

export function receivedTotal(counts: Readonly<Record<string, number>>): number {
  return Object.values(counts).reduce((sum, qty) => sum + qty, 0);
}

// ── what an order offers ───────────────────────────────────────────────────────────────────────

export type OrderAction = 'place' | 'edit' | 'receive' | 'send' | 'cancel';

/**
 * What a buyer can do with an order at its stage, the main step first: finish a draft and place
 * it; receive what is still to come on a placed one, and send it to the supplier. A cancel closes
 * a draft or whatever has not arrived. Done orders offer nothing.
 */
export function orderActions(stage: OrderStage): readonly OrderAction[] {
  switch (stage) {
    case 'draft':
      return ['place', 'edit', 'cancel'];
    case 'ordered':
    case 'partial':
      return ['receive', 'send', 'cancel'];
    case 'received':
    case 'over':
    case 'cancelled':
      return [];
  }
}

/**
 * What this person is offered on an order: receiving for whoever counts deliveries in, the rest for
 * whoever buys. The rules judge each again.
 */
export function offeredOrderActions(
  stage: OrderStage,
  who: { hasPermission(permissionId: string): boolean },
): readonly OrderAction[] {
  const buys = buysParts(who);
  const receives = who.hasPermission(INVENTORY_PERMISSION.receive);
  return orderActions(stage).filter((action) => (action === 'receive' ? receives : buys));
}

/**
 * Whether an order's lines say how many came ("1 dari 4"): once anything has arrived, and still
 * after a delivery was voided ("0 dari 2"), so the line reads the same as before it came.
 */
export function showsReceived(order: Pick<OrderDetailRow, 'stage' | 'receipts'>): boolean {
  if (order.stage === 'draft') return false;
  return order.stage !== 'ordered' || order.receipts.length > 0;
}

/** How a stage reads as a chip: its tone and icon. */
export const STAGE_CHIP: Readonly<
  Record<
    OrderStage,
    {
      readonly tone: 'neutral' | 'warning' | 'success' | 'danger';
      readonly icon: 'pending' | 'check' | 'warning' | 'remove' | 'edit';
    }
  >
> = {
  draft: { tone: 'neutral', icon: 'edit' },
  ordered: { tone: 'neutral', icon: 'pending' },
  partial: { tone: 'warning', icon: 'pending' },
  received: { tone: 'success', icon: 'check' },
  over: { tone: 'warning', icon: 'warning' },
  cancelled: { tone: 'neutral', icon: 'remove' },
};

/** An order's chip on lists and its page: its stage, or how long it has not come once overdue. */
export function orderChip(row: Pick<OrderRow, 'stage' | 'overdueDays'>): {
  readonly label: string;
} & (typeof STAGE_CHIP)[OrderStage] {
  return row.overdueDays === null
    ? { label: tp(`purchasing.stage.${row.stage}`), ...STAGE_CHIP[row.stage] }
    : {
        label: tp('purchasing.stage.overdue', { count: row.overdueDays }),
        tone: 'danger',
        icon: 'warning',
      };
}

/**
 * What a line's count says under it while receiving: what was ordered and has come, or, once the
 * count goes past what was ordered, by how much, so the buyer sees it before saving.
 */
/**
 * The lines a receive asks about: those still owed, or already counted (a nota can fill one that
 * came over). Lines that came in full read as one muted line, not as a stepper waiting at 0.
 */
export function receiveLines<L extends Pick<OrderLineRow, 'itemId' | 'name' | 'qty' | 'received'>>(
  lines: readonly L[],
  counts: Readonly<Record<string, number>>,
): { readonly shown: readonly L[]; readonly complete: string | null } {
  const shown = lines.filter(
    (line) => isUnordered(line) || line.received < line.qty || (counts[line.itemId] ?? 0) > 0,
  );
  const done = lines.filter((line) => !shown.includes(line));
  return {
    shown,
    complete:
      done.length === 0
        ? null
        : tp('purchasing.receive.complete', { names: done.map((line) => line.name).join(', ') }),
  };
}

/** Whether a count brings a part to twice what was ordered or more: more likely a slip than extras. */
export const farOverOrdered = (
  line: Pick<OrderLineRow, 'qty' | 'received' | 'returned'>,
  count: number,
): boolean => count > 0 && line.qty > 0 && line.received - line.returned + count >= line.qty * 2;

export function receiveHint(
  line: Pick<OrderLineRow, 'qty' | 'received'> & { readonly inPack?: ItemPack | null },
  count: number,
): string {
  if (isUnordered(line)) return tp('purchasing.order.unordered');
  const extra = line.received + count - line.qty;
  if (extra > 0) return tp('purchasing.receive.over', { extra });
  // Ordered in packs, the count still arrives in pieces: both are named.
  const qty =
    line.inPack == null
      ? String(line.qty)
      : tp('purchasing.order.packQty', {
          packs: line.qty / line.inPack.size,
          pack: line.inPack.name,
          qty: line.qty,
        });
  return line.received === 0
    ? tp('purchasing.receive.ordered', { qty })
    : tp('purchasing.receive.orderedSoFar', { qty, received: line.received });
}

/** One event in an order's history, as phone and PC draw it (`Timeline`). */
export interface OrderHistoryEntry {
  readonly key: string;
  readonly title: string;
  readonly meta: string;
  readonly detail?: string;
  /** "Dibatalkan" after a delivery an owner voided since. */
  readonly badge?: string;
  /** The void itself, its dot in red. */
  readonly tone?: 'danger';
}

/**
 * An order's deliveries, newest first, the same on phone and PC: each with a short title
 * ("Diterima: 7 barang"), when and by whom, then each part on its own line and the note. A
 * voided delivery keeps its entry, marked "Dibatalkan", and the void is an entry of its own at the
 * time it was made ("Penerimaan dibatalkan", who, and why). A part that was never ordered says so
 * on its line, under who brought it in.
 */
export function orderHistory(
  order: Pick<OrderDetailRow, 'lines' | 'receipts'>,
): readonly OrderHistoryEntry[] {
  const ordered = new Set(order.lines.map((line) => line.itemId));
  const meta = (at: number, name: string | null): string =>
    [formatDayTime(at), name].filter((part): part is string => part !== null).join(' · ');
  const entries: (OrderHistoryEntry & { readonly at: number })[] = [];
  for (const receipt of order.receipts) {
    entries.push({
      at: receipt.at,
      key: receipt.id,
      title: tp('purchasing.order.receiptTitle', { count: receiptCount(receipt) }),
      meta: meta(receipt.at, receipt.userName),
      detail: [
        ...receipt.lines.map((line) =>
          tp(
            ordered.has(line.itemId)
              ? 'purchasing.order.receiptLine'
              : 'purchasing.order.receiptLineUnordered',
            { name: line.name, qty: line.qty },
          ),
        ),
        ...(receipt.note === null ? [] : [receipt.note]),
      ].join('\n'),
      ...(receipt.voidedAt === null ? {} : { badge: tp('purchasing.order.voidedBadge') }),
    });
    if (receipt.voidedAt !== null) {
      entries.push({
        at: receipt.voidedAt,
        key: `${receipt.id}:void`,
        title: tp('purchasing.order.receiptVoidedTitle'),
        meta: meta(receipt.voidedAt, receipt.voidedByName),
        ...(receipt.voidReason === null
          ? {}
          : { detail: tp('purchasing.order.voidReason', { reason: receipt.voidReason }) }),
        tone: 'danger',
      });
    }
  }
  return entries.sort((a, b) => b.at - a.at);
}

/**
 * The deliveries "Batalkan penerimaan" lists, newest first: each that still stands, and none for
 * whoever may not void one. One whose parts have
 * partly left stock is here too, so its page says why it cannot be voided (`useVoidReceipt`).
 */
export function standingReceipts(
  order: Pick<OrderDetailRow, 'receipts'>,
  who: { hasPermission(permissionId: string): boolean },
): readonly ReceiptRow[] {
  if (!who.hasPermission(INVENTORY_PERMISSION.voidReceipt)) return [];
  return order.receipts.filter((receipt) => receipt.voidedAt === null);
}

/** How many pieces a delivery brought. */
export function receiptCount(receipt: Pick<ReceiptRow, 'lines'>): number {
  return receipt.lines.reduce((sum, line) => sum + line.qty, 0);
}

/** When a delivery came, never split between the date and the time ("21/07/2026 03.01"). */
export function receiptWhen(receipt: Pick<ReceiptRow, 'at'>): string {
  return formatDayTime(receipt.at).replaceAll(' ', '\u00a0');
}

/** What a delivery brought, as a choice of it names it under its time: "LCD Redmi Note 10 × 2". */
export function receiptItemsLine(receipt: {
  readonly lines: readonly { readonly name: string; readonly qty: number }[];
}): string {
  return receipt.lines
    .map((line) => tp('purchasing.order.receiptLine', { name: line.name, qty: line.qty }))
    .join(', ');
}

/**
 * A delivery as the choice of which to void names it, when more than one can be: when it came and
 * its size ("21/07/2026 03.01 · 2 barang"), each fact kept on one line.
 */
export function receiptChoiceLabel(receipt: Pick<ReceiptRow, 'at' | 'lines' | 'userName'>): string {
  return wholeParts([
    tp('purchasing.receiptVoid.choice', {
      when: receiptWhen(receipt),
      count: receiptCount(receipt),
    }),
    receipt.userName,
  ]);
}

/** Suppliers as a form offers them: the name, and the number orders go to. */
export function supplierOptions(rows: readonly SupplierRow[]): readonly PickOption[] {
  return rows.map((row) => ({
    id: row.id,
    title: row.name,
    detail: row.phone === null ? null : formatPhone(row.phone),
  }));
}
