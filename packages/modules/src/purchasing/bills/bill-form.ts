// What the bill form holds, on the phone and the PC alike: the same lines and prices, the same
// payment terms, the same checks before saving and the same input to the commands. Pure.
import { formatDay, formatDayInText, formatMoney, keepCodeWhole } from '@bolusi/i18n';
import { storeClock, storeDayBounds, storeTime } from '@bolusi/schemas';

import { groupedRupiah, parseRupiah } from '../../shared/rupiah.js';
import {
  MAX_BILL_CHARGES,
  MAX_LINE_PIECES,
  MAX_LINE_QTY,
  MAX_ORDER_LINES,
  MAX_UNIT_PRICE,
} from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import type { OrderDetailRow, OrderFilter, ReceiptCostRow } from '../queries.js';
import type { ItemPack } from '../../inventory/item-pack.js';
import { billLineCheck, billTotal, type BillDetailRow, type BillLineRow } from './queries.js';
import { paperDate } from '../../screen-kit/paper-dates.js';

/**
 * Belanja's lists: the running orders, the done ones, the bills (for whoever reads them), returns
 * and (for whoever orders) the suppliers.
 */
export type BelanjaTab = OrderFilter | 'bills' | 'returns' | 'suppliers';

export interface BillDraftLine {
  readonly itemId: string;
  readonly name: string;
  /** In `pack`s when `inPacks`, else in pieces. */
  readonly qty: number;
  /** The price of one of `qty` as typed ("350.000"): a piece, or a pack. */
  readonly price: string;
  /** The part's "Satuan beli" (or the one the bill was written in); null when it has none. */
  readonly pack: ItemPack | null;
  /** Whether `qty` and `price` count `pack`s. */
  readonly inPacks: boolean;
}

/** The pieces a draft line brings. */
export const draftPieces = (line: Pick<BillDraftLine, 'qty' | 'pack' | 'inPacks'>): number =>
  line.qty * (line.inPacks && line.pack !== null ? line.pack.size : 1);

/** Days to pay after the nota's date, as suppliers give them; 0 is paid at once. */
export const BILL_TERMS = [0, 14, 30] as const;
export type BillTerm = (typeof BILL_TERMS)[number] | 'other';

/** The nota's date: today, yesterday, or one typed as dd/mm/yyyy. */
export type BilledDay = 'today' | 'yesterday' | 'other';

export interface BillDraft {
  readonly supplierId: string | null;
  /** The order it bills; its supplier is the bill's. */
  readonly orderId: string | null;
  readonly orderNumber: string | null;
  readonly supplierRef: string;
  readonly billedDay: BilledDay;
  /** The typed date when `billedDay` is `other`. */
  readonly billedText: string;
  readonly term: BillTerm;
  /** Days typed when `term` is `other`. */
  readonly termDays: string;
  readonly charges: string;
  /** The discount taken off the whole nota, as typed. */
  readonly discount: string;
  readonly note: string;
  readonly lines: readonly BillDraftLine[];
}

export const EMPTY_BILL: BillDraft = {
  supplierId: null,
  orderId: null,
  orderNumber: null,
  supplierRef: '',
  billedDay: 'today',
  billedText: '',
  term: 0,
  termDays: '',
  charges: '',
  discount: '',
  note: '',
  lines: [],
};

const DAY_MS = 86_400_000;

/** The start of `ms`'s day on the store's clock, which is how a bill's days are recorded. */
export function startOfDay(ms: number): number {
  return storeDayBounds(ms).start;
}

/** `days` after a day's start: the store keeps WIT, which has no clock change. */
function addDays(day: number, days: number): number {
  return storeDayBounds(day).start + days * DAY_MS;
}

/** "20/11/2026" as typed, to the start of that day; null when it is not a real date. */
export function parseDay(text: string): number | null {
  const match = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\s*$/.exec(text);
  if (match === null) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const at = storeTime(year, month, day);
  const clock = storeClock(at);
  if (clock.year !== year || clock.month !== month || clock.day !== day) return null;
  return year < 2020 || year > 2099 ? null : at;
}

/** The nota's date the draft says, or null while a typed one is not a date. */
export function billedOnOf(draft: BillDraft, now: number): number | null {
  switch (draft.billedDay) {
    case 'today':
      return startOfDay(now);
    case 'yesterday':
      return addDays(startOfDay(now), -1);
    case 'other':
      return parseDay(draft.billedText);
  }
}

const MAX_TERM_DAYS = 365;

/** The days to pay the draft says, or null while typed ones are missing or past a year. */
export function termDaysOf(draft: BillDraft): number | null {
  if (draft.term !== 'other') return draft.term;
  const digits = draft.termDays.replace(/\D/g, '');
  if (digits === '') return null;
  const days = Number(digits);
  return days >= 1 && days <= MAX_TERM_DAYS ? days : null;
}

/** When it must be paid: null with no terms, or while the date or the days are not complete. */
export function dueOnOf(draft: BillDraft, now: number): number | null {
  const billedOn = billedOnOf(draft, now);
  const days = termDaysOf(draft);
  if (billedOn === null || days === null || days === 0) return null;
  return addDays(billedOn, days);
}

/**
 * A bill opened against an order: its supplier, and each part at what arrived, or was ordered. A
 * part every delivery priced alike at receiving starts at that price; any other starts empty.
 */
export function billDraftFromOrder(
  order: OrderDetailRow,
  costs: readonly Pick<ReceiptCostRow, 'itemId' | 'unitCost'>[] = [],
  /** Each part's "Satuan beli", so a line can switch to packs. */
  packs: ReadonlyMap<string, ItemPack> = new Map(),
): BillDraft {
  const typedPrice = (itemId: string): string => {
    const prices = new Set(costs.filter((cost) => cost.itemId === itemId).map((c) => c.unitCost));
    const [only] = prices;
    return prices.size === 1 && only != null ? groupedRupiah(String(only)) : '';
  };
  return {
    ...EMPTY_BILL,
    supplierId: order.supplierId,
    orderId: order.id,
    orderNumber: order.orderNumber,
    lines: order.lines.map((line) => {
      const pieces = line.received > 0 ? line.received : line.qty;
      const current = packs.get(line.itemId) ?? null;
      // A pack the part has since changed from would count the nota's packs at the old size: the
      // line starts in pieces, offering the part's pack as it is now.
      const ordered =
        line.inPack !== null && (current === null || current.size === line.inPack.size)
          ? line.inPack
          : null;
      const pack = ordered ?? current;
      // Ordered in packs, and whole packs came: the nota likely counts them the same way.
      if (ordered !== null && pieces % ordered.size === 0) {
        const piece = parseRupiah(typedPrice(line.itemId), MAX_UNIT_PRICE);
        const packPrice = piece === null ? null : piece * ordered.size;
        return {
          itemId: line.itemId,
          name: line.name,
          qty: pieces / ordered.size,
          price:
            packPrice === null || packPrice > MAX_UNIT_PRICE
              ? ''
              : groupedRupiah(String(packPrice)),
          pack: ordered,
          inPacks: true,
        };
      }
      return {
        itemId: line.itemId,
        name: line.name,
        qty: pieces,
        price: typedPrice(line.itemId),
        pack,
        inPacks: false,
      };
    }),
  };
}

/** A bill as the form opens it to correct. */
export function billDraftOf(bill: BillDetailRow, now: number): BillDraft {
  const today = startOfDay(now);
  const days =
    bill.dueOn === null ? 0 : Math.round((startOfDay(bill.dueOn) - bill.billedOn) / DAY_MS);
  const term: BillTerm = (BILL_TERMS as readonly number[]).includes(days)
    ? (days as BillTerm)
    : 'other';
  const billedDay: BilledDay =
    bill.billedOn === today
      ? 'today'
      : bill.billedOn === addDays(today, -1)
        ? 'yesterday'
        : 'other';
  return {
    supplierId: bill.supplierId,
    orderId: bill.orderId,
    orderNumber: bill.orderNumber,
    supplierRef: bill.supplierRef ?? '',
    billedDay,
    billedText: billedDay === 'other' ? paperDate(bill.billedOn) : '',
    term,
    termDays: term === 'other' ? String(days) : '',
    charges: bill.charges === 0 ? '' : groupedRupiah(String(bill.charges)),
    discount: bill.discount === 0 ? '' : groupedRupiah(String(bill.discount)),
    note: bill.note ?? '',
    lines: bill.lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      qty: line.qty,
      price: groupedRupiah(String(line.unitPrice)),
      pack: line.pack ?? line.itemPack,
      inPacks: line.pack !== null,
    })),
  };
}

/** A line's count within what a bill holds: MAX_LINE_QTY of its unit, MAX_LINE_PIECES pieces. */
const clampQty = (qty: number, line: Pick<BillDraftLine, 'pack' | 'inPacks'>): number =>
  Math.min(
    line.inPacks && line.pack !== null
      ? Math.min(MAX_LINE_QTY, Math.floor(MAX_LINE_PIECES / line.pack.size))
      : MAX_LINE_QTY,
    Math.max(1, Math.round(qty)),
  );

/** A part added; one already on the bill gets one more instead of a second line. */
export function addBillLine(
  draft: BillDraft,
  item: { readonly id: string; readonly name: string; readonly pack: ItemPack | null },
): BillDraft {
  const at = draft.lines.findIndex((line) => line.itemId === item.id);
  if (at >= 0) return setBillLine(draft, item.id, { qty: draft.lines[at]!.qty + 1 });
  if (draft.lines.length >= MAX_ORDER_LINES) return draft;
  // A part the supplier sells in packs is billed in packs unless switched.
  return {
    ...draft,
    lines: [
      ...draft.lines,
      {
        itemId: item.id,
        name: item.name,
        qty: 1,
        price: '',
        pack: item.pack,
        inPacks: item.pack !== null,
      },
    ],
  };
}

/**
 * The line switched between pieces and packs. The count and the price follow, so the line still
 * says the same pieces and the same amount when they divide evenly; otherwise the price is cleared
 * to be typed again.
 */
export function setBillLineUnit(draft: BillDraft, itemId: string, inPacks: boolean): BillDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) => {
      if (line.itemId !== itemId || line.pack === null || line.inPacks === inPacks) return line;
      const { size } = line.pack;
      const price = linePrice(line);
      if (inPacks) {
        const qty = Math.max(1, Math.round(line.qty / size));
        return {
          ...line,
          inPacks,
          qty,
          price:
            price === null || qty * size !== line.qty ? '' : groupedRupiah(String(price * size)),
        };
      }
      // More pieces than a line of pieces holds stays in packs, never cut short.
      if (line.qty * size > MAX_LINE_QTY) return line;
      const qty = line.qty * size;
      return {
        ...line,
        inPacks,
        qty,
        price: price === null || price % size !== 0 ? '' : groupedRupiah(String(price / size)),
      };
    }),
  };
}

export function setBillLine(
  draft: BillDraft,
  itemId: string,
  change: { readonly qty?: number; readonly price?: string },
): BillDraft {
  return {
    ...draft,
    lines: draft.lines.map((line) =>
      line.itemId !== itemId
        ? line
        : {
            ...line,
            ...(change.qty === undefined ? {} : { qty: clampQty(change.qty, line) }),
            ...(change.price === undefined ? {} : { price: change.price }),
          },
    ),
  };
}

export function removeBillLine(draft: BillDraft, itemId: string): BillDraft {
  return { ...draft, lines: draft.lines.filter((line) => line.itemId !== itemId) };
}

/** A line's price per piece, or null while it is not typed. 0 is a part given free. */
export const linePrice = (line: Pick<BillDraftLine, 'price'>): number | null =>
  parseRupiah(line.price, MAX_UNIT_PRICE);

export const chargesOf = (draft: Pick<BillDraft, 'charges'>): number =>
  parseRupiah(draft.charges, MAX_BILL_CHARGES) ?? 0;

export const discountOf = (draft: Pick<BillDraft, 'discount'>): number =>
  parseRupiah(draft.discount, MAX_BILL_CHARGES) ?? 0;

/** What the priced lines come to, before charges and the discount. */
export function draftParts(draft: Pick<BillDraft, 'lines'>): number {
  return billTotal(
    draft.lines.map((line) => ({ qty: line.qty, unitPrice: linePrice(line) ?? 0 })),
    0,
  );
}

/**
 * The total so far: every priced line and the charges, less the discount. Never below nothing: a
 * discount typed before its parts is asked about by `billGap`, not shown as money owed back.
 */
export function draftTotal(draft: BillDraft): number {
  return Math.max(0, draftParts(draft) + chargesOf(draft) - discountOf(draft));
}

/** What the draft still needs before it can be saved, first thing first; null when complete. */
export function billGap(draft: BillDraft, now: number): PurchasingKey | null {
  if (draft.supplierId === null) return 'purchasing.bill.gap.supplier';
  if (draft.lines.length === 0) return 'purchasing.bill.gap.lines';
  if (draft.lines.some((line) => linePrice(line) === null)) return 'purchasing.bill.gap.price';
  if (discountOf(draft) > draftParts(draft)) return 'purchasing.bill.gap.discount';
  if (billedOnOf(draft, now) === null) return 'purchasing.bill.gap.date';
  if (termDaysOf(draft) === null) return 'purchasing.bill.gap.days';
  return null;
}

/** The command input for a complete draft (`recordBill`, or `editBill` with the bill's id). */
export function billInput(draft: BillDraft, now: number) {
  const trimmed = (text: string) => (text.trim() === '' ? null : text.trim());
  return {
    supplierId: draft.supplierId ?? '',
    orderId: draft.orderId,
    supplierRef: trimmed(draft.supplierRef),
    billedOn: billedOnOf(draft, now) ?? startOfDay(now),
    dueOn: dueOnOf(draft, now),
    charges: chargesOf(draft),
    discount: discountOf(draft),
    note: trimmed(draft.note),
    lines: draft.lines.map((line) => ({
      itemId: line.itemId,
      qty: line.qty,
      unitPrice: linePrice(line) ?? 0,
      pack: line.inPacks ? line.pack : null,
    })),
  };
}

/** Whether the form holds anything a back press would lose. */
export function billDraftChanged(draft: BillDraft, from: BillDraft): boolean {
  return JSON.stringify(draft) !== JSON.stringify(from);
}

// ── reading a bill ─────────────────────────────────────────────────────────────────────────────

/** "Jatuh tempo 04/12/2026", or "Tanpa tempo". */
export function dueText(bill: { readonly dueOn: number | null }): string {
  return bill.dueOn === null
    ? tp('purchasing.bill.noDue')
    : tp('purchasing.bill.due', { date: formatDayInText(bill.dueOn) });
}

/**
 * "Nota INV-889 · 20/11/2026": the supplier's number when it has one, kept whole on screen, and the
 * nota's date.
 */
export function notaText(bill: {
  readonly supplierRef: string | null;
  readonly billedOn: number;
}): string {
  const date = formatDay(bill.billedOn);
  return bill.supplierRef === null
    ? tp('purchasing.bill.notaDate', { date })
    : tp('purchasing.bill.nota', { ref: keepCodeWhole(bill.supplierRef), date });
}

/** What a billed part needs checked against its order, or null when it matches. */
export function billLineHint(
  line: Pick<BillLineRow, 'pieces' | 'ordered' | 'received' | 'billedElsewhere'>,
): string | null {
  const check = billLineCheck(line);
  if (check === null) return null;
  return check.kind === 'notOrdered'
    ? tp('purchasing.bill.notOrdered')
    : tp('purchasing.bill.notArrived', { count: check.count });
}

/** What the bill as a whole needs checked: parts not arrived, not ordered, or both; null when none. */
export function billCheckKey(
  lines: readonly Pick<BillLineRow, 'pieces' | 'ordered' | 'received' | 'billedElsewhere'>[],
): PurchasingKey | null {
  const kinds = new Set(
    lines.map((line) => billLineCheck(line)?.kind).filter((k) => k !== undefined),
  );
  if (kinds.size === 0) return null;
  if (kinds.size > 1) return 'purchasing.bill.checkBoth';
  return kinds.has('notOrdered') ? 'purchasing.bill.checkOrdered' : 'purchasing.bill.checkArrived';
}

// ── a line written in packs ────────────────────────────────────────────────────────────────────

export type BillLineUnit = 'piece' | 'pack';

/** "Satuan" or "Pak isi 10": the line's choice, offered only for a part with a pack. */
export function billLineUnits(
  line: Pick<BillDraftLine, 'pack'>,
): readonly { readonly value: BillLineUnit; readonly label: string }[] {
  if (line.pack === null) return [];
  return [
    { value: 'piece', label: tp('purchasing.bill.unitPiece') },
    {
      value: 'pack',
      label: tp('purchasing.bill.unitPack', { pack: line.pack.name, size: line.pack.size }),
    },
  ];
}

/** "Harga satuan", or "Harga per Pak" while the line counts packs. */
export function billLinePriceLabel(line: Pick<BillDraftLine, 'pack' | 'inPacks'>): string {
  return line.inPacks && line.pack !== null
    ? tp('purchasing.bill.packPrice', { pack: line.pack.name })
    : tp('purchasing.bill.price');
}

/** "Jumlah", or "Jumlah Pak" while the line counts packs. */
export function billLineQtyLabel(line: Pick<BillDraftLine, 'pack' | 'inPacks'>): string {
  return line.inPacks && line.pack !== null
    ? tp('purchasing.bill.packQty', { pack: line.pack.name })
    : tp('purchasing.form.qty');
}

/** "2 Pak = 20 satuan" while the line counts packs; null in pieces. */
export function billLinePiecesText(
  line: Pick<BillDraftLine, 'qty' | 'pack' | 'inPacks'>,
): string | null {
  if (!line.inPacks || line.pack === null) return null;
  return tp('purchasing.bill.packPieces', {
    qty: line.qty,
    pack: line.pack.name,
    pieces: draftPieces(line),
  });
}

/** A recorded line's count and price: "2 Pak × Rp 100.000 · 20 satuan", or "3 × Rp 15.000". */
export function billLineText(
  line: Pick<BillLineRow, 'qty' | 'unitPrice' | 'pack' | 'pieces'>,
): string {
  return line.pack === null
    ? tp('purchasing.bill.linePrice', { qty: line.qty, price: formatMoney(line.unitPrice) })
    : tp('purchasing.bill.linePacked', {
        qty: line.qty,
        pack: line.pack.name,
        price: formatMoney(line.unitPrice),
        pieces: line.pieces,
      });
}
