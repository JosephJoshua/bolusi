// A sale's receipt (product-scope.md, "POS: selling goods", receipts): the same sale as a thermal
// receipt and as a WhatsApp message, built from what was recorded, so a reprint is the receipt the
// customer got.
import { toPrinterAscii, type PrintHeader, type ReceiptDocument } from '@bolusi/core';
import { formatMoney, formatNumber } from '@bolusi/i18n';

import { bonDueAt } from './bon-due.js';
import { RETURN_DAYS } from './constants.js';
import { tsales } from './i18n.js';
import { paketsSaving, type SalePaket } from './paket.js';
import { paketLabel } from './paket-copy.js';
import { warrantyEnds } from './returns.js';
import { paperDate, paperDateTime } from '../screen-kit/paper-dates.js';

/** A payment as the receipt names it. */
export interface ReceiptPayment {
  /** The method's name, e.g. "Tunai" or "QRIS BCA". */
  readonly method: string;
  readonly amount: number;
  /** Cash handed over, when more than the amount: the change is the difference. */
  readonly tendered: number | null;
}

export interface ReceiptSale {
  readonly saleNumber: string;
  readonly soldAt: number;
  readonly sellerName: string | null;
  readonly customerName: string | null;
  readonly lines: readonly {
    readonly name: string;
    readonly qty: number;
    readonly unitPrice: number;
    /** "Jasa": work, not a piece to take home. */
    readonly service: boolean;
    /** Its warranty in days from the sale; 0 for none. */
    readonly warrantyDays: number;
    /** Pieces of it brought back since. */
    readonly returned: number;
  }[];
  /** What the customer paid: the lines less the discount, with its rounding. */
  readonly total: number;
  /** Taken off the whole sale; 0 when none. */
  readonly discount: number;
  /** "Pembulatan" of a sale paid all in cash; 0 when none. */
  readonly rounding: number;
  /** "Paket": the pakets its lines made up, each saving already off the total. */
  readonly pakets: readonly Pick<SalePaket, 'name' | 'count' | 'saving'>[];
  /** Why, for the store's own record; the customer's receipt leaves it off. */
  readonly discountReason: string | null;
  /** Left owing on bon when it was rung up; 0 when paid in full. */
  readonly bon: number;
  /** Owed beyond its bon: a payment made at the sale was cancelled since. 0 when none. */
  readonly unpaid: number;
  /** When what it left owing falls due ("Jatuh tempo"); null when nothing does. */
  readonly dueAt: number | null;
  readonly payments: readonly ReceiptPayment[];
  /** What the buyer had left in their deposit ("Titipan") after the sale; null unless it paid. */
  readonly depositLeft: number | null;
  /** What happened to it after the counter; null while nothing did. */
  readonly since: SaleSince | null;
  /** The buyer's money the store still has to hand back (a return, a cancel, a QR paid twice). */
  readonly toGiveBack: number;
}

/** A payment or refund recorded on a sale after it was rung up. */
export interface SinceMoney {
  readonly at: number;
  readonly method: string;
  readonly amount: number;
}

/** Returns, bon payments, refunds and a cancel since the sale: its receipt proves them too. */
export interface SaleSince {
  readonly cancelledAt: number | null;
  /** What its returns took off its total. */
  readonly returnedAmount: number;
  /** Taken off the bill besides its returns. */
  readonly reducedAmount: number;
  readonly bonPaid: readonly SinceMoney[];
  readonly refunds: readonly (SinceMoney & {
    /** Not money out: the worth of goods brought back, paying what replaced them. */
    readonly moved: boolean;
  })[];
  /** Still owed on it now. */
  readonly left: number;
}

/** A payment record on a sale, as Kas keeps it. */
export interface SalePaymentRecord {
  readonly kind: string;
  readonly createdAt: number;
  readonly voidedAt: number | null;
}

/**
 * A sale's payments that still count, split into those made at the sale and those that paid its
 * bon off later. The sale's own were recorded up to its settle; a later one comes after it. A sale
 * never settled has only its own.
 */
export function splitSalePayments<T extends SalePaymentRecord>(
  entries: readonly T[],
  settledAt: number | null,
): { readonly atSale: T[]; readonly later: T[] } {
  const counted = entries.filter(
    (entry) => entry.kind === 'payment_received' && entry.voidedAt === null,
  );
  const atSale = (entry: T): boolean => settledAt === null || entry.createdAt <= settledAt;
  return {
    atSale: counted.filter(atSale),
    later: counted.filter((entry) => !atSale(entry)).sort((a, b) => a.createdAt - b.createdAt),
  };
}

/** Cash handed back over all the cash lines. */
export function receiptChange(sale: Pick<ReceiptSale, 'payments'>): number {
  return sale.payments.reduce(
    (sum, payment) =>
      sum + (payment.tendered === null ? 0 : Math.max(0, payment.tendered - payment.amount)),
    0,
  );
}

/** What a sale owes: on its receipt, as it left the counter, and now. */
export interface SaleOwing {
  /** Owed on it now, whether it was left on bon or a payment of it was cancelled since. */
  readonly left: number;
  /** Paid beyond what it is worth now and not handed back yet. */
  readonly toGiveBack: number;
  readonly leftDueAt: number | null;
  /** `ReceiptSale.unpaid` and `ReceiptSale.dueAt`. */
  readonly unpaid: number;
  readonly dueAt: number | null;
}

/**
 * `payments` are the ones made at the sale that still count, `balance` what its money document owes
 * now, `bonDays` the buyer's (null for nobody named, or unread). A bon paid off or lowered since
 * is still on the receipt, but nobody owes it.
 */
export function saleOwing(
  sale: Pick<ReceiptSale, 'total' | 'bon' | 'soldAt'>,
  payments: readonly Pick<ReceiptPayment, 'amount'>[],
  balance: number,
  bonDays: number | null,
): SaleOwing {
  const left = Math.max(0, balance);
  const paid = payments.reduce((sum, payment) => sum + payment.amount, 0);
  const unpaid = Math.max(0, Math.min(sale.total - paid - sale.bon, left));
  const due = (owed: number): number | null =>
    owed === 0 || bonDays === null ? null : bonDueAt(sale.soldAt, bonDays);
  return {
    left,
    toGiveBack: Math.max(0, -balance),
    leftDueAt: due(left),
    unpaid,
    dueAt: due(sale.bon + unpaid),
  };
}

/** "Kembalian", "Bon", "Belum dibayar" with when they fall due, and the deposit left after the payments, each only when there is some. */
function backRows(sale: ReceiptSale): { label: string; amount: string }[] {
  const change = receiptChange(sale);
  return [
    ...(change > 0 ? [{ label: tsales('sales.receipt.change'), amount: formatMoney(change) }] : []),
    ...(sale.bon > 0
      ? [{ label: tsales('sales.receipt.bon'), amount: formatMoney(sale.bon) }]
      : []),
    ...(sale.unpaid > 0
      ? [{ label: tsales('sales.receipt.unpaid'), amount: formatMoney(sale.unpaid) }]
      : []),
    ...(sale.dueAt === null
      ? []
      : [{ label: tsales('sales.receipt.dueAt'), amount: paperDate(sale.dueAt) }]),
    ...(sale.depositLeft === null
      ? []
      : [
          {
            label: tsales('sales.receipt.depositLeft'),
            amount: formatMoney(Math.max(0, sale.depositLeft)),
          },
        ]),
  ];
}

/** What happened since the sale, each only when it did, then what is still owed on a bon. */
function sinceRows(sale: ReceiptSale): { label: string; amount: string }[] {
  const { since } = sale;
  if (since === null) return [];
  const off = (label: string, amount: number): { label: string; amount: string }[] =>
    amount === 0 ? [] : [{ label, amount: `-${formatMoney(amount)}` }];
  return [
    ...off(tsales('sales.receipt.returned'), since.returnedAmount),
    ...off(tsales('sales.receipt.reduced'), since.reducedAmount),
    ...since.bonPaid.map((paid) => ({
      label: tsales('sales.receipt.bonPaid', { date: paperDate(paid.at), method: paid.method }),
      amount: formatMoney(paid.amount),
    })),
    ...since.refunds.map((refund) => ({
      label: refund.moved
        ? tsales('sales.exchange.moved')
        : tsales('sales.receipt.refunded', { date: paperDate(refund.at), method: refund.method }),
      amount: formatMoney(refund.amount),
    })),
    ...(sale.bon + sale.unpaid === 0 || since.cancelledAt !== null
      ? []
      : [{ label: tsales('sales.receipt.leftNow'), amount: formatMoney(since.left) }]),
  ];
}

/** "Belum dikembalikan", last: never let the paper say the buyer has money the store still holds. */
function toGiveBackRows(sale: ReceiptSale): { label: string; amount: string }[] {
  return sale.toGiveBack === 0
    ? []
    : [{ label: tsales('sales.receipt.toGiveBack'), amount: formatMoney(sale.toGiveBack) }];
}

/** Under a line: the pieces brought back, then the warranty of those still out. */
function lineNote(line: ReceiptSale['lines'][number], soldAt: number): string | null {
  const notes = [
    line.returned === 0 ? null : tsales('sales.receipt.returnedPieces', { count: line.returned }),
    line.returned >= line.qty ? null : warrantyLine(line, soldAt),
  ].filter((note) => note !== null);
  return notes.length === 0 ? null : notes.join('. ');
}

/** "Garansi sampai 26/01/2027": the last day a line's warranty holds; null for none. */
export function warrantyLine(
  line: { readonly warrantyDays: number },
  soldAt: number,
): string | null {
  return line.warrantyDays === 0
    ? null
    : tsales('sales.receipt.warranty', {
        date: paperDate(warrantyEnds(soldAt, line.warrantyDays)),
      });
}

function lineDetail(line: ReceiptSale['lines'][number]): string {
  return tsales('sales.receipt.lineDetail', { qty: line.qty, price: formatMoney(line.unitPrice) });
}

/**
 * "Subtotal", then each paket, "Diskon" and "Pembulatan" where the sale has them, before the total;
 * signs are plain ASCII for the printer.
 */
function discountRows(sale: ReceiptSale): { label: string; amount: string }[] {
  if (sale.discount === 0 && sale.rounding === 0 && sale.pakets.length === 0) return [];
  const subtotal = sale.total + paketsSaving(sale.pakets) + sale.discount - sale.rounding;
  return [
    { label: tsales('sales.receipt.subtotal'), amount: formatMoney(subtotal) },
    ...paketRows(sale.pakets),
    ...(sale.discount === 0
      ? []
      : [{ label: tsales('sales.receipt.discount'), amount: `-${formatMoney(sale.discount)}` }]),
    ...(sale.rounding === 0
      ? []
      : [
          {
            label: tsales('sales.receipt.rounding'),
            amount: `${sale.rounding < 0 ? '-' : '+'}${formatMoney(Math.abs(sale.rounding))}`,
          },
        ]),
  ];
}

/** "Jumlah barang": how many pieces the customer takes home, to count over the counter. */
function pieceRows(sale: Pick<ReceiptSale, 'lines'>): { label: string; amount: string }[] {
  const pieces = sale.lines.reduce((sum, line) => sum + (line.service ? 0 : line.qty), 0);
  return pieces === 0
    ? []
    : [{ label: tsales('sales.receipt.pieces'), amount: formatNumber(pieces) }];
}

/**
 * How long goods may come back, said while the sale stands, then the store's own closing text or a thanks.
 * `written` is what the medium can carry of a line: one it leaves empty is left out.
 */
function closingLines(
  receiptNote: string | null,
  stands: boolean,
  written = (line: string) => line,
): string[] {
  const own = (receiptNote ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => written(line).trim() !== '');
  return [
    ...(stands ? [tsales('sales.receipt.returnPolicy', { days: RETURN_DAYS })] : []),
    ...(own.length > 0 ? ['', ...own] : [tsales('sales.receipt.thanks')]),
  ];
}

export function receiptDocument(
  sale: ReceiptSale,
  header: PrintHeader,
  receiptNote: string | null,
): ReceiptDocument {
  const cancelledAt = sale.since?.cancelledAt ?? null;
  return {
    jobName: tsales('sales.receipt.jobName', { number: sale.saleNumber }),
    header,
    meta: [
      { label: tsales('sales.receipt.number'), value: sale.saleNumber },
      { label: tsales('sales.receipt.date'), value: paperDateTime(sale.soldAt) },
      ...(sale.sellerName === null
        ? []
        : [{ label: tsales('sales.receipt.seller'), value: sale.sellerName }]),
      ...(sale.customerName === null
        ? []
        : [{ label: tsales('sales.receipt.customer'), value: sale.customerName }]),
      ...(cancelledAt === null
        ? []
        : [{ label: tsales('sales.receipt.cancelled'), value: paperDateTime(cancelledAt) }]),
    ],
    items: sale.lines.map((line) => ({
      name: line.name,
      detail: lineDetail(line),
      amount: formatMoney(line.qty * line.unitPrice),
      note: lineNote(line, sale.soldAt) ?? undefined,
    })),
    totals: [
      ...pieceRows(sale),
      ...discountRows(sale),
      { label: tsales('sales.receipt.total'), amount: formatMoney(sale.total), strong: true },
      ...sale.payments.map((payment) => ({
        label: payment.method,
        amount: formatMoney(payment.tendered ?? payment.amount),
      })),
      ...backRows(sale),
      ...sinceRows(sale),
      ...toGiveBackRows(sale),
    ],
    footer: closingLines(receiptNote, cancelledAt === null, toPrinterAscii),
    barcode: sale.saleNumber,
  };
}

/** The receipt as a WhatsApp message to the customer. */
export function receiptMessage(
  sale: ReceiptSale,
  storeName: string,
  receiptNote: string | null,
): string {
  const cancelledAt = sale.since?.cancelledAt ?? null;
  return [
    ...(sale.customerName === null
      ? []
      : [tsales('sales.receipt.greeting', { name: sale.customerName })]),
    tsales('sales.receipt.messageTitle', { number: sale.saleNumber, store: storeName }),
    paperDateTime(sale.soldAt),
    ...(cancelledAt === null
      ? []
      : [`${tsales('sales.receipt.cancelled')}: ${paperDateTime(cancelledAt)}`]),
    '',
    ...sale.lines.flatMap((line) => {
      const note = lineNote(line, sale.soldAt);
      return [
        tsales('sales.receipt.messageLine', {
          name: line.name,
          detail: lineDetail(line),
          amount: formatMoney(line.qty * line.unitPrice),
        }),
        ...(note === null ? [] : [note]),
      ];
    }),
    '',
    ...[...pieceRows(sale), ...discountRows(sale)].map((row) => `${row.label}: ${row.amount}`),
    `${tsales('sales.receipt.total')}: ${formatMoney(sale.total)}`,
    ...sale.payments.map(
      (payment) => `${payment.method}: ${formatMoney(payment.tendered ?? payment.amount)}`,
    ),
    ...[...backRows(sale), ...sinceRows(sale), ...toGiveBackRows(sale)].map(
      (row) => `${row.label}: ${row.amount}`,
    ),
    '',
    ...closingLines(receiptNote, cancelledAt === null),
  ].join('\n');
}

/** Each paket a sale applied and what it took off, for the receipt and the invoice. */
export function paketRows(
  pakets: readonly Pick<SalePaket, 'name' | 'count' | 'saving'>[],
): { label: string; amount: string }[] {
  return pakets.map((paket) => ({
    label: paketLabel(paket),
    amount: `-${formatMoney(paket.saving * paket.count)}`,
  }));
}
