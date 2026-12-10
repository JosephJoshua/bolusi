// A sale's receipt (product-scope.md, "POS: selling goods", receipts): the same sale as a thermal
// receipt and as a WhatsApp message, built from what was recorded, so a reprint is the receipt the
// customer got.
import type { PrintHeader, ReceiptDocument } from '@bolusi/core';
import { formatDateTime, formatMoney } from '@bolusi/i18n';

import { tsales } from './i18n.js';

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
  }[];
  /** What the customer paid: the lines less the discount. */
  readonly total: number;
  /** Taken off the whole sale; 0 when none. */
  readonly discount: number;
  /** Why, for the store's own record; the customer's receipt leaves it off. */
  readonly discountReason: string | null;
  /** Left owing on bon; 0 when paid in full. */
  readonly bon: number;
  readonly payments: readonly ReceiptPayment[];
}

/** Cash handed back over all the cash lines. */
export function receiptChange(sale: Pick<ReceiptSale, 'payments'>): number {
  return sale.payments.reduce(
    (sum, payment) =>
      sum + (payment.tendered === null ? 0 : Math.max(0, payment.tendered - payment.amount)),
    0,
  );
}

function lineDetail(line: ReceiptSale['lines'][number]): string {
  return tsales('sales.receipt.lineDetail', { qty: line.qty, price: formatMoney(line.unitPrice) });
}

/** "Subtotal" and "Diskon" before the total, on a discounted sale; the minus is plain ASCII. */
function discountRows(sale: ReceiptSale): { label: string; amount: string }[] {
  if (sale.discount === 0) return [];
  return [
    { label: tsales('sales.receipt.subtotal'), amount: formatMoney(sale.total + sale.discount) },
    { label: tsales('sales.receipt.discount'), amount: `-${formatMoney(sale.discount)}` },
  ];
}

export function receiptDocument(sale: ReceiptSale, header: PrintHeader): ReceiptDocument {
  const change = receiptChange(sale);
  return {
    jobName: tsales('sales.receipt.jobName', { number: sale.saleNumber }),
    header,
    meta: [
      { label: tsales('sales.receipt.number'), value: sale.saleNumber },
      { label: tsales('sales.receipt.date'), value: formatDateTime(sale.soldAt) },
      ...(sale.sellerName === null
        ? []
        : [{ label: tsales('sales.receipt.seller'), value: sale.sellerName }]),
      ...(sale.customerName === null
        ? []
        : [{ label: tsales('sales.receipt.customer'), value: sale.customerName }]),
    ],
    items: sale.lines.map((line) => ({
      name: line.name,
      detail: lineDetail(line),
      amount: formatMoney(line.qty * line.unitPrice),
    })),
    totals: [
      ...discountRows(sale),
      { label: tsales('sales.receipt.total'), amount: formatMoney(sale.total), strong: true },
      ...sale.payments.map((payment) => ({
        label: payment.method,
        amount: formatMoney(payment.tendered ?? payment.amount),
      })),
      ...(change > 0
        ? [{ label: tsales('sales.receipt.change'), amount: formatMoney(change) }]
        : []),
      ...(sale.bon > 0
        ? [{ label: tsales('sales.receipt.bon'), amount: formatMoney(sale.bon) }]
        : []),
    ],
    footer: [tsales('sales.receipt.thanks')],
  };
}

/** The receipt as a WhatsApp message to the customer. */
export function receiptMessage(sale: ReceiptSale, storeName: string): string {
  const change = receiptChange(sale);
  return [
    ...(sale.customerName === null
      ? []
      : [tsales('sales.receipt.greeting', { name: sale.customerName })]),
    tsales('sales.receipt.messageTitle', { number: sale.saleNumber, store: storeName }),
    formatDateTime(sale.soldAt),
    '',
    ...sale.lines.map((line) =>
      tsales('sales.receipt.messageLine', {
        name: line.name,
        detail: lineDetail(line),
        amount: formatMoney(line.qty * line.unitPrice),
      }),
    ),
    '',
    ...discountRows(sale).map((row) => `${row.label}: ${row.amount}`),
    `${tsales('sales.receipt.total')}: ${formatMoney(sale.total)}`,
    ...sale.payments.map(
      (payment) => `${payment.method}: ${formatMoney(payment.tendered ?? payment.amount)}`,
    ),
    ...(change > 0 ? [`${tsales('sales.receipt.change')}: ${formatMoney(change)}`] : []),
    ...(sale.bon > 0 ? [`${tsales('sales.receipt.bon')}: ${formatMoney(sale.bon)}`] : []),
    '',
    tsales('sales.receipt.thanks'),
  ].join('\n');
}
