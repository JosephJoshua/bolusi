// "Surat jalan": what leaves the store with a driver or a courier, for the buyer to check and sign.
// The sale's goods and how many of each, without a price, on the store's document printer.
import type { PrintDocument, PrintHeader } from '@bolusi/core';
import { formatNumber } from '@bolusi/i18n';

import { tsales } from './i18n.js';
import { buyerFields, type InvoiceSale } from './invoice.js';
import { paperDate } from '../screen-kit/paper-dates.js';

export interface DeliveryNote extends Pick<
  InvoiceSale,
  'saleNumber' | 'soldAt' | 'sellerName' | 'customerName' | 'customerPhone'
> {
  /** The pieces that are the buyer's: work done in the store and what came back are not carried. */
  readonly lines: readonly { readonly name: string; readonly qty: number }[];
}

export function deliveryNoteDocument(sale: DeliveryNote, header: PrintHeader): PrintDocument {
  const pieces = sale.lines.reduce((sum, line) => sum + line.qty, 0);
  return {
    jobName: tsales('sales.delivery.jobName', { number: sale.saleNumber }),
    header,
    title: tsales('sales.delivery.title'),
    reference: sale.saleNumber,
    meta: [tsales('sales.invoice.date', { date: paperDate(sale.soldAt) })],
    blocks: [
      {
        kind: 'fields',
        // Who sold it signs below as "Pengirim".
        fields: [
          ...buyerFields({ ...sale, sellerName: null }),
          // Bolusi keeps no address: a line to write it on.
          { label: tsales('sales.delivery.address'), value: '_'.repeat(28) },
        ],
      },
      {
        kind: 'table',
        columns: [
          { label: tsales('sales.invoice.col.no'), size: 'fit', align: 'end' },
          { label: tsales('sales.invoice.col.item'), size: 'fill' },
          { label: tsales('sales.invoice.col.qty'), size: 'fit', align: 'end' },
        ],
        sections: [
          {
            title: null,
            rows: sale.lines.map((line, index) => [
              String(index + 1),
              line.name,
              formatNumber(line.qty),
            ]),
          },
        ],
      },
      {
        kind: 'amounts',
        rows: [],
        totals: [
          { label: tsales('sales.receipt.pieces'), amount: formatNumber(pieces), strong: true },
        ],
      },
    ],
    aside: [],
    closing: [
      {
        kind: 'signatures',
        slots: [
          { role: tsales('sales.delivery.receivedBy'), name: null, image: null },
          { role: tsales('sales.delivery.carriedBy'), name: null, image: null },
          { role: tsales('sales.delivery.sentBy'), name: sale.sellerName, image: null },
        ],
      },
    ],
    copies: [tsales('sales.invoice.copyStore'), tsales('sales.invoice.copyBuyer')],
  };
}
