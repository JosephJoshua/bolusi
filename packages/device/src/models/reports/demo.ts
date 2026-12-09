// Laporan for the web preview and screenshots: two stores' month as the server would count it,
// scaled to the period asked, so every column, comparison and empty case can be seen. NODE-SAFE.
import {
  comparedPeriod,
  type ReportId,
  type ReportRes,
  type ReportRow,
  type ReportTable,
  type ReportTerm,
} from '@bolusi/schemas';

const STORES = [
  { id: '01920000-0000-7000-8000-00000000d002', name: 'Toko Abepura' },
  { id: '01920000-0000-7000-8000-00000000d001', name: 'Toko Sentani' },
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

function moneyTables(scale: number): ReportTable[] {
  const r = (n: number) => Math.round((n * scale) / 1000) * 1000;
  const methods = [
    ['cash', r(41_200_000), r(43_900_000)],
    ['qris', r(27_450_000), r(22_800_000)],
    ['edc', r(4_100_000), r(5_300_000)],
    ['transfer', r(5_240_000), r(4_000_000)],
  ] as const;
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

/** A demo report as the server would answer it, for every store or one. */
export function demoReport(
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
    tables: report === 'stores' ? [storesTable(stores, days / 30)] : moneyTables(scale),
  };
}
