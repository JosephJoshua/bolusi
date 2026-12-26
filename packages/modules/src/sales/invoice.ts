// A sale's invoice ("Faktur penjualan") for a business buyer, printed on the store's document
// printer (A4 or the dot-matrix form) like the repair slips: the buyer, every line with its
// amount, the total, what was paid and what is still owed on bon with its due date. Built from the
// sale as recorded, so a reprint matches the goods that left the store.
import type { PrintBlock, PrintDocument, PrintField, PrintHeader } from '@bolusi/core';
import { formatMoney, formatPhone } from '@bolusi/i18n';

import { bankAccountText } from '../money/bank-account.js';
import type { BankAccount } from '../money/operations.js';
import { tsales } from './i18n.js';
import type { SalePaket } from './paket.js';
import { paketRows, warrantyLine } from './receipt.js';
import { paperDate } from '../screen-kit/paper-dates.js';

export interface InvoiceSale {
  readonly saleNumber: string;
  readonly soldAt: number;
  readonly sellerName: string | null;
  readonly customerName: string;
  readonly customerPhone: string | null;
  readonly lines: readonly {
    readonly name: string;
    readonly qty: number;
    readonly unitPrice: number;
    /** Its warranty in days from the sale; 0 for none. */
    readonly warrantyDays: number;
    /** "Jasa": work, not a piece to take home. */
    readonly service: boolean;
    /** Pieces brought back since. */
    readonly returned: number;
  }[];
  /** The lines less the discount, with its rounding. */
  readonly total: number;
  readonly discount: number;
  /** "Pembulatan" of a sale paid all in cash; 0 when none. */
  readonly rounding: number;
  /** "Paket": the pakets its lines made up, each saving already off the total. */
  readonly pakets: readonly Pick<SalePaket, 'name' | 'count' | 'saving'>[];
  /** Taken back since, at what the buyer paid for it. */
  readonly returnedAmount: number;
  /** What an owner took off the bill since ("Kurangi tagihan"); 0 when nothing. */
  readonly reducedAmount: number;
  /** Still owed on it now; 0 when paid off. */
  readonly owed: number;
  /** The buyer's money the store still has to hand back; 0 when none. */
  readonly toGiveBack: number;
  /** When what is still owed falls due; null when nothing is owed. */
  readonly dueAt: number | null;
  /** Where what is still owed can be transferred to. */
  readonly payTo: readonly BankAccount[];
}

/** Who bought and who sold, at the top of a paper for the buyer. */
export function buyerFields(
  sale: Pick<InvoiceSale, 'customerName' | 'customerPhone' | 'sellerName'>,
): readonly PrintField[] {
  return [
    { label: tsales('sales.invoice.buyer'), value: sale.customerName },
    ...(sale.customerPhone === null
      ? []
      : [{ label: tsales('sales.invoice.phone'), value: formatPhone(sale.customerPhone) }]),
    ...(sale.sellerName === null
      ? []
      : [{ label: tsales('sales.invoice.seller'), value: sale.sellerName }]),
  ];
}

/** "Transfer ke BCA 1234567890 a.n. Bolusi Cell", for each account; nothing where there is none. */
export function payToBlocks(accounts: readonly BankAccount[]): readonly PrintBlock[] {
  return accounts.map((account) => ({
    kind: 'paragraph',
    text: tsales('sales.bill.payTo', { account: bankAccountText(account) }),
  }));
}

/** The line's name, with how long its warranty lasts when it has one. */
function lineName(line: InvoiceSale['lines'][number], soldAt: number): string {
  const warranty = warrantyLine(line, soldAt);
  return warranty === null ? line.name : `${line.name} (${warranty})`;
}

export function invoiceDocument(sale: InvoiceSale, header: PrintHeader): PrintDocument {
  // Total less returns, less what was taken off, less paid is what is owed or still to be handed
  // back, so the lines on paper always add up.
  const paid = Math.max(
    0,
    sale.total - sale.returnedAmount - sale.reducedAmount - sale.owed + sale.toGiveBack,
  );
  const subtotal = sale.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  const buyer: PrintBlock = { kind: 'fields', fields: buyerFields(sale) };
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
        rows: sale.lines.map((line, index) => [
          String(index + 1),
          lineName(line, sale.soldAt),
          String(line.qty),
          formatMoney(line.unitPrice),
          formatMoney(line.qty * line.unitPrice),
        ]),
      },
    ],
  };
  const totals = [
    { label: tsales('sales.invoice.total'), amount: formatMoney(sale.total), strong: true },
    ...(sale.returnedAmount > 0
      ? [
          {
            label: tsales('sales.invoice.returned'),
            amount: `-${formatMoney(sale.returnedAmount)}`,
          },
        ]
      : []),
    ...(sale.reducedAmount > 0
      ? [
          {
            label: tsales('sales.invoice.reduced'),
            amount: `-${formatMoney(sale.reducedAmount)}`,
          },
        ]
      : []),
    { label: tsales('sales.invoice.paid'), amount: formatMoney(paid) },
    sale.owed > 0
      ? { label: tsales('sales.invoice.owed'), amount: formatMoney(sale.owed), strong: true }
      : { label: tsales('sales.invoice.owed'), amount: tsales('sales.invoice.paidOff') },
    ...(sale.toGiveBack > 0
      ? [{ label: tsales('sales.receipt.toGiveBack'), amount: formatMoney(sale.toGiveBack) }]
      : []),
    // By when, right under what is owed.
    ...(sale.dueAt === null
      ? []
      : [{ label: tsales('sales.invoice.dueAt'), amount: paperDate(sale.dueAt) }]),
  ];
  const money: PrintBlock = {
    kind: 'amounts',
    rows:
      sale.discount > 0 || sale.rounding !== 0 || sale.pakets.length > 0
        ? [
            { label: tsales('sales.invoice.subtotal'), amount: formatMoney(subtotal) },
            ...paketRows(sale.pakets),
            ...(sale.discount > 0
              ? [
                  {
                    label: tsales('sales.invoice.discount'),
                    amount: `-${formatMoney(sale.discount)}`,
                  },
                ]
              : []),
            ...(sale.rounding !== 0
              ? [
                  {
                    label: tsales('sales.receipt.rounding'),
                    amount: `${sale.rounding < 0 ? '-' : '+'}${formatMoney(Math.abs(sale.rounding))}`,
                  },
                ]
              : []),
          ]
        : [],
    totals,
  };
  return {
    jobName: tsales('sales.invoice.jobName', { number: sale.saleNumber }),
    header,
    title: tsales('sales.invoice.title'),
    reference: sale.saleNumber,
    meta: [tsales('sales.invoice.date', { date: paperDate(sale.soldAt) })],
    // The money follows the lines at full width, never beside them: a long list needs the room.
    blocks: [buyer, table, money, ...(sale.owed > 0 ? payToBlocks(sale.payTo) : [])],
    aside: [],
    closing: [
      {
        kind: 'signatures',
        slots: [
          { role: tsales('sales.invoice.receivedBy'), name: sale.customerName, image: null },
          { role: tsales('sales.invoice.issuedBy'), name: sale.sellerName, image: null },
        ],
      },
    ],
    copies: [tsales('sales.invoice.copyStore'), tsales('sales.invoice.copyBuyer')],
  };
}
