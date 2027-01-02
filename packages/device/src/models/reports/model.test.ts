// Laporan as both apps draw it: the periods offered, each figure in words beside the period before.
import { registerMoneyCatalog } from '@bolusi/modules/money';
import enMoney from '@bolusi/modules/money/i18n/en.json' with { type: 'json' };
import idMoney from '@bolusi/modules/money/i18n/id.json' with { type: 'json' };
import { comparedPeriod, drillable, REPORTS, type ReportId } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { demoRecords, demoReport, withDemoJournal } from './demo.js';
import {
  offeredFigure,
  openableFigures,
  reportPeriodFor,
  reportPeriods,
  reportFigureTitle,
  reportOpenOf,
  reportModel,
  reportMonths,
  reportPeriodKey,
  reportPeriodLabel,
  reportPeriodOf,
  reportRange,
  reportRangeText,
  reportValueText,
  reportStoreText,
  reportYears,
} from './model.js';

test('each quick period and a picked month cover store days up to today', () => {
  const today = '2026-12-09';
  const range = (key: string) => reportRange(reportPeriodOf(key), today);
  expect(range('today')).toStrictEqual({ from: '2026-12-09', to: '2026-12-09' });
  expect(range('yesterday')).toStrictEqual({ from: '2026-12-08', to: '2026-12-08' });
  expect(range('thisMonth')).toStrictEqual({ from: '2026-12-01', to: '2026-12-09' });
  expect(range('lastMonth')).toStrictEqual({ from: '2026-11-01', to: '2026-11-30' });
  expect(range('last7')).toStrictEqual({ from: '2026-12-03', to: '2026-12-09' });
  expect(range('thisYear')).toStrictEqual({ from: '2026-01-01', to: '2026-12-09' });
  expect(range('month:2026-02')).toStrictEqual({ from: '2026-02-01', to: '2026-02-28' });
  // This month picked by name still stops at today.
  expect(range(reportPeriodKey({ kind: 'month', month: '2026-12' }))).toStrictEqual({
    from: '2026-12-01',
    to: '2026-12-09',
  });
  // January's last month is last year's December.
  expect(reportRange({ kind: 'preset', preset: 'lastMonth' }, '2026-01-15')).toStrictEqual({
    from: '2025-12-01',
    to: '2025-12-31',
  });
  const months = reportMonths(today);
  // This month is "Bulan ini"; the picker offers the twelve before it.
  expect(months).toHaveLength(12);
  expect(months[0]).toStrictEqual({ month: '2026-11', label: 'November 2026' });
  expect(months[11]!.month).toBe('2025-12');
});

test('a period is compared with the same days a month or a year back, else the days before', () => {
  expect(comparedPeriod('2026-12-01', '2026-12-09')).toStrictEqual({
    from: '2026-11-01',
    to: '2026-11-09',
  });
  // A whole month beside the whole month before, 31 days or 30 or 28.
  expect(comparedPeriod('2026-10-01', '2026-10-31')).toStrictEqual({
    from: '2026-09-01',
    to: '2026-09-30',
  });
  expect(comparedPeriod('2026-09-01', '2026-09-30')).toStrictEqual({
    from: '2026-08-01',
    to: '2026-08-31',
  });
  expect(comparedPeriod('2026-03-01', '2026-03-31')).toStrictEqual({
    from: '2026-02-01',
    to: '2026-02-28',
  });
  expect(comparedPeriod('2026-03-01', '2026-03-30')).toStrictEqual({
    from: '2026-02-01',
    to: '2026-02-28',
  });
  expect(comparedPeriod('2026-01-01', '2026-12-09')).toStrictEqual({
    from: '2025-01-01',
    to: '2025-12-09',
  });
  expect(comparedPeriod('2026-12-03', '2026-12-09')).toStrictEqual({
    from: '2026-11-26',
    to: '2026-12-02',
  });
});

test('a range reads as days of one month, of one year, or across years', () => {
  expect(reportRangeText('2026-11-01', '2026-11-30')).toBe('1\u2060–\u206030 November 2026');
  expect(reportRangeText('2026-01-01', '2026-12-09')).toBe('1 Januari\u2060–\u20609 Desember 2026');
  expect(reportRangeText('2025-12-31', '2026-01-01')).toBe(
    '31 Desember 2025\u2060–\u20601 Januari 2026',
  );
});

test('figures read in rupiah, shares and counts, each with how it moved', () => {
  const model = reportModel(
    demoReport('stores', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30'),
  );
  expect(model.range).toBe('1\u2060–\u206030 November 2026');
  expect(model.compared).toBe('Dibanding 1\u2060–\u206031 Oktober 2026');
  const [table] = model.tables;
  expect(table!.title).toBe('Per toko');
  expect(table!.label.header).toBe('Toko');
  expect(table!.columns.map((column) => column.header)).toStrictEqual([
    'Pembayaran masuk',
    'Pendapatan',
    'Untung',
    'Persen untung',
    'Servisan diambil',
    'Selisih kas',
  ]);
  const abepura = table!.rows.find((row) => row.label === 'Toko Abepura')!;
  expect(abepura.cells[0]).toMatchObject({
    text: 'Rp 49.800.000',
    change: '↑ naik 6%',
    changeShort: '↑\u00a06%',
  });
  // A share moves by points; a shortfall keeps its sign, and says what it was.
  expect(abepura.cells[3]!.text).toMatch(/^\d+(,\d)?%$/);
  expect(abepura.cells[3]!.change).toMatch(/^↓ turun dari \d+(,\d)?%$/);
  expect(abepura.cells[5]).toMatchObject({
    text: '\u2212Rp\u00a035.000',
    change: 'Sebelumnya Rp\u00a00',
    changeShort: 'Dari 0',
  });
  expect(table!.total!.label).toBe('Total');

  const money = reportModel(
    demoReport('money', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30'),
  );
  const [methods] = money.tables;
  const owed = money.tables.find((one) => one.id === 'owed');
  expect(methods!.rows.map((row) => row.label)).toStrictEqual(['Tunai', 'QRIS', 'Transfer', 'EDC']);
  // What is still owed stood at the end of the period, and is not compared.
  expect(owed!.asOf).toBe('Posisi 30 November 2026');
  expect(owed!.rows[0]).toMatchObject({ label: '0\u2060–\u206030\u00a0hari' });
  expect(owed!.rows[0]!.cells.every((cell) => cell.change === null)).toBe(true);

  // 2.026 pieces against 2.017 is under half a percent: unchanged, never "naik 0%".
  const stock = reportModel(
    demoReport('stock', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30'),
  );
  expect(stock.tables[0]!.total!.cells[0]).toMatchObject({ text: '2.026', change: null });
});

test('a repair type built into the app is named by it; a part with no price leaves the total open', () => {
  const res = demoReport('repairs', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30');
  const types = res.tables.find((table) => table.id === 'repairTypes')!;
  const model = reportModel({
    ...res,
    tables: [{ ...types, rows: [{ ...types.rows[0]!, key: 'lcd-builtin', label: '' }] }],
  });
  // An id the app does not know reads as itself rather than as nothing.
  expect(model.tables[0]!.rows[0]!.label).toBe('lcd-builtin');

  const sales = demoReport('sales', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30');
  const items = sales.tables[0]!;
  const unpriced = reportModel({
    ...sales,
    tables: [{ ...items, total: { ...items.total!, values: [1, 1, null, null, null] } }],
  });
  expect(unpriced.tables[0]!.note).toBe(
    'Modal dan untung belum lengkap: ada barang tanpa harga beli.',
  );
  expect(reportModel(sales).tables[0]!.note).toBeNull();

  const [technicians] = res.tables;
  const outside = reportModel({ ...res, tables: [{ ...technicians!, outsideUnpriced: 2 }] });
  expect(outside.tables[0]!.note).toBe('Untung belum lengkap: biaya 2 servis di luar belum diisi.');

  // Both at once is one sentence, not "belum lengkap" twice.
  const both = reportModel({
    ...sales,
    tables: [
      {
        ...items,
        total: { ...items.total!, values: [1, 1, null, null, null] },
        outsideUnpriced: 2,
      },
    ],
  });
  expect(both.tables[0]!.note).toBe(
    'Modal dan untung belum lengkap: ada barang tanpa harga beli dan 2 servis di luar tanpa biaya.',
  );
});

test('Per jam names each hour and says which was busiest, the first of equals', () => {
  const range = { from: '2026-11-01', to: '2026-11-30' } as const;
  const sales = demoReport('sales', range, null, '2026-11-30');
  const hours = (values: readonly (readonly [string, number])[]) =>
    reportModel({
      ...sales,
      tables: [
        {
          ...sales.tables.find((table) => table.id === 'hours')!,
          rows: values.map(([key, count]) => ({
            key,
            label: '',
            values: [count, count * 10_000],
            before: [0, 0],
          })),
        },
      ],
    }).tables[0]!;
  const table = hours([
    ['09', 3],
    ['10', 7],
    ['23', 7],
  ]);
  expect(table.rows.map((row) => row.label)).toStrictEqual([
    '09.00\u2060–\u206010.00',
    '10.00\u2060–\u206011.00',
    '23.00\u2060–\u206000.00',
  ]);
  expect(table.note).toBe('Paling ramai pukul 10.00\u2060–\u206011.00.');
  // One hour, or only goods brought back, has no busiest.
  expect(hours([['09', 3]]).note).toBeNull();
  expect(
    hours([
      ['09', 0],
      ['10', 0],
    ]).note,
  ).toBeNull();
});

test('a row opens each list once, those with something first; records read when and where', () => {
  const range = { from: '2026-11-01', to: '2026-11-30' } as const;
  const sales = reportModel(demoReport('sales', range, null, '2026-11-30'));
  const items = sales.tables[0]!;
  const row = items.rows[0]!;
  // Terjual and Pendapatan are counted from the same sale lines: one list.
  expect(openableFigures(items, row).map((column) => column.id)).toStrictEqual(['sold']);
  // "Barang lainnya" groups many parts: it opens nothing.
  const others = items.rows.find((one) => !one.opens);
  expect(others === undefined ? [] : openableFigures(items, others)).toStrictEqual([]);
  const figure = { table: items, column: items.columns[0]!, row, total: false };
  expect(reportOpenOf(figure)).toStrictEqual({ table: 'items', column: 'sold', row: row.key });
  expect(reportFigureTitle(figure)).toBe(`Terjual · ${row.label}`);

  const staff = reportModel(demoReport('staff', range, null, '2026-11-30')).tables[0]!;
  const person = staff.rows.find((one) => one.key === 't1')!;
  // How many discounts opens the list their amounts open, under the name that list is offered by.
  const howMany = staff.columns.find((column) => column.id === 'discountCount')!;
  expect(
    offeredFigure({ table: staff, column: howMany, row: person, total: false }).column.id,
  ).toBe('discounts');
  // Yohanis: discounts, cancels and Rusak first; the figures that are nothing after.
  expect(openableFigures(staff, person).map((column) => column.id)).toStrictEqual([
    'discounts',
    'cancelled',
    'damaged',
    'cashDifference',
    'voided',
    'emptiedCarts',
    'unpaidOrders',
    'takenOffOrders',
    'salesCancelled',
    'salesReturned',
    'countedShort',
  ]);

  const records = reportModel(
    demoRecords(
      'staff',
      range,
      null,
      { table: 'staff', column: 'discounts', row: 't1' },
      '2026-11-30',
    ),
  );
  const listed = records.tables[0]!;
  expect(listed.columns.map((column) => column.unit)).toStrictEqual(['time', 'rupiah']);
  expect(listed.detailHeader).toBe('Keterangan');
  expect(listed.rows[0]!.detail).toBe('Toko Abepura');
  expect(listed.rows[0]!.cells[0]!.text).toMatch(/^[^ ]+\u00a0\d{2}\.\d{2}$/);

  // A record Bolusi made itself says so where a person's name would stand.
  const res = demoRecords(
    'staff',
    range,
    null,
    { table: 'staff', column: 'discounts', row: 't1' },
    '2026-11-30',
  );
  const [table] = res.tables;
  const itself = { ...table!, rows: [{ ...table!.rows[0]!, automatic: true }] };
  expect(reportModel({ ...res, tables: [itself] }).tables[0]!.rows[0]!.detail).toBe(
    'Toko Abepura · Otomatis oleh Bolusi',
  );
});

test('a figure moves by its size: a growing cost goes up, a profit turned loss goes down', () => {
  const res = demoReport('profit', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30');
  const [first] = res.tables;
  const line = (key: string, now: number, before: number) => ({
    key,
    label: key,
    values: [now],
    before: [before],
  });
  const model = reportModel({
    ...res,
    tables: [
      {
        ...first!,
        rows: [
          line('cost', -12_450_000, -12_000_000),
          line('smaller', -900_000, -1_000_000),
          line('loss', -500_000, 1_000_000),
          line('started', -300_000, 0),
        ],
        total: null,
      },
    ],
  });
  expect(model.tables[0]!.rows.map((row) => row.cells[0]!.change)).toStrictEqual([
    '↑ naik 4%',
    '↓ turun 10%',
    '↓ turun Rp\u00a01.500.000',
    '↑ naik Rp\u00a0300.000',
  ]);
});

test('a result moves by its sign: a loss that grows goes down, in rupiah', () => {
  const res = demoReport('profit', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30');
  const headline = (now: number, before: number) =>
    reportModel({
      ...res,
      tables: [
        { ...res.tables[0]!, total: { ...res.tables[0]!.total!, values: [now], before: [before] } },
      ],
    }).headline!.cell.change;
  expect(headline(-4_000_000, -1_000_000)).toBe('↓ turun Rp\u00a03.000.000');
  expect(headline(-1_000_000, -4_000_000)).toBe('↑ naik Rp\u00a03.000.000');
  expect(headline(-500_000, 0)).toBe('↓ turun Rp\u00a0500.000');
  expect(headline(-500_000, 1_000_000)).toBe('↓ turun Rp\u00a01.500.000');
  expect(headline(3_000_000, 2_000_000)).toBe('↑ naik 50%');

  const stores = demoReport('stores', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30');
  const [table] = stores.tables;
  const row = reportModel({
    ...stores,
    tables: [
      {
        ...table!,
        rows: [
          {
            ...table!.rows[0]!,
            values: [1, 1, -200_000, -200, 1, -20_000],
            before: [1, 1, -50_000, -50, 1, -10_000],
          },
        ],
      },
    ],
  }).tables[0]!.rows[0]!;
  expect(row.cells[2]!.change).toBe('↓ turun Rp\u00a0150.000');
  expect(row.cells[3]!.change).toMatch(/^↓ turun dari /);
  expect(row.cells[5]!.change).toBe('Sebelumnya −Rp\u00a010.000');
});

test('a cash difference is says what it was, never up or down', () => {
  const res = demoReport('staff', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30');
  const [staff] = res.tables;
  const at = staff!.columns.findIndex((column) => column.id === 'cashDifference') - 1;
  const row = (key: string, now: number, before: number) => ({
    key,
    label: key,
    values: staff!.columns.slice(1).map((_, index) => (index === at ? now : 0)),
    before: staff!.columns.slice(1).map((_, index) => (index === at ? before : 0)),
  });
  const model = reportModel({
    ...res,
    tables: [
      {
        ...staff!,
        rows: [
          row('worse', -23_000, -20_000),
          row('better', -10_000, -20_000),
          row('sides', 5_000, -20_000),
          row('gone', 0, -20_000),
          row('first', -30_000, 0),
        ],
        total: null,
      },
    ],
  });
  const said = model.tables[0]!.rows.map((one) => one.cells[at]!.change?.replace(/\s/g, ' '));
  expect(said).toStrictEqual([
    'Sebelumnya −Rp 20.000',
    'Sebelumnya −Rp 20.000',
    'Sebelumnya −Rp 20.000',
    'Sebelumnya −Rp 20.000',
    'Sebelumnya Rp 0',
  ]);
});

test('each report leads with the one figure it answers', () => {
  const range = { from: '2026-11-01', to: '2026-11-30' };
  const lead = (report: 'profit' | 'cashflow' | 'balance' | 'stores' | 'money' | 'staff') =>
    reportModel(demoReport(report, range, null, '2026-11-30')).headline?.label ?? null;
  expect(lead('profit')).toBe('Untung bersih');
  expect(lead('cashflow')).toBe('Saldo akhir');
  expect(lead('balance')).toBe('Harta dikurangi utang');
  // Elsewhere it is a column's total, under the column's name; Kontrol staf adds nothing up.
  expect(lead('stores')).toBe('Pendapatan');
  expect(lead('money')).toBe('Pembayaran masuk');
  expect(lead('staff')).toBeNull();
});

test('Neraca says the day it stood on once, in its header', () => {
  const model = reportModel(
    demoReport('balance', { from: '2026-09-01', to: '2026-09-30' }, null, '2026-11-30'),
  );
  expect(model.range).toBe('Posisi 30\u00a0September\u00a02026');
  expect(model.compared).toBe('Dibanding 31\u00a0Agustus\u00a02026');
  expect(model.tables.every((table) => table.asOf === null)).toBe(true);
});

test('Neraca saldo offers months and years, last year too, and a week open moves to this month', () => {
  expect(reportPeriods('accountant')).toStrictEqual([
    'thisMonth',
    'lastMonth',
    'thisYear',
    'lastYear',
  ]);
  expect(reportPeriods('profit')).toStrictEqual([
    'today',
    'yesterday',
    'last7',
    'thisMonth',
    'lastMonth',
    'thisYear',
  ]);
  // In January an accountant asks for the whole year before.
  expect(reportRange(reportPeriodOf('lastYear'), '2027-01-08')).toStrictEqual({
    from: '2026-01-01',
    to: '2026-12-31',
  });
  expect(reportPeriodLabel('lastYear')).toBe('Tahun lalu');
  expect(reportPeriodFor('accountant', 'lastYear')).toBe('lastYear');
  expect(reportPeriodFor('profit', 'lastYear')).toBe('thisMonth');
  expect(reportPeriodFor('accountant', 'last7')).toBe('thisMonth');
  expect(reportPeriodFor('accountant', 'today')).toBe('thisMonth');
  expect(reportPeriodFor('accountant', 'month:2026-10')).toBe('month:2026-10');
  expect(reportPeriodFor('profit', 'last7')).toBe('last7');
  // Any days: every report but those kept by month or year.
  const days = reportPeriodKey({ kind: 'days', from: '2026-11-03', to: '2026-11-10' });
  expect(reportPeriodFor('stock', days)).toBe(days);
  expect(reportPeriodFor('accountant', days)).toBe('thisMonth');
  // For someone shown pay as one total, every report goes by whole months.
  expect(reportPeriods('profit', true)).toStrictEqual(reportPeriods('accountant'));
  expect(reportPeriodFor('profit', 'last7', '2026-12-22', true)).toBe('thisMonth');
  expect(reportPeriodFor('profit', days, '2026-12-22', true)).toBe('thisMonth');
  expect(reportPeriodFor('profit', 'month:2026-10', '2026-12-22', true)).toBe('month:2026-10');
  expect(reportRange(reportPeriodOf(days), '2026-12-22')).toStrictEqual({
    from: '2026-11-03',
    to: '2026-11-10',
  });
  expect(reportPeriodLabel(days)).toBe(reportRangeText('2026-11-03', '2026-11-10'));
});

test('Pajak shows whole years: the one the picked period ends in', () => {
  const today = '2026-12-23';
  expect(reportYears(today)).toStrictEqual([
    { key: 'thisYear', label: '2026' },
    { key: 'lastYear', label: '2025' },
  ]);
  // Last month is November: Pajak still counts up to today, never without December.
  for (const period of ['thisMonth', 'lastMonth', 'last7', 'thisYear', 'month:2026-03']) {
    expect(reportPeriodFor('tax', period, today)).toBe('thisYear');
  }
  expect(reportRange(reportPeriodOf('thisYear'), today).to).toBe(today);
  for (const period of ['lastYear', 'month:2025-12', 'days:2025-11-03:2025-11-10']) {
    expect(reportPeriodFor('tax', period, today)).toBe('lastYear');
  }
  expect(reportPeriodFor('tax', 'lastMonth', '2027-01-08')).toBe('lastYear');
});

test('a file names its one store, or every store', () => {
  const range = { from: '2026-11-01', to: '2026-11-30' };
  const every = reportModel(demoReport('sales', range, null, '2026-11-30'));
  expect(reportStoreText(every)).toBe('Semua toko');
  const [store] = every.stores;
  expect(reportStoreText({ ...every, stores: [store!] })).toBe(store!.name);
});

test('the jurnal names its accounts and records, and adds up to the Neraca saldo beside it', () => {
  registerMoneyCatalog({ id: idMoney, en: enMoney });
  const range = { from: '2026-11-01', to: '2026-11-30' };
  const res = withDemoJournal(demoReport('accountant', range, null, '2026-11-30'));
  const { journal, journalHint } = reportModel(res);
  expect(journalHint).toContain('setiap transaksi');
  expect(journal!.entries.map((entry) => entry.what)).toContain('Tagihan dicatat');
  expect(journal!.entries.map((entry) => entry.what)).toContain('Gaji');
  const closing = journal!.accounts.map(({ name, opening }) => ({ name, amount: opening }));
  for (const { lines } of journal!.entries) {
    for (const [at, amount] of lines) closing[at]!.amount += amount;
  }
  const [trial] = reportModel(res).tables;
  expect(closing).toEqual(
    trial!.rows.map(({ label, cells }) => ({
      name: label,
      amount: cells[0]!.value! - cells[1]!.value!,
    })),
  );
  // A year is added up by day, and says so; whoever may not take it is offered nothing.
  const year = demoReport(
    'accountant',
    { from: '2026-01-01', to: '2026-11-30' },
    null,
    '2026-11-30',
  );
  expect(reportModel(year).journalHint).toContain('per hari');
  expect(reportModel({ ...year, readsJournal: false }).journalHint).toBeNull();
});

test('Neraca saldo sets itself beside no earlier period, so its header names none', () => {
  const model = reportModel(
    demoReport('accountant', { from: '2026-11-01', to: '2026-11-30' }, null, '2026-11-30'),
  );
  expect(model.range).toBe('1\u2060–\u206030\u00a0November\u00a02026');
  expect(model.compared).toBe('');
});

test('a Laba rugi line opens records that add up to it, inside the period', () => {
  const range = { from: '2026-12-01', to: '2026-12-10' };
  const report = demoReport('profit', range, null, '2026-12-10');
  const parts = report.tables[0]!.rows.find((one) => one.key === 'parts')!;
  const opened = demoRecords(
    'profit',
    range,
    null,
    { table: 'profit', column: 'amount', row: 'parts' },
    '2026-12-10',
  ).tables[0]!;
  expect(opened.total!.values[1]).toBe(parts.values[0]);
  const from = Date.parse('2026-12-01T00:00:00+09:00');
  expect(opened.rows.every((one) => (one.values[0] ?? 0) >= from)).toBe(true);
});

test('Tutup bulan says whether the month is closed, what may be done, and when it may be closed', () => {
  const today = '2026-11-30';
  const month = (from: string, to: string, report: 'profit' | 'stores' = 'profit') =>
    reportModel(demoReport(report, { from, to }, null, today)).month;
  // September is the last closed month: it may open again.
  expect(month('2026-09-01', '2026-09-30')).toStrictEqual({
    month: '2026-09',
    name: 'September 2026',
    nextName: 'Oktober 2026',
    closed: true,
    status: 'Ditutup 6 Oktober 2026 oleh Yosua Wonda',
    action: { kind: 'reopen', label: 'Buka lagi' },
    hint: null,
  });
  // August stays closed while September is: nothing to do there.
  expect(month('2026-08-01', '2026-08-31')).toMatchObject({
    closed: true,
    action: null,
    hint: null,
  });
  // October, the first open month, may close from 5 November.
  expect(month('2026-10-01', '2026-10-31')).toMatchObject({
    closed: false,
    status: 'Belum ditutup',
    action: { kind: 'close', label: 'Tutup bulan' },
  });
  // November closes from 5 December.
  expect(month('2026-11-01', '2026-11-30')).toMatchObject({
    action: null,
    hint: 'Bisa ditutup mulai 5 Desember 2026',
  });
  // Part of a month, or a report a close does not keep, says nothing of it.
  expect(month('2026-10-01', '2026-10-15')).toBeNull();
  expect(month('2026-10-01', '2026-10-31', 'stores')).toBeNull();
});

test('Koreksi bulan lalu counts in the first open month and opens what came late', () => {
  const october = reportModel(
    demoReport('profit', { from: '2026-10-01', to: '2026-10-31' }, null, '2026-11-30'),
  );
  const table = october.tables.find((one) => one.id === 'profit')!;
  const correction = table.rows.find((row) => row.label === 'Koreksi bulan lalu')!;
  expect(correction.opens).toBe(true);
  expect(correction.cells[0]!.change).toBeNull();
  const lines = table.rows.reduce((sum, row) => sum + (row.cells[0]!.value ?? 0), 0);
  expect(table.total!.cells[0]!.value).toBe(lines);
  // A closed month carries no correction of its own.
  const september = reportModel(
    demoReport('profit', { from: '2026-09-01', to: '2026-09-30' }, null, '2026-11-30'),
  );
  expect(september.tables[0]!.rows.map((row) => row.label)).not.toContain('Koreksi bulan lalu');
});

test('last year’s December waits to be paid through January', () => {
  const months = (to: string) =>
    demoReport('tax', { from: `${to.slice(0, 4)}-01-01`, to }, null, to, [], {
      form: 'personalPt',
      pkp: false,
    }).tax!.payments.map((one) => [one.month, one.dueOn]);
  expect(months('2027-01-01')).toStrictEqual([['2026-12', '2027-01-15']]);
  expect(months('2027-01-31')).toStrictEqual([['2026-12', '2027-01-15']]);
  expect(months('2027-02-01')).toStrictEqual([['2027-01', '2027-02-15']]);
});

test('Pajak names each month and what it counts, as the business is taxed', () => {
  const range = { from: '2026-01-01', to: '2026-11-30' };
  const off = reportModel(demoReport('tax', range, null, '2026-11-30'));
  expect(off.tax).toStrictEqual({ settings: null, canChange: true, summary: null, payments: [] });
  expect(off.tables).toHaveLength(0);

  const person = reportModel(
    demoReport('tax', range, null, '2026-11-30', [], { form: 'person', pkp: false }),
  );
  expect(person.tax?.summary).toBe('Perorangan · Bukan PKP');
  const [table] = person.tables;
  expect(table!.columns.map((column) => column.header)).toEqual([
    'Omzet',
    'Kena pajak',
    'PPh final',
  ]);
  expect(table!.rows[0]!.label).toBe('Januari 2026');
  // The tax to pay leads a month on one line, not its omzet.
  expect(table!.columns[table!.lead]!.header).toBe('PPh final');
  expect(table!.note).toContain('tanggal 15 bulan berikutnya');
  // The first Rp 500 juta of the year is free: nothing taxed until the omzet passes it.
  expect(table!.rows[0]!.cells[1]!.value).toBe(0);
  expect(table!.note).toContain('Rp 500 juta');

  // A CV past its last year of PPh final: omzet only, the general rate named.
  const cv = reportModel(
    demoReport('tax', range, null, '2026-11-30', [], { form: 'cv', pkp: true, finalUntil: 2025 }),
  );
  expect(cv.tables[0]!.columns.map((column) => column.header)).toEqual(['Omzet']);
  expect(cv.tables[0]!.lead).toBe(0);
  expect(cv.tables[0]!.note).toContain('tarif PPh umum');
  expect(cv.tables[0]!.note).toContain('PPN tidak dihitung');
});

test('the demo reports agree with each other as the server’s do, and each figure opens its records', () => {
  const STORE = '01920000-0000-7000-8000-00000000d001';
  for (const [range, storeId, today] of [
    [{ from: '2026-11-01', to: '2026-11-30' }, null, '2026-12-10'],
    [{ from: '2026-12-01', to: '2026-12-10' }, null, '2026-12-10'],
    [{ from: '2026-09-01', to: '2026-09-30' }, STORE, '2026-12-10'],
    [{ from: '2025-10-01', to: '2025-10-31' }, null, '2026-12-10'],
  ] as const) {
    const reports = new Map(
      REPORTS.filter((report): report is Exclude<ReportId, 'tax'> => report !== 'tax').map(
        (report) => [report, demoReport(report, range, storeId, today, [])] as const,
      ),
    );
    const figure = (
      report: Exclude<ReportId, 'tax'>,
      table: string,
      column: string,
      rowKey?: string,
      pick: 'values' | 'before' = 'values',
    ): number => {
      const found = reports.get(report)!.tables.find((one) => one.id === table)!;
      const at = found.columns.findIndex((one) => one.id === column) - 1;
      if (rowKey !== undefined) {
        return found.rows.find((r) => r.key === rowKey || r.term === rowKey)?.[pick][at] ?? 0;
      }
      return found.total?.[pick][at] ?? found.rows.reduce((sum, r) => sum + (r[pick][at] ?? 0), 0);
    };
    const line = (name: string) => figure('profit', 'profit', 'amount', `line.${name}`);
    expect(figure('profit', 'costs', 'amount')).toBe(line('costs'));
    expect(figure('stores', 'stores', 'profit')).toBe(figure('profit', 'profit', 'amount'));
    expect(figure('stores', 'stores', 'income')).toBe(
      line('revenue') + line('sales') + line('otherIncome'),
    );
    expect(figure('sales', 'items', 'income')).toBe(line('sales'));
    expect(figure('sales', 'items', 'cost')).toBe(-line('goods'));
    expect(figure('sales', 'categories', 'income')).toBe(line('sales'));
    for (const table of ['customers', 'cashiers', 'hours']) {
      expect(figure('sales', table, 'income')).toBe(line('sales'));
      expect(figure('sales', table, 'sales')).toBe(figure('sales', 'customers', 'sales'));
    }
    expect(figure('sales', 'cashiers', 'cost')).toBe(-line('goods'));
    expect(figure('repairs', 'technicians', 'income')).toBe(line('revenue'));
    expect(figure('repairs', 'technicians', 'cost')).toBe(-line('parts'));
    expect(figure('repairs', 'repairSupplies', 'amount')).toBe(-line('supplies'));
    expect(figure('repairs', 'technicians', 'returned')).toBe(
      figure('stores', 'stores', 'returned'),
    );
    expect(figure('staff', 'staff', 'cancelled')).toBe(
      figure('repairs', 'technicians', 'cancelled'),
    );
    expect(figure('stock', 'stockLosses', 'stockLoss')).toBe(line('stock'));
    expect(figure('staff', 'staff', 'cashDifference')).toBe(line('cash'));
    expect(figure('stores', 'stores', 'cashDifference')).toBe(line('cash'));
    expect(figure('money', 'methods', 'amount')).toBe(figure('stores', 'stores', 'payments'));
    // Each method adds up over the stores, and the cash of them is what came into the drawers.
    for (const [method, column] of [
      ['cash', 'methodCash'],
      ['qris', 'methodQris'],
      ['edc', 'methodEdc'],
      ['transfer', 'methodTransfer'],
    ] as const) {
      if (storeId !== null) break;
      expect(figure('money', 'methodStores', column)).toBe(
        figure('money', 'methods', 'amount', method),
      );
    }
    expect(figure('money', 'storeCash', 'cashIn')).toBe(
      figure('money', 'methods', 'amount', 'cash'),
    );
    expect(
      ['cashOpening', 'cashIn', 'cashBanked', 'cashToOwner', 'cashOther'].reduce(
        (sum, column) => sum + figure('money', 'storeCash', column),
        0,
      ),
    ).toBe(figure('money', 'storeCash', 'cashLeft'));
    // What is owed by store is what is owed by age, and its figures add up to it.
    expect(figure('money', 'storeCredit', 'creditLeft')).toBe(figure('money', 'owed', 'unpaid'));
    expect(
      ['creditOpening', 'creditNew', 'creditPaid', 'creditOther'].reduce(
        (sum, column) => sum + figure('money', 'storeCredit', column),
        0,
      ),
    ).toBe(figure('money', 'storeCredit', 'creditLeft'));
    expect(figure('cashflow', 'cashflow', 'amount', 'flow.customers')).toBe(
      figure('stores', 'stores', 'payments'),
    );
    const asset = (term: string, pick: 'values' | 'before' = 'values') =>
      figure('balance', 'assets', 'amount', term, pick);
    expect(asset('asset.money')).toBe(figure('cashflow', 'cashflow', 'amount'));
    expect(asset('asset.money', 'before')).toBe(
      figure('cashflow', 'cashflow', 'amount', 'flow.opening'),
    );
    expect(asset('asset.receivable')).toBe(figure('money', 'owed', 'unpaid'));
    expect(figure('balance', 'debts', 'amount', 'debt.suppliers')).toBe(
      figure('money', 'suppliers', 'owed'),
    );
    expect(asset('asset.stock')).toBe(figure('stock', 'stockStores', 'stockValue'));
    // What the owner has in the business moved by the profit and what the owner put in or took.
    const equity = (pick: 'values' | 'before') =>
      figure('balance', 'equity', 'amount', undefined, pick);
    expect(equity('values') - equity('before')).toBe(
      figure('profit', 'profit', 'amount') +
        figure('cashflow', 'cashflow', 'amount', 'flow.ownerIn') +
        figure('cashflow', 'cashflow', 'amount', 'flow.ownerOut'),
    );
    const trial = reports.get('accountant')!.tables[0]!;
    expect(trial.total!.values[0]).toBe(trial.total!.values[1]);
    const opening = trial.rows.find((r) => r.term === 'acct.opening')!;
    expect((opening.values[0] ?? 0) - (opening.values[1] ?? 0)).toBe(-equity('before'));

    // Each figure that opens its records: they add up to it, or there are as many, unless cut.
    for (const [report, res] of reports) {
      for (const table of res.tables) {
        for (const column of table.columns.slice(1)) {
          if (!drillable(table.id, column.id)) continue;
          const at = table.columns.indexOf(column) - 1;
          for (const one of [...table.rows, ...(table.total === null ? [] : [table.total])]) {
            const cell = one.values[at];
            if (cell === null || cell === undefined || cell === 0) continue;
            const records = demoRecords(
              report,
              range,
              storeId,
              { table: table.id, column: column.id, row: one.key },
              today,
            );
            if (records.cut === true) continue;
            const list = records.tables[0]!;
            const own = list.columns.findIndex((c) => c.id === column.id) - 1;
            const listed =
              own >= 0
                ? list.rows.reduce((sum, r) => sum + (r.values[own] ?? 0), 0)
                : list.rows.length;
            expect({ report, table: table.id, column: column.id, row: one.key, listed }).toEqual({
              report,
              table: table.id,
              column: column.id,
              row: one.key,
              listed: cell,
            });
          }
        }
      }
    }
  }
  // Pajak's months are Laba rugi's income of those months.
  const tax = demoReport('tax', { from: '2026-01-01', to: '2026-12-10' }, null, '2026-12-10', [], {
    form: 'person',
    pkp: false,
  });
  const october = demoReport(
    'profit',
    { from: '2026-10-01', to: '2026-10-31' },
    null,
    '2026-12-10',
    [],
  );
  const income = october.tables[0]!.rows.filter((r) =>
    ['revenue', 'sales', 'otherIncome'].includes(r.key),
  ).reduce((sum, r) => sum + (r.values[0] ?? 0), 0);
  expect(tax.tables[0]!.rows.find((r) => r.key === '2026-10')!.values[0]).toBe(income);
});

test('Kartu stok reads by what is left, names it, and says when to pick a store', () => {
  const range = { from: '2026-12-01', to: '2026-12-22' };
  const card = (storeId: string | null) =>
    reportModel(demoReport('stock', range, storeId, '2026-12-22')).tables.find(
      (table) => table.id === 'stockCard',
    )!;
  const stores = card(null);
  expect(stores.columns[stores.lead]!.header).toBe('Stok akhir');
  expect(stores.leadNamed).toBe(true);
  expect(stores.label.header).toBe('Toko');
  expect(stores.note).toContain('Pilih satu toko');
  const parts = card(stores.rows[0]!.key);
  expect(parts.label.header).toBe('Barang');
  expect(parts.note).toBe(
    'Tidak termasuk stok rusak. Stok awal termasuk hitungan pertama setiap barang.',
  );
  // Every row, and the total, adds up; a shortfall reads with a true minus sign.
  for (const row of [...parts.rows, parts.total!]) {
    const [opening, cameIn, wentOut, recounted, closing] = row.cells.map((cell) => cell.value!);
    expect(opening! + cameIn! - wentOut! + recounted!, row.label).toBe(closing);
  }
  expect(parts.total!.cells[3]!.text).toMatch(/^\u2212\d/);
  expect(parts.total!.cells.map((cell) => cell.value)).toStrictEqual(
    stores.rows[0]!.cells.map((cell) => cell.value),
  );
});

test('a loss carries the same minus sign in rupiah, in percent and in a count', () => {
  expect(reportValueText('rupiah', -5_000).replace(/\s/g, ' ')).toBe('−Rp 5.000');
  expect(reportValueText('permille', -2_240)).toBe('−224%');
  expect(reportValueText('permille', -125)).toBe('−12,5%');
  expect(reportValueText('count', -3)).toBe('−3');
});
