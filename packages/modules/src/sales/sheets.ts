// Riwayat penjualan as an Excel sheet ("Unduh Excel"), the same from the phone and the PC.
import type { Sheet } from '../screen-kit/sheet.js';
import { tsales } from './i18n.js';
import { rowTime, type DaySaleRow } from './queries.js';

/** `title`: the list and its day ("Riwayat penjualan · 09/12/2026"). */
export function salesSheet(title: string): Sheet<DaySaleRow> {
  return {
    title,
    columns: [
      { kind: 'time', header: tsales('sales.history.col.time'), value: rowTime },
      { kind: 'text', header: tsales('sales.history.col.number'), value: (row) => row.saleNumber },
      {
        kind: 'text',
        header: tsales('sales.history.col.customer'),
        value: (row) => row.customerName ?? tsales('sales.customers.anyone'),
      },
      {
        kind: 'text',
        header: tsales('sales.history.col.items'),
        value: (row) => row.itemNames.join(', '),
      },
      { kind: 'count', header: tsales('sales.history.col.pieces'), value: (row) => row.pieces },
      { kind: 'text', header: tsales('sales.history.col.seller'), value: (row) => row.sellerName },
      // What came back of an earlier sale has no total here: that stands on the day it was sold.
      {
        kind: 'rp',
        header: tsales('sales.history.col.total'),
        value: (row) => (row.back === undefined ? row.total : null),
      },
      {
        kind: 'rp',
        header: tsales('sales.history.col.returned'),
        value: (row) => row.back?.amount ?? (row.returned === 0 ? null : row.returned),
      },
    ],
  };
}
