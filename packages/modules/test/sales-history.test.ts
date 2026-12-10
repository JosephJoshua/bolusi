// Riwayat penjualan: a day's sales are found by number, item, customer or amount, and download
// as the list shows them.
import { beforeAll, describe, expect, test } from 'vitest';

import { NO_SYNONYMS } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import enCatalog from '../sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../sales/i18n/id.json' with { type: 'json' };
import { everyRow, tableView, viewRows } from '../src/screen-kit/table-view.js';
import { SALE_ROWS } from '../src/sales/history.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import type { DaySaleRow } from '../src/sales/queries.js';
import { salesSheet } from '../src/sales/sheets.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
  registerSalesCatalog({ id: idCatalog, en: enCatalog });
});

const sales: DaySaleRow[] = [
  {
    id: 's2',
    saleNumber: 'J-K7Q-0043',
    soldAt: Date.UTC(2026, 11, 9, 11, 5),
    customerName: 'Konter Maju',
    sellerName: 'Siti Rahayu',
    total: 150_000,
    pieces: 1,
    itemNames: ['Softcase Apple iPhone 13 Biru'],
    cancelled: false,
    returned: 0,
  },
  {
    id: 's1',
    saleNumber: 'J-K7Q-0042',
    soldAt: Date.UTC(2026, 11, 9, 10, 53),
    customerName: null,
    sellerName: 'Siti Rahayu',
    total: 760_000,
    pieces: 2,
    itemNames: ['Tempered glass 9D Samsung Galaxy A14'],
    cancelled: false,
    returned: 0,
  },
];

const search = (text: string): string[] =>
  viewRows(sales, everyRow(tableView({}, { text })), SALE_ROWS, NO_SYNONYMS).rows.map(
    (row) => row.id,
  );

describe('Riwayat penjualan', () => {
  test('keeps the day newest first, and finds a sale by number, item or customer', () => {
    expect(search('')).toEqual(['s2', 's1']);
    expect(search('J-K7Q-0042')).toEqual(['s1']);
    expect(search('tempered')).toEqual(['s1']);
    expect(search('konter maju')).toEqual(['s2']);
  });

  test('downloads each sale with its customer, items, pieces and total', () => {
    const sheet = salesSheet('Riwayat penjualan · 09/12/2026');
    const anonymous = sales[1]!;
    expect(sheet.columns.map((column) => column.header)).toEqual([
      'Waktu',
      'No. penjualan',
      'Pelanggan',
      'Barang',
      'Jumlah',
      'Kasir',
      'Total',
    ]);
    expect(sheet.columns.map((column) => column.value(anonymous))).toEqual([
      anonymous.soldAt,
      'J-K7Q-0042',
      'Umum, tanpa nama',
      'Tempered glass 9D Samsung Galaxy A14',
      2,
      'Siti Rahayu',
      760_000,
    ]);
  });
});
