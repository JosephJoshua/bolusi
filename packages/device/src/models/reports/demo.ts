// Laporan for the web preview and screenshots: two stores' month as the server would count it,
// scaled to the period asked, so every column, comparison and empty case can be seen. NODE-SAFE.
import {
  comparedPeriod,
  monthAfter,
  paysFinal,
  PPH_FINAL_PERMILLE,
  PPH_FREE_OMZET,
  type TaxSettings,
  monthRule,
  monthStart,
  wholeMonth,
  type ReportOpen,
  type ReportId,
  type ReportRes,
  type ReportRow,
  type ReportTable,
  type ReportTerm,
} from '@bolusi/schemas';

const STORES = [
  { id: '01920000-0000-7000-8000-00000000d002', name: 'Toko Abepura' },
  { id: '01920000-0000-7000-8000-00000000d001', name: 'Toko Sorong Kota' },
] as const;

function daysIn(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

function row(
  key: string,
  label: string,
  values: (number | null)[],
  before: (number | null)[],
  term?: ReportTerm,
): ReportRow {
  return { key, label, ...(term === undefined ? {} : { term }), values, before };
}

function storesTable(stores: readonly (typeof STORES)[number][], scale: number): ReportTable {
  const r = (n: number) => Math.round((n * scale) / 1000) * 1000;
  const figures: Record<string, { now: number[]; before: number[] }> = {
    [STORES[0].id]: {
      now: [r(48_350_000), r(51_200_000), r(14_870_000), 0, Math.round(212 * scale), -r(35_000)],
      before: [r(44_100_000), r(46_800_000), r(15_420_000), 0, Math.round(198 * scale), 0],
    },
    [STORES[1].id]: {
      now: [r(29_640_000), r(31_050_000), r(6_210_000), 0, Math.round(131 * scale), r(12_000)],
      before: [r(31_900_000), r(33_300_000), r(8_950_000), 0, Math.round(140 * scale), -r(20_000)],
    },
  };
  const margin = (cells: number[]) =>
    cells[1] === 0 ? 0 : Math.round(((cells[2] ?? 0) * 1000) / (cells[1] ?? 1));
  for (const one of Object.values(figures)) {
    one.now[3] = margin(one.now);
    one.before[3] = margin(one.before);
  }
  const rows = stores.map((store) =>
    row(store.id, store.name, figures[store.id]!.now, figures[store.id]!.before),
  );
  const sum = (pick: 'values' | 'before') =>
    rows[0]![pick].map((_, i) =>
      i === 3 ? 0 : rows.reduce((total, one) => total + (one[pick][i] ?? 0), 0),
    );
  const total = sum('values');
  const totalBefore = sum('before');
  total[3] = margin(total);
  totalBefore[3] = margin(totalBefore);
  return {
    id: 'stores',
    columns: [
      { id: 'store', unit: 'text', compares: false },
      { id: 'payments', unit: 'rupiah', compares: true },
      { id: 'income', unit: 'rupiah', compares: true },
      { id: 'profit', unit: 'rupiah', compares: true },
      { id: 'margin', unit: 'permille', compares: true },
      { id: 'returned', unit: 'count', compares: true },
      { id: 'cashDifference', unit: 'rupiah', compares: true },
    ],
    rows,
    total: rows.length > 1 ? row('', 'Total', total, totalBefore, 'total') : null,
    snapshot: false,
  };
}

function profitTables(scale: number): ReportTable[] {
  const r = (n: number) => Math.round((n * scale) / 1000) * 1000;
  const lines = [
    ['revenue', 61_450_000, 59_800_000],
    ['sales', 18_900_000, 18_400_000],
    ['otherIncome', 1_900_000, 1_900_000],
    ['parts', -24_800_000, -23_900_000],
    ['goods', -11_300_000, -11_000_000],
    ['costs', -9_662_000, -5_520_000],
    ['salaries', -15_200_000, -15_200_000],
    ['stock', -185_000, -90_000],
    ['cash', -23_000, -20_000],
  ] as const;
  const rows = lines.map(([line, now, before]) =>
    row(line, '', [r(now)], [r(before)], `line.${line}`),
  );
  const sum = (pick: 'values' | 'before') =>
    rows.reduce((total, one) => total + (one[pick][0] ?? 0), 0);
  return [
    {
      id: 'profit',
      columns: [
        { id: 'line', unit: 'text', compares: false },
        { id: 'amount', unit: 'rupiah', compares: true },
      ],
      rows,
      total: row('', 'Total', [sum('values')], [sum('before')], 'netProfit'),
      snapshot: false,
    },
    {
      id: 'unpriced',
      columns: [
        { id: 'item', unit: 'text', compares: false },
        { id: 'pieces', unit: 'count', compares: false },
      ],
      rows: [row('u1', 'Baterai Vivo Y12', [3], [null])],
      total: null,
      snapshot: false,
    },
  ];
}

function balanceTables(share: number): ReportTable[] {
  const r = (n: number) => Math.round((n * share) / 1000) * 1000;
  const section = (
    id: 'assets' | 'debts',
    total: 'assetsTotal' | 'debtsTotal',
    lines: readonly (readonly [ReportTerm, number, number])[],
  ): ReportTable => {
    const rows = lines.map(([term, now, before]) => row(term, '', [r(now)], [r(before)], term));
    const sum = (pick: 'values' | 'before') =>
      rows.reduce((all, one) => all + (one[pick][0] ?? 0), 0);
    return {
      id,
      columns: [
        { id: 'line', unit: 'text', compares: false },
        { id: 'amount', unit: 'rupiah', compares: true },
      ],
      rows,
      total: row('', 'Total', [sum('values')], [sum('before')], total),
      snapshot: true,
    };
  };
  const assets = section('assets', 'assetsTotal', [
    ['asset.money', 18_450_000, 16_200_000],
    ['asset.receivable', 3_600_000, 2_950_000],
    ['asset.advances', 1_250_000, 1_500_000],
    ['asset.stock', 96_400_000, 91_800_000],
  ]);
  const debts = section('debts', 'debtsTotal', [
    ['debt.suppliers', 17_130_000, 15_600_000],
    ['debt.deposits', 2_150_000, 1_900_000],
  ]);
  const owner = (pick: 'values' | 'before') =>
    (assets.total![pick][0] ?? 0) - (debts.total![pick][0] ?? 0);
  return [
    assets,
    debts,
    {
      id: 'equity',
      columns: assets.columns,
      rows: [
        row('assetsTotal', '', assets.total!.values, assets.total!.before, 'assetsTotal'),
        row(
          'debtsTotal',
          '',
          [-(debts.total!.values[0] ?? 0)],
          [-(debts.total!.before[0] ?? 0)],
          'debtsTotal',
        ),
      ],
      total: row('', 'Total', [owner('values')], [owner('before')], 'equity.owner'),
      snapshot: true,
    },
  ];
}

function cashflowTables(scale: number, share: number): ReportTable[] {
  const r = (n: number) => Math.round(n / 1000) * 1000;
  const lines: readonly (readonly [ReportTerm, number, number])[] = [
    ['flow.opening', 16_200_000 * share, 14_900_000 * share],
    ['flow.customers', 76_600_000 * scale, 74_100_000 * scale],
    ['flow.otherIncome', 1_900_000 * scale, 1_900_000 * scale],
    ['flow.ownerIn', 2_000_000 * scale, 1_000_000 * scale],
    ['flow.ownerOut', -14_000_000 * scale, -16_000_000 * scale],
    ['flow.costs', -9_662_000 * scale, -5_520_000 * scale],
    ['flow.salaries', -15_200_000 * scale, -15_200_000 * scale],
    ['flow.advances', 250_000 * scale, -300_000 * scale],
    ['flow.suppliers', -39_615_000 * scale, -38_960_000 * scale],
    ['flow.cash', -23_000 * scale, -20_000 * scale],
  ];
  const rows = lines.map(([term, now, before]) => row(term, '', [r(now)], [r(before)], term));
  const sum = (pick: 'values' | 'before') =>
    rows.reduce((all, one) => all + (one[pick][0] ?? 0), 0);
  return [
    {
      id: 'cashflow',
      columns: [
        { id: 'line', unit: 'text', compares: false },
        { id: 'amount', unit: 'rupiah', compares: true },
      ],
      rows,
      total: row('', 'Total', [sum('values')], [sum('before')], 'flow.closing'),
      snapshot: false,
    },
  ];
}

function accountantTables(scale: number, share: number): ReportTable[] {
  const r = (n: number) => Math.round(n / 1000) * 1000;
  // Debit positive, credit negative: balances at the end, income and costs of the days.
  const lines: (readonly [string, string, ReportTerm | undefined, number])[] = [
    ['cash', '', 'acct.cash', r(12_450_000 * share)],
    ['account:bca', 'BCA Toko', undefined, r(6_000_000 * share)],
    ['receivable', '', 'acct.receivable', r(3_600_000 * share)],
    ['advances', '', 'acct.advances', r(1_250_000 * share)],
    ['stock', '', 'acct.stock', r(96_400_000 * share)],
    ['suppliers', '', 'acct.suppliers', -r(17_130_000 * share)],
    ['deposits', '', 'acct.deposits', -r(2_150_000 * share)],
    ['draw', '', 'acct.draw', r(12_000_000 * scale)],
    ['revenue', '', 'line.revenue', -r(61_450_000 * scale)],
    ['sales', '', 'line.sales', -r(18_900_000 * scale)],
    ['otherIncome', '', 'line.otherIncome', -r(1_900_000 * scale)],
    ['parts', '', 'line.parts', r(24_800_000 * scale)],
    ['goods', '', 'line.goods', r(11_300_000 * scale)],
    ['costs', '', 'line.costs', r(9_662_000 * scale)],
    ['salaries', '', 'line.salaries', r(15_200_000 * scale)],
    ['stock-loss', '', 'line.stock', r(185_000 * scale)],
    ['cash-diff', '', 'line.cash', r(23_000 * scale)],
  ];
  lines.push(['opening', '', 'acct.opening', -lines.reduce((sum, line) => sum + line[3], 0)]);
  const rows = lines.map(([key, label, term, balance]) =>
    row(key, label, [Math.max(balance, 0), Math.max(-balance, 0)], [null, null], term),
  );
  const debit = rows.reduce((sum, one) => sum + (one.values[0] ?? 0), 0);
  return [
    {
      id: 'trial',
      columns: [
        { id: 'account', unit: 'text', compares: false },
        { id: 'debit', unit: 'rupiah', compares: false },
        { id: 'credit', unit: 'rupiah', compares: false },
      ],
      rows,
      total: row('', 'Total', [debit, debit], [null, null], 'total'),
      snapshot: true,
    },
  ];
}

function moneyTables(scale: number): ReportTable[] {
  const r = (n: number) => Math.round((n * scale) / 1000) * 1000;
  const methods = [
    ['cash', r(41_200_000), r(43_900_000)],
    ['qris', r(27_450_000), r(22_800_000)],
    ['transfer', r(5_240_000), r(4_000_000)],
    ['edc', r(4_100_000), r(5_300_000)],
  ] as const; // largest first, as the server lists them
  const total = methods.reduce((sum, [, now]) => sum + now, 0);
  const totalBefore = methods.reduce((sum, [, , before]) => sum + before, 0);
  const share = (part: number, whole: number) =>
    whole === 0 ? 0 : Math.round((part * 1000) / whole);
  return [
    {
      id: 'methods',
      columns: [
        { id: 'method', unit: 'text', compares: false },
        { id: 'amount', unit: 'rupiah', compares: true },
        { id: 'share', unit: 'permille', compares: true },
      ],
      rows: methods.map(([method, now, before]) =>
        row(
          method,
          method,
          [now, share(now, total)],
          [before, share(before, totalBefore)],
          `method.${method}`,
        ),
      ),
      total: row('', 'Total', [total, 1000], [totalBefore, 1000], 'total'),
      snapshot: false,
    },
    {
      id: 'owed',
      columns: [
        { id: 'age', unit: 'text', compares: false },
        { id: 'unpaid', unit: 'rupiah', compares: false },
        { id: 'records', unit: 'count', compares: false },
      ],
      rows: [
        row('age.upTo30', 'age.upTo30', [2_350_000, 6], [null, null], 'age.upTo30'),
        row('age.upTo60', 'age.upTo60', [850_000, 2], [null, null], 'age.upTo60'),
        row('age.upTo90', 'age.upTo90', [0, 0], [null, null], 'age.upTo90'),
        row('age.over90', 'age.over90', [400_000, 1], [null, null], 'age.over90'),
      ],
      total: row('', 'Total', [3_600_000, 9], [null, null], 'total'),
      snapshot: true,
    },
    {
      id: 'suppliers',
      columns: [
        { id: 'supplier', unit: 'text', compares: false },
        { id: 'owed', unit: 'rupiah', compares: false },
        { id: 'notDue', unit: 'rupiah', compares: false },
        { id: 'late30', unit: 'rupiah', compares: false },
        { id: 'late60', unit: 'rupiah', compares: false },
        { id: 'lateMore', unit: 'rupiah', compares: false },
      ],
      rows: [
        row('s1', 'CV Sinar Jaya Sparepart Jayapura', [12_400_000, 8_100_000, 4_300_000, 0, 0], []),
        row('s2', 'Mega Cell Makassar', [3_750_000, 0, 1_250_000, 2_500_000, 0], []),
        row('s3', 'Toko Bintang Aksesoris', [980_000, 980_000, 0, 0, 0], []),
      ].map((one) => ({ ...one, before: one.values.map(() => null) })),
      total: row(
        '',
        'Total',
        [17_130_000, 9_080_000, 5_550_000, 2_500_000, 0],
        [null, null, null, null, null],
        'total',
      ),
      snapshot: true,
    },
  ];
}

/** Rows of sold pieces, money taken and cost: profit and margin follow, and a total of them all. */
function soldTable(
  id: 'items' | 'categories' | 'technicians',
  label: 'item' | 'category' | 'technician',
  scale: number,
  lines: readonly (readonly [
    string,
    string,
    number,
    number,
    number | null,
    number,
    number,
    number | null,
    ReportTerm?,
  ])[],
  extra?: 'cancelled',
): ReportTable {
  const r = (n: number) => Math.round((n * scale) / 1000) * 1000;
  const c = (n: number) => Math.round(n * scale);
  const figures = (count: number, income: number, cost: number | null) => {
    const profit = cost === null ? null : income - cost;
    const margin = profit === null || income === 0 ? null : Math.round((profit * 1000) / income);
    return [count, income, cost, profit, margin];
  };
  const rows = lines.map(
    ([key, name, count, income, cost, beforeCount, beforeIncome, beforeCost, term]) =>
      row(
        key,
        name,
        [
          ...figures(c(count), r(income), cost === null ? null : r(cost)),
          ...(extra ? [count % 3] : []),
        ],
        [
          ...figures(c(beforeCount), r(beforeIncome), beforeCost === null ? null : r(beforeCost)),
          ...(extra ? [beforeCount % 4] : []),
        ],
        term,
      ),
  );
  const sum = (pick: 'values' | 'before') => {
    // A part with no price yet leaves the total's cost and profit unknown, as the server does.
    const priced = rows.every((one) => one[pick][2] !== null);
    const add = (i: number) => rows.reduce((total, one) => total + (one[pick][i] ?? 0), 0);
    const income = add(1);
    const profit = add(3);
    return [
      add(0),
      income,
      priced ? add(2) : null,
      priced ? profit : null,
      !priced || income === 0 ? null : Math.round((profit * 1000) / income),
      ...(extra ? [add(5)] : []),
    ];
  };
  return {
    id,
    columns: [
      { id: label, unit: 'text', compares: false },
      { id: id === 'technicians' ? 'returned' : 'sold', unit: 'count', compares: true },
      { id: 'income', unit: 'rupiah', compares: true },
      { id: 'cost', unit: 'rupiah', compares: true },
      { id: 'profit', unit: 'rupiah', compares: true },
      { id: 'margin', unit: 'permille', compares: true },
      ...(extra ? [{ id: extra, unit: 'count' as const, compares: true }] : []),
    ],
    rows,
    total: row('', 'Total', sum('values'), sum('before'), 'total'),
    snapshot: false,
  };
}

function salesTables(scale: number): ReportTable[] {
  return [
    soldTable('items', 'item', scale, [
      ['i1', 'Tempered glass 9D Samsung A15', 148, 5_180_000, 1_480_000, 131, 4_585_000, 1_310_000],
      [
        'i2',
        'Charger Vivo 33W Flash Charge Original',
        37,
        4_440_000,
        2_960_000,
        41,
        4_920_000,
        3_280_000,
      ],
      ['i3', 'Case silikon iPhone 13 bening', 64, 3_200_000, 1_280_000, 52, 2_600_000, 1_040_000],
      ['i4', 'Kabel data Type-C 1 m', 58, 2_320_000, 870_000, 66, 2_640_000, 990_000],
      ['i5', 'Earphone Oppo MH151', 21, 1_470_000, 840_000, 19, 1_330_000, 760_000],
      ['others', 'others', 96, 3_850_000, 1_920_000, 88, 3_520_000, 1_760_000, 'others'],
    ]),
    soldTable('categories', 'category', scale, [
      ['c1', 'Pelindung layar', 148, 5_180_000, 1_480_000, 131, 4_585_000, 1_310_000],
      ['c2', 'Charger dan kabel', 95, 6_760_000, 3_830_000, 107, 7_560_000, 4_270_000],
      ['c3', 'Case', 64, 3_200_000, 1_280_000, 52, 2_600_000, 1_040_000],
      ['c4', 'Audio', 21, 1_470_000, 840_000, 19, 1_330_000, 760_000],
      ['none', 'none', 96, 3_850_000, 1_920_000, 88, 3_520_000, 1_760_000, 'noCategory'],
    ]),
  ];
}

function repairTables(scale: number): ReportTable[] {
  const c = (n: number) => Math.round(n * scale);
  const types = [
    ['lcd', 'Ganti LCD', 96, 88],
    ['battery', 'Ganti baterai', 61, 70],
    ['port', 'Ganti konektor cas', 38, 35],
    ['software', 'Instal ulang', 33, 29],
    ['water', 'Servis kena air', 12, 9],
  ] as const;
  const returned = 212;
  const share = (n: number) => Math.round((n * 1000) / returned);
  return [
    soldTable(
      'technicians',
      'technician',
      scale,
      [
        ['t1', 'Yohanis Wenda', 88, 21_340_000, 7_920_000, 81, 19_200_000, 7_350_000],
        ['t2', 'Ferdinand Rumbiak', 74, 17_050_000, 6_110_000, 70, 16_400_000, 6_020_000],
        ['t3', 'Agustina Mansawan', 50, 10_820_000, 3_870_000, 47, 11_200_000, 4_100_000],
      ],
      'cancelled',
    ),
    {
      id: 'repairTypes',
      columns: [
        { id: 'repairType', unit: 'text', compares: false },
        { id: 'returned', unit: 'count', compares: true },
        { id: 'share', unit: 'permille', compares: true },
      ],
      rows: types.map(([key, name, now, before]) =>
        row(key, name, [c(now), share(now)], [c(before), share(before)]),
      ),
      total: null,
      snapshot: false,
    },
  ];
}

/** Sums each column of the rows, for a demo total row. */
function totalOf(rows: readonly ReportRow[]): ReportRow {
  const add = (pick: 'values' | 'before') =>
    rows[0]![pick].map((_, i) => rows.reduce((total, one) => total + (one[pick][i] ?? 0), 0));
  return row('', 'Total', add('values'), add('before'), 'total');
}

function staffTables(scale: number): ReportTable[] {
  const r = (n: number) => Math.round((n * scale) / 1000) * 1000;
  // Selisih kas, Potongan harga, Kas dibatalkan, Batal, Ke Rusak, Kurang saat dihitung, Ditolak.
  const people = [
    [
      's1',
      'Maria Kaisiepo',
      [-r(85_000), r(150_000), 3, 0, 0, 2, 1],
      [-r(20_000), r(100_000), 1, 0, 0, 0, 0],
    ],
    ['t2', 'Ferdinand Rumbiak', [0, r(250_000), 0, 2, 3, 0, 0], [0, r(300_000), 0, 1, 1, 0, 2]],
    ['t1', 'Yohanis Wenda', [0, r(50_000), 0, 1, 2, 0, 0], [0, 0, 0, 0, 1, 0, 0]],
    ['s2', 'Agustina Mansawan', [r(12_000), 0, 1, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 1]],
  ] as const;
  // Counts stay as they are: a few slips a month read the same for any period shown.
  const rows = people.map(([key, name, now, before]) => row(key, name, [...now], [...before]));
  return [
    {
      id: 'staff',
      columns: [
        { id: 'person', unit: 'text', compares: false },
        { id: 'cashDifference', unit: 'rupiah', compares: true },
        { id: 'discounts', unit: 'rupiah', compares: true },
        { id: 'voided', unit: 'count', compares: true },
        { id: 'cancelled', unit: 'count', compares: true },
        { id: 'damaged', unit: 'count', compares: true },
        { id: 'countedShort', unit: 'count', compares: true },
        { id: 'refused', unit: 'count', compares: true },
      ],
      rows,
      total: totalOf(rows),
      snapshot: false,
    },
  ];
}

function stockTables(stores: readonly (typeof STORES)[number][], scale: number): ReportTable[] {
  const r = (n: number) => Math.round((n * scale) / 1000) * 1000;
  const held: Record<string, { now: number[]; before: number[]; loss: [number, number] }> = {
    [STORES[0].id]: {
      now: [1_284, 96_450_000, 7],
      before: [1_236, 91_800_000, 4],
      loss: [-r(185_000), -r(240_000)],
    },
    [STORES[1].id]: {
      now: [742, 51_120_000, 2],
      before: [781, 54_300_000, 3],
      loss: [-r(60_000), r(15_000)],
    },
  };
  const storeRows = stores.map((store) =>
    row(store.id, store.name, held[store.id]!.now, held[store.id]!.before),
  );
  const lossRows = stores.map((store) =>
    row(store.id, store.name, [held[store.id]!.loss[0]], [held[store.id]!.loss[1]]),
  );
  const slow = [
    ['k1', 'LCD Samsung A10 OLED', 6, 2_700_000, 214],
    ['k2', 'Baterai iPhone 7', 9, 1_620_000, 176],
    ['k3', 'Flexible on/off Oppo A3s', 14, 420_000, 133],
    ['k4', 'Kaca kamera Vivo Y12', 11, 165_000, 98],
  ] as const;
  return [
    {
      id: 'stockStores',
      columns: [
        { id: 'store', unit: 'text', compares: false },
        { id: 'pieces', unit: 'count', compares: true },
        { id: 'stockValue', unit: 'rupiah', compares: true },
        { id: 'rusakPieces', unit: 'count', compares: true },
      ],
      rows: storeRows,
      total: storeRows.length > 1 ? totalOf(storeRows) : null,
      snapshot: true,
    },
    {
      id: 'stockLosses',
      columns: [
        { id: 'store', unit: 'text', compares: false },
        { id: 'stockLoss', unit: 'rupiah', compares: true },
      ],
      rows: lossRows,
      total: lossRows.length > 1 ? totalOf(lossRows) : null,
      snapshot: false,
    },
    {
      id: 'slowItems',
      columns: [
        { id: 'item', unit: 'text', compares: false },
        { id: 'pieces', unit: 'count', compares: false },
        { id: 'stockValue', unit: 'rupiah', compares: false },
        { id: 'lastMoved', unit: 'days', compares: false },
      ],
      rows: slow.map(([key, name, pieces, value, days]) =>
        row(key, name, [pieces, value, days], [null, null, null]),
      ),
      total: null,
      snapshot: true,
    },
  ];
}

/** The demo business's first month, and the months its owner has closed (oldest first). */
const DEMO_FIRST_MONTH = '2026-08';
export const DEMO_CLOSED_MONTHS: readonly string[] = ['2026-08', '2026-09'];
const CORRECTED_MONTH = '2026-10';

/** The reports a closed month keeps, which alone say whether it is closed. */
const KEPT: ReadonlySet<ReportId> = new Set(['profit', 'balance', 'cashflow', 'accountant']);

/**
 * Tutup bulan as the server would add it: a whole month says whether it is closed, and October's
 * Laba rugi carries a late supplier bill for September as Koreksi bulan lalu.
 */
function withMonth(res: ReportRes, closed: readonly string[], scale: number): ReportRes {
  const month = wholeMonth(res.from, res.to);
  const last = closed.at(-1);
  const firstOpen = last === undefined ? DEMO_FIRST_MONTH : monthAfter(last);
  const profit = res.tables.find((table) => table.id === 'profit');
  // October was the first open month when the late bill came: closed or not, it keeps the line.
  const corrected =
    profit?.total != null && res.from === monthStart(CORRECTED_MONTH)
      ? res.tables.map((table) => {
          if (table !== profit || table.total === null) return table;
          const correction = -Math.round((412_000 * scale) / 1000) * 1000;
          return {
            ...table,
            rows: [...table.rows, row('correction', '', [correction], [0], 'line.correction')],
            total: {
              ...table.total,
              values: [(table.total.values[0] ?? 0) + correction],
            },
          };
        })
      : res.tables;
  if (month === null || !KEPT.has(res.report)) return { ...res, tables: corrected };
  return {
    ...res,
    tables: corrected,
    month: {
      month,
      ...(closed.includes(month)
        ? { closed: { at: Date.parse(`${monthAfter(month)}-06T01:30:00Z`), by: 'Yosua Wonda' } }
        : {}),
      ...monthRule(month, closed, firstOpen, res.today),
    },
  };
}

/** A demo report as the server would answer it, for every store or one. */
export function demoReport(
  report: ReportId,
  range: { readonly from: string; readonly to: string },
  storeId: string | null,
  today: string,
  closed: readonly string[] = DEMO_CLOSED_MONTHS,
  tax: TaxSettings | null = null,
): ReportRes {
  if (report === 'tax') return taxReport(range, today, tax);
  return withMonth(countedReport(report, range, storeId, today), closed, scaleOf(range, storeId));
}

/** Both stores' omzet each month of the year, as the server would count Pajak. */
const DEMO_OMZET = [
  71_400_000, 68_900_000, 74_200_000, 79_800_000, 83_100_000, 80_600_000, 86_300_000, 88_900_000,
  84_700_000, 82_350_000, 79_480_000, 92_000_000,
];

function taxReport(
  range: { readonly from: string; readonly to: string },
  today: string,
  settings: TaxSettings | null,
): ReportRes {
  const compared = comparedPeriod(range.from, range.to);
  const base = {
    report: 'tax' as const,
    from: range.from,
    to: range.to,
    beforeFrom: compared.from,
    beforeTo: compared.to,
    stores: [...STORES].sort((a, b) => a.name.localeCompare(b.name)),
    today,
    tax: { settings, canChange: true },
  };
  if (settings === null) return { ...base, tables: [] };
  const year = Number(range.to.slice(0, 4));
  const final = paysFinal(settings, year);
  const free = settings.form === 'person' ? PPH_FREE_OMZET : 0;
  let before = 0;
  const totals = [0, 0, 0];
  // A year back the stores took a little less each month.
  const scale = year < Number(today.slice(0, 4)) ? 0.85 : 1;
  const rows = DEMO_OMZET.slice(0, Number(range.to.slice(5, 7))).map((full, index) => {
    const omzet = Math.round((full * scale) / 10_000) * 10_000;
    const after = before + omzet;
    const taxable = Math.max(0, after - free) - Math.max(0, before - free);
    before = after;
    const pph = Math.floor((taxable * PPH_FINAL_PERMILLE) / 1000);
    totals[0]! += omzet;
    totals[1]! += taxable;
    totals[2]! += pph;
    const month = `${String(year)}-${String(index + 1).padStart(2, '0')}`;
    return row(
      month,
      '',
      final ? [omzet, taxable, pph] : [omzet],
      final ? [null, null, null] : [null],
    );
  });
  const figure = (id: 'omzet' | 'taxable' | 'pph') =>
    ({ id, unit: 'rupiah', compares: false }) as const;
  return {
    ...base,
    tables: [
      {
        id: 'tax',
        columns: [
          { id: 'month', unit: 'text', compares: false },
          figure('omzet'),
          ...(final ? [figure('taxable'), figure('pph')] : []),
        ],
        rows,
        total: row(
          '',
          'Total',
          final ? totals : [totals[0]!],
          final ? [null, null, null] : [null],
          'total',
        ),
        snapshot: false,
      },
    ],
  };
}

function scaleOf(range: { readonly from: string; readonly to: string }, storeId: string | null) {
  const stores = STORES.filter((store) => storeId === null || store.id === storeId);
  return (daysIn(range.from, range.to) / 30) * (stores.length / STORES.length);
}

function countedReport(
  report: ReportId,
  range: { readonly from: string; readonly to: string },
  storeId: string | null,
  today: string,
): ReportRes {
  const days = daysIn(range.from, range.to);
  const compared = comparedPeriod(range.from, range.to);
  const stores = STORES.filter((store) => storeId === null || store.id === storeId);
  const scale = (days / 30) * (stores.length / STORES.length);
  return {
    report,
    from: range.from,
    to: range.to,
    beforeFrom: compared.from,
    beforeTo: compared.to,
    stores: [...STORES]
      .filter((store) => stores.includes(store))
      .sort((a, b) => a.name.localeCompare(b.name)),
    today,
    tables:
      report === 'stores'
        ? [storesTable(stores, days / 30)]
        : report === 'profit'
          ? profitTables(scale)
          : report === 'balance'
            ? balanceTables(stores.length / STORES.length)
            : report === 'cashflow'
              ? cashflowTables(scale, stores.length / STORES.length)
              : report === 'accountant'
                ? accountantTables(scale, stores.length / STORES.length)
                : report === 'sales'
                  ? salesTables(scale)
                  : report === 'repairs'
                    ? repairTables(scale)
                    : report === 'staff'
                      ? staffTables(scale)
                      : report === 'stock'
                        ? stockTables(stores, scale)
                        : moneyTables(scale),
  };
}

/** The records behind one demo figure, as the server would list them: a few, newest first. */
export function demoRecords(
  report: ReportId,
  range: { readonly from: string; readonly to: string },
  storeId: string | null,
  open: ReportOpen,
  today: string,
): ReportRes {
  const base = countedReport(report, range, storeId, today);
  const end = Date.parse(`${range.to < today ? range.to : today}T12:00:00+09:00`);
  const several =
    storeId === null &&
    !((open.table === 'stores' || open.table === 'stockLosses') && open.row !== '');
  // Debts name no person; a person's own list does not repeat them.
  const onePerson =
    ((open.table === 'staff' || open.table === 'technicians') && open.row !== '') ||
    open.table === 'owed' ||
    open.table === 'suppliers' ||
    open.table === 'stockLosses';
  const people = ['Maria Kaisiepo', 'Ferdinand Rumbiak', 'Yohanis Wenda'];
  // Inside the period, however short: newest at its end, the rest a few hours apart.
  const start = Date.parse(`${range.from}T08:00:00+09:00`);
  const at = (index: number) =>
    Math.max(start + index * 60_000, end - index * 5 * 3_600_000 - (index % 3) * 1_140_000);
  const where = (index: number, what: string | null) =>
    [what, several ? STORES[index % 2]!.name : null, onePerson ? null : people[index % 3]!]
      .filter((part): part is string => part !== null)
      .join(' · ');
  const record = (
    index: number,
    label: string,
    values: number[],
    what: string | null = null,
    term?: ReportTerm,
  ): ReportRow => ({
    ...row(
      `r${String(index)}`,
      label,
      [at(index), ...values],
      [null, ...values.map(() => null)],
      term,
    ),
    detail: where(index, what),
  });
  const columns: ReportTable['columns'] = [
    { id: 'record', unit: 'text', compares: false },
    { id: 'when', unit: 'time', compares: false },
  ];
  const phones = ['Samsung A15', 'Oppo A3s', 'iPhone 11', 'Vivo Y12', 'Redmi Note 10'];
  let rows: ReportRow[];
  switch (open.column) {
    case 'returned':
    case 'cancelled':
      rows = Array.from({ length: 8 }, (_, i) =>
        record(i, `K-${String(1287 - i * 3).padStart(5, '0')}`, [], phones[i % phones.length]!),
      );
      break;
    case 'unpaid':
    case 'records':
      columns.push({ id: 'unpaid', unit: 'rupiah', compares: false });
      rows = [450_000, 125_000, 300_000].map((value, i) =>
        record(i, `K-${String(1102 + i * 17).padStart(5, '0')}`, [value], null),
      );
      break;
    case 'owed':
    case 'notDue':
    case 'late30':
    case 'late60':
    case 'lateMore':
      columns.push({ id: open.column, unit: 'rupiah', compares: false });
      rows = [2_400_000, 850_000].map((value, i) =>
        record(i, `INV-${String(5531 - i * 40)}`, [value], open.row === '' ? 'Jaya Cell' : null),
      );
      break;
    case 'sold':
    case 'income':
      if (open.table === 'technicians') {
        columns.push({ id: 'income', unit: 'rupiah', compares: false });
        rows = [350_000, 850_000, 150_000].map((value, i) =>
          record(i, `K-${String(1290 - i * 2).padStart(5, '0')}`, [value], phones[i]!),
        );
        break;
      }
      columns.push(
        { id: 'sold', unit: 'count', compares: false },
        { id: 'income', unit: 'rupiah', compares: false },
      );
      rows = Array.from({ length: 6 }, (_, i) =>
        record(
          i,
          `J-${String(4410 - i * 7)}`,
          [1 + (i % 2), (1 + (i % 2)) * 35_000],
          open.table === 'items' && open.row !== '' ? null : 'Tempered glass 9D Samsung A15',
        ),
      );
      break;
    case 'cashDifference':
      columns.push({ id: 'cashDifference', unit: 'rupiah', compares: false });
      rows = [-25_000, 12_000, -60_000].map((value, i) =>
        record(i, '', [value], null, 'record.cashCount'),
      );
      break;
    case 'damaged':
    case 'countedShort':
      columns.push({ id: open.column, unit: 'count', compares: false });
      rows = ['LCD Samsung A10 OLED', 'Flexible on/off Oppo A3s'].map((name, i) =>
        record(i, name, [1 + i]),
      );
      break;
    case 'stockLoss':
      columns.push({ id: 'stockLoss', unit: 'rupiah', compares: false });
      rows = (
        [
          [-185_000, 'LCD Samsung A10 OLED', 'record.count'],
          [45_000, 'Flexible on/off Oppo A3s', 'record.count'],
          [-120_000, 'Baterai iPhone 11', 'record.lost'],
          [-30_000, 'RTR-0042', 'record.credit'],
        ] as const
      ).map(([value, what, term], i) => record(i, '', [value], what, term));
      break;
    default:
      if (open.table === 'profit') {
        // The records add up to the line they open, as the server's do.
        columns.push({ id: 'amount', unit: 'rupiah', compares: false });
        const line = base.tables
          .find((table) => table.id === 'profit')
          ?.rows.find((one) => one.key === open.row)?.values[0];
        const whole = line ?? -405_000;
        const first = Math.round((whole * 0.45) / 1000) * 1000;
        const second = Math.round((whole * 0.3) / 1000) * 1000;
        rows = (
          [
            ['K-01290', first, 'LCD Samsung A10 OLED'],
            ['K-01288', second, 'Baterai iPhone 11'],
            ['K-01286', whole - first - second, 'Flexible on/off Oppo A3s'],
          ] as const
        ).map(([label, value, what], i) => record(i, label, [value], what));
        break;
      }
      columns.push({
        id: open.column === 'discounts' || open.column === 'payments' ? open.column : 'amount',
        unit: 'rupiah',
        compares: false,
      });
      rows = [350_000, 1_250_000, 150_000, 475_000, 90_000, 2_100_000, 600_000].map((value, i) =>
        record(i, `K-${String(1290 - i * 2).padStart(5, '0')}`, [value]),
      );
  }
  return {
    ...base,
    tables: [
      {
        id: 'records',
        columns,
        rows,
        total:
          columns.length > 2 && rows.length > 1
            ? row(
                '',
                'Total',
                [
                  null,
                  ...columns
                    .slice(2)
                    .map((_, i) => rows.reduce((sum, one) => sum + (one.values[i + 1] ?? 0), 0)),
                ],
                columns.slice(1).map(() => null),
                'total',
              )
            : null,
        snapshot: false,
      },
    ],
    cut: false,
  };
}
