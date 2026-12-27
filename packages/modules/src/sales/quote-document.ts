// A quote ("Penawaran harga") on paper and in a WhatsApp message: the buyer, every line with its
// amount, any paket and discount, the total and the day its prices hold until. Printed on the
// store's document printer like a Faktur penjualan, from the quote as it was written.
import type { PrintBlock, PrintDocument, PrintHeader } from '@bolusi/core';
import { formatMoney, formatPhone } from '@bolusi/i18n';

import { bankAccountText } from '../money/bank-account.js';
import type { BankAccount } from '../money/operations.js';
import { tsales } from './i18n.js';
import { payToBlocks } from './invoice.js';
import { paketsSaving, type SalePaket } from './paket.js';
import { paketRows } from './receipt.js';
import { quoteLeft } from './quotes.js';
import { paperDate } from '../screen-kit/paper-dates.js';

export interface QuotePaper {
  readonly quoteNumber: string;
  readonly writtenAt: number;
  readonly validUntil: number;
  readonly writtenByName: string | null;
  readonly customerName: string;
  readonly customerPhone: string | null;
  readonly lines: readonly {
    readonly name: string;
    readonly qty: number;
    readonly unitPrice: number;
  }[];
  /** The lines less pakets and the discount. */
  readonly total: number;
  /** The DP paid ahead on it, 0 when none. */
  readonly downPaid: number;
  readonly discount: number;
  readonly pakets: readonly Pick<SalePaket, 'name' | 'count' | 'saving'>[];
  readonly note: string | null;
  /** Where the buyer can transfer the money to. */
  readonly payTo: readonly BankAccount[];
}

/** "Subtotal", each paket and "Diskon" where the quote has them, before the total. */
function discountRows(quote: QuotePaper): { label: string; amount: string }[] {
  if (quote.discount === 0 && quote.pakets.length === 0) return [];
  return [
    {
      label: tsales('sales.invoice.subtotal'),
      amount: formatMoney(quote.total + paketsSaving(quote.pakets) + quote.discount),
    },
    ...paketRows(quote.pakets),
    ...(quote.discount === 0
      ? []
      : [{ label: tsales('sales.invoice.discount'), amount: `-${formatMoney(quote.discount)}` }]),
  ];
}

/** "DP" and what is left to pay, under the total. */
function downPaymentRows(quote: QuotePaper): { label: string; amount: string }[] {
  if (quote.downPaid === 0) return [];
  return [
    { label: tsales('sales.downPayment.label'), amount: `-${formatMoney(quote.downPaid)}` },
    {
      label: tsales('sales.downPayment.left'),
      amount: formatMoney(quoteLeft(quote)),
    },
  ];
}

export function quoteDocument(quote: QuotePaper, header: PrintHeader): PrintDocument {
  const buyer: PrintBlock = {
    kind: 'fields',
    fields: [
      { label: tsales('sales.invoice.buyer'), value: quote.customerName },
      ...(quote.customerPhone === null
        ? []
        : [{ label: tsales('sales.invoice.phone'), value: formatPhone(quote.customerPhone) }]),
      ...(quote.writtenByName === null
        ? []
        : [{ label: tsales('sales.invoice.seller'), value: quote.writtenByName }]),
    ],
  };
  const table: PrintBlock = {
    kind: 'table',
    columns: [
      { label: tsales('sales.invoice.col.no'), size: 'fit', align: 'end' },
      { label: tsales('sales.invoice.col.item'), size: 'fill' },
      { label: tsales('sales.invoice.col.qty'), size: 'fit', align: 'end' },
      { label: tsales('sales.invoice.col.price'), size: 'fit', align: 'end' },
      { label: tsales('sales.invoice.col.amount'), size: 'fit', align: 'end' },
    ],
    sections: [
      {
        title: null,
        rows: quote.lines.map((line, index) => [
          String(index + 1),
          line.name,
          String(line.qty),
          formatMoney(line.unitPrice),
          formatMoney(line.qty * line.unitPrice),
        ]),
      },
    ],
  };
  const money: PrintBlock = {
    kind: 'amounts',
    rows: discountRows(quote),
    totals: [
      { label: tsales('sales.invoice.total'), amount: formatMoney(quote.total), strong: true },
      ...downPaymentRows(quote),
      { label: tsales('sales.quote.paperValid'), amount: paperDate(quote.validUntil) },
    ],
  };
  return {
    jobName: tsales('sales.quote.jobName', { number: quote.quoteNumber }),
    header,
    title: tsales('sales.quote.paperTitle'),
    reference: quote.quoteNumber,
    meta: [tsales('sales.invoice.date', { date: paperDate(quote.writtenAt) })],
    blocks: [
      buyer,
      table,
      money,
      ...payToBlocks(quote.payTo),
      ...(quote.note === null ? [] : [{ kind: 'paragraph' as const, text: quote.note }]),
    ],
    aside: [],
    closing: [
      {
        kind: 'signatures',
        slots: [{ role: tsales('sales.invoice.issuedBy'), name: quote.writtenByName, image: null }],
      },
    ],
    copies: [],
  };
}

/** The quote as a WhatsApp message to the buyer. */
export function quoteMessage(quote: QuotePaper, storeName: string): string {
  return [
    tsales('sales.receipt.greeting', { name: quote.customerName }),
    tsales('sales.quote.messageTitle', { number: quote.quoteNumber, store: storeName }),
    '',
    ...quote.lines.map((line) =>
      tsales('sales.receipt.messageLine', {
        name: line.name,
        detail: tsales('sales.receipt.lineDetail', {
          qty: line.qty,
          price: formatMoney(line.unitPrice),
        }),
        amount: formatMoney(line.qty * line.unitPrice),
      }),
    ),
    '',
    ...discountRows(quote).map((row) => `${row.label}: ${row.amount}`),
    `${tsales('sales.invoice.total')}: ${formatMoney(quote.total)}`,
    ...downPaymentRows(quote).map((row) => `${row.label}: ${row.amount}`),
    tsales('sales.quote.validUntil', { date: paperDate(quote.validUntil) }),
    ...quote.payTo.map((account) =>
      tsales('sales.bill.payTo', { account: bankAccountText(account) }),
    ),
    ...(quote.note === null ? [] : ['', quote.note]),
  ].join('\n');
}
