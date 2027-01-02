// Riwayat penjualan: a day's sales are found by number, item, customer or amount, and download
// as the list shows them.
import { beforeAll, describe, expect, test } from 'vitest';

import { NO_SYNONYMS } from '@bolusi/core';
import { initI18n } from '@bolusi/i18n';

import enCatalog from '../src/sales/i18n/en.json' with { type: 'json' };
import idCatalog from '../src/sales/i18n/id.json' with { type: 'json' };
import { everyRow, tableView, viewRows } from '../src/screen-kit/table-view.js';
import type { ApprovalRow } from '../src/approvals/queries.js';
import { describeSalesApproval } from '../src/sales/approval-copy.js';
import { SALES_APPROVAL_KIND } from '../src/sales/constants.js';
import { SALE_ROWS, dayRows, daySummary, saleFlagLine, saleFlags } from '../src/sales/history.js';
import { registerSalesCatalog } from '../src/sales/i18n.js';
import type { DayReturnRow, DaySaleRow } from '../src/sales/queries.js';
import { returnTotals, saleAfterReturns } from '../src/sales/sale-return.js';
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
    exchanged: false,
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
    exchanged: false,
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

  test("the day's takings are its sales as sold, less what came back that day", () => {
    const of = (rows: readonly DaySaleRow[], returned: number) =>
      daySummary({
        rows,
        returns: returned === 0 ? [] : [{ ...sales[1]!, back: { at: 0, amount: returned } }],
      })?.replace(/[^\S\n]+/g, ' ') ?? null;
    expect(of(sales, 0)).toBe('2 penjualan · Rp 910.000');
    // Brought back on a later day: that day's figure moves, never this one's.
    expect(of([sales[0]!, { ...sales[1]!, returned: 380_000 }], 0)).toBe(
      '2 penjualan · Rp 910.000',
    );
    expect(of(sales, 380_000)).toBe(
      '2 penjualan · Rp 910.000\nRetur Rp 380.000, total jadi Rp 530.000',
    );
    // A cancelled sale counts nowhere; a day may only take goods back.
    expect(of([{ ...sales[0]!, cancelled: true }], 380_000)).toBe('Retur Rp 380.000');
    expect(of([sales[0]!], 380_000)).toBe(
      '1 penjualan · Rp 150.000\nRetur Rp 380.000, total jadi −Rp 230.000',
    );
    expect(of([], 0)).toBeNull();
    // Goods swapped that day are said as swapped, never as a return alone.
    const back = (id: string, exchanged: boolean) => ({
      ...sales[1]!,
      id,
      exchanged,
      back: { at: 0, amount: 100_000 },
    });
    const said = (returns: DayReturnRow[]): string | undefined =>
      daySummary({ rows: [], returns })?.replace(/[^\S\n]+/g, ' ');
    expect(said([back('a', true)])).toBe('Ditukar Rp 100.000');
    expect(said([back('a', true), back('b', false)])).toBe('Retur dan tukar Rp 200.000');
  });

  test('a day lists what came back of an earlier sale, and leaves its own sales as they are', () => {
    const [today, earlier] = [sales[0]!, sales[1]!];
    const day = Date.UTC(2026, 11, 9);
    const back = (row: DaySaleRow, at: number, amount: number): DayReturnRow => ({
      ...row,
      back: { at, amount },
    });
    const old = { ...earlier, id: 'old', soldAt: day - 86_400_000 };
    const rows = dayRows(
      {
        rows: [today],
        returns: [back(today, today.soldAt + 1, 50_000), back(old, today.soldAt + 2, 60_000)],
      },
      day,
    );
    expect(rows.map((row) => [row.id, SALE_ROWS.value(row, 'total')])).toEqual([
      ['old', -60_000],
      [today.id, today.total],
    ]);
    expect(saleFlagLine(rows[0]!, 0)?.text).toMatch(/^Retur,\sterjual\skemarin/);
    const sheet = salesSheet('Riwayat');
    const cell = (row: DaySaleRow, at: number) => sheet.columns.at(at)!.value(row);
    expect(rows.map((row) => [cell(row, -2), cell(row, -1)])).toEqual([
      [null, 60_000],
      [today.total, null],
    ]);
  });

  test('an opened sale says what came back, what is left and what still goes to the customer', () => {
    // An owner took another Rp 10.000 off the bill.
    const left = 90_000;
    const back = [
      { amount: 45_000, exchange: null },
      { amount: 5_000, exchange: null },
    ];
    const standing = { left, cancelled: null, giveBack: null };
    expect(saleAfterReturns(back, standing)).toEqual({
      label: 'Retur barang',
      returned: 50_000,
      left: 90_000,
      toGiveBack: 0,
    });
    const waits = {
      left,
      cancelled: null,
      giveBack: { cash: [], cashTotal: 20_000, other: 5_000 },
    };
    expect(saleAfterReturns(back, waits)?.toGiveBack).toBe(25_000);
    expect(saleAfterReturns([], standing)).toBeNull();
    const cancelled = { at: 1, byName: null, reason: 'Batal' };
    expect(saleAfterReturns(back, { ...waits, cancelled })).toBeNull();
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
      'Penjual',
      'Total',
      'Retur',
    ]);
    expect(sheet.columns.map((column) => column.value(anonymous))).toEqual([
      anonymous.soldAt,
      'J-K7Q-0042',
      'Tanpa nama',
      'Tempered glass 9D Samsung Galaxy A14',
      2,
      'Siti Rahayu',
      760_000,
      null,
    ]);
  });
});

describe('the sign a listed sale carries', () => {
  const sale = sales[0]!;
  test('a sale still owing on bon says how much, unless it was cancelled', () => {
    const kinds = (row: DaySaleRow, owed: number) => saleFlags(row, owed).map((flag) => flag.kind);
    expect(saleFlags(sale, 20_000)).toMatchObject([{ kind: 'bon', text: 'Bon Rp 20.000' }]);
    expect(kinds({ ...sale, cancelled: true, returned: 50_000 }, 20_000)).toEqual(['cancelled']);
    expect(kinds({ ...sale, returned: 50_000 }, 0)).toEqual(['returned']);
    expect(kinds(sale, 0)).toEqual([]);
  });
  test('a bon sale with a return says both', () => {
    const line = saleFlagLine({ ...sale, returned: 35_000 }, 115_000);
    expect(line?.text.replace(/[^\S\n]/g, ' ')).toBe('Retur Rp 35.000\nBon Rp 115.000');
  });
});

describe('a cancel or return as the approver reads it', () => {
  const ask = (kind: string, amount: number, owed: number) =>
    describeSalesApproval({
      kind,
      amount,
      input: { lines: [{ itemId: 'i1', qty: 1, damaged: true }] },
      subject: {
        label: 'J-K7Q-0043',
        lines: [{ name: 'Tempered glass', qty: 1, damaged: true }],
        customer: 'Konter Maju',
        owed,
      },
    } as unknown as ApprovalRow);
  test('names the customer and splits the amount between their bon and what goes back', () => {
    expect(ask(SALES_APPROVAL_KIND.return, 370_000, 100_000).notes).toEqual([
      '1 × Tempered glass, rusak',
      'Pelanggan: Konter Maju',
      'Mengurangi bon Rp 100.000',
      'Dikembalikan ke pelanggan Rp 270.000',
    ]);
    expect(ask(SALES_APPROVAL_KIND.cancel, 50_000, 80_000).notes).toEqual([
      '1 × Tempered glass, rusak',
      'Pelanggan: Konter Maju',
      'Mengurangi bon Rp 50.000',
    ]);
    // No bon left: all of it goes back, as the amount says; only the customer is added.
    expect(ask(SALES_APPROVAL_KIND.cancel, 50_000, 0).notes).toEqual([
      '1 × Tempered glass, rusak',
      'Pelanggan: Konter Maju',
    ]);
  });
});

describe('what a return form says goes back', () => {
  const read = (owed: number) =>
    returnTotals(150_000, owed).map((row) => [row.label, row.amount] as const);

  test('the whole amount when nothing is owed on bon', () => {
    expect(read(0)).toEqual([['Uang dikembalikan', 150_000]]);
  });

  test('its worth, what only lowers the bon, and only the rest back to the customer', () => {
    expect(read(50_000)).toEqual([
      ['Nilai retur', 150_000],
      ['Mengurangi bon', -50_000],
      ['Uang dikembalikan', 100_000],
    ]);
  });

  test('nothing back when the bon is larger than the return', () => {
    expect(read(200_000)).toEqual([
      ['Nilai retur', 150_000],
      ['Mengurangi bon', -150_000],
    ]);
  });
});
