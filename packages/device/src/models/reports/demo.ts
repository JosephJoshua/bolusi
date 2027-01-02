// Laporan for the web preview and screenshots: two stores' month as the server would count it,
// scaled to the period asked, so every column, comparison and empty case can be seen. NODE-SAFE.
import {
  comparedPeriod,
  REPORT_MAX_RECORDS,
  monthAfter,
  paysFinal,
  pphDueOn,
  PPH_FINAL_PERMILLE,
  PPH_FREE_OMZET,
  type TaxPayment,
  type TaxSettings,
  monthRule,
  monthEnd,
  monthStart,
  wholeMonth,
  type JournalEntry,
  type ReportColumnId,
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
type DemoStore = (typeof STORES)[number];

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

/** Rounds to the thousand, as the demo's figures are. */
const k = (n: number) => Math.round(n / 1000) * 1000;

/** Splits a whole by weights, the last part taking what rounding left, so the parts add up. */
function split(whole: number, weights: readonly number[], round = k): number[] {
  const sum = weights.reduce((all, one) => all + one, 0);
  const parts = weights.map((weight) => round((whole * weight) / sum));
  parts[parts.length - 1] = whole - parts.slice(0, -1).reduce((all, one) => all + one, 0);
  return parts;
}

/** The Laba rugi lines the demo stores keep (salaries is Gaji's). */
const LINES = [
  'revenue',
  'sales',
  'otherIncome',
  'parts',
  'supplies',
  'goods',
  'costs',
  'salaries',
  'stock',
  'cash',
] as const;
type DemoLine = (typeof LINES)[number];

/**
 * One store's books for 30 days, and the standing at the end: every tab is counted from these, so
 * the tabs agree as the server's do. `before` is the 30 days before.
 */
interface StoreBook {
  readonly lines: Record<DemoLine, number>;
  readonly payments: number;
  readonly returned: number;
  readonly cancelled: number;
  readonly ownerIn: number;
  readonly ownerOut: number;
  readonly advancesPaid: number;
  readonly suppliersPaid: number;
}
interface StoreStanding {
  readonly money: number;
  readonly receivable: number;
  readonly advances: number;
  readonly stockBefore: number;
  readonly suppliers: number;
  readonly deposits: number;
  readonly customerDeposits: number;
}
const BOOKS: Record<string, { now: StoreBook; before: StoreBook; standing: StoreStanding }> = {
  [STORES[0].id]: {
    now: {
      lines: {
        revenue: 38_100_000,
        sales: 11_700_000,
        otherIncome: 1_200_000,
        parts: -15_400_000,
        supplies: -684_000,
        goods: -7_000_000,
        costs: -5_990_000,
        salaries: -9_400_000,
        stock: -125_000,
        cash: -35_000,
      },
      payments: 49_800_000,
      returned: 131,
      cancelled: 2,
      ownerIn: 1_500_000,
      ownerOut: -9_000_000,
      advancesPaid: 150_000,
      suppliersPaid: -27_000_000,
    },
    before: {
      lines: {
        revenue: 36_900_000,
        sales: 11_400_000,
        otherIncome: 1_200_000,
        parts: -14_800_000,
        supplies: -540_000,
        goods: -6_800_000,
        costs: -3_420_000,
        salaries: -9_400_000,
        stock: -240_000,
        cash: 0,
      },
      payments: 47_100_000,
      returned: 122,
      cancelled: 1,
      ownerIn: 1_000_000,
      ownerOut: -10_000_000,
      advancesPaid: -200_000,
      suppliersPaid: -26_500_000,
    },
    standing: {
      money: 11_200_000,
      receivable: 2_200_000,
      advances: 800_000,
      stockBefore: 60_900_000,
      suppliers: 12_400_000,
      deposits: 1_300_000,
      customerDeposits: 450_000,
    },
  },
  [STORES[1].id]: {
    now: {
      lines: {
        revenue: 23_350_000,
        sales: 7_200_000,
        otherIncome: 700_000,
        parts: -9_400_000,
        supplies: -371_000,
        goods: -4_300_000,
        costs: -3_672_000,
        salaries: -5_800_000,
        stock: -60_000,
        cash: 12_000,
      },
      payments: 30_200_000,
      returned: 81,
      cancelled: 1,
      ownerIn: 500_000,
      ownerOut: -5_000_000,
      advancesPaid: 100_000,
      suppliersPaid: -16_400_000,
    },
    before: {
      lines: {
        revenue: 22_900_000,
        sales: 7_000_000,
        otherIncome: 700_000,
        parts: -9_100_000,
        supplies: -295_000,
        goods: -4_200_000,
        costs: -2_100_000,
        salaries: -5_800_000,
        stock: 15_000,
        cash: -20_000,
      },
      payments: 29_000_000,
      returned: 77,
      cancelled: 1,
      ownerIn: 0,
      ownerOut: -6_000_000,
      advancesPaid: -100_000,
      suppliersPaid: -16_000_000,
    },
    standing: {
      money: 7_250_000,
      receivable: 1_400_000,
      advances: 450_000,
      stockBefore: 30_900_000,
      suppliers: 4_730_000,
      deposits: 850_000,
      customerDeposits: 150_000,
    },
  },
};

/** The glue and tools of `lines.supplies` bought with cash; the rest came from stock. */
function suppliesBoughtOf(book: StoreBook, scale: number): number {
  return k(book.lines.supplies * 0.4 * scale);
}

/** The Arus kas lines a store's book moves money by, for `scale` of 30 days. */
function flowsOf(book: StoreBook, scale: number): [ReportTerm, number][] {
  return [
    ['flow.customers', k(book.payments * scale)],
    ['flow.otherIncome', k(book.lines.otherIncome * scale)],
    ['flow.ownerIn', k(book.ownerIn * scale)],
    ['flow.ownerOut', k(book.ownerOut * scale)],
    ['flow.costs', k(book.lines.costs * scale) + suppliesBoughtOf(book, scale)],
    ['flow.salaries', k(book.lines.salaries * scale)],
    ['flow.advances', k(book.advancesPaid * scale)],
    ['flow.suppliers', k(book.suppliersPaid * scale)],
    ['flow.cash', k(book.lines.cash * scale)],
  ];
}

/** What the stores asked count for a period of `scale` × 30 days, and the 30 days × scale before. */
interface Counted {
  readonly stores: readonly DemoStore[];
  readonly scale: number;
}

const sumOver = (stores: readonly DemoStore[], pick: (store: DemoStore) => number) =>
  stores.reduce((all, store) => all + pick(store), 0);

function lineOf(store: DemoStore, line: DemoLine, scale: number, when: 'now' | 'before'): number {
  return k(BOOKS[store.id]![when].lines[line] * scale);
}

function profitOf(store: DemoStore, scale: number, when: 'now' | 'before'): number {
  return LINES.reduce((all, line) => all + lineOf(store, line, scale, when), 0);
}

/**
 * A store's standing at the end of the period and at its start. Money, debts and what customers
 * owe stand as given; the stock is what makes the books meet: the owner's money in the business
 * changes by the profit and what the owner put in or took out.
 */
function standingOf(store: DemoStore, scale: number) {
  const { now, standing } = BOOKS[store.id]!;
  const flows = flowsOf(now, scale).reduce((all, [, value]) => all + value, 0);
  const at = {
    money: standing.money,
    receivable: standing.receivable,
    advances: standing.advances,
    suppliers: standing.suppliers,
    deposits: standing.deposits,
    customerDeposits: standing.customerDeposits,
  };
  const start = {
    money: standing.money - flows,
    receivable: standing.receivable - k(300_000 * scale),
    advances: standing.advances - k(now.advancesPaid * scale),
    suppliers: standing.suppliers - k(1_200_000 * scale),
    deposits: standing.deposits - k(150_000 * scale),
    customerDeposits: standing.customerDeposits - k(50_000 * scale),
  };
  const ownerMoved = k(now.ownerIn * scale) + k(now.ownerOut * scale);
  const stockAt =
    standing.stockBefore +
    profitOf(store, scale, 'now') +
    ownerMoved -
    (at.money - start.money) -
    (at.receivable - start.receivable) -
    (at.advances - start.advances) +
    (at.suppliers - start.suppliers) +
    (at.deposits - start.deposits) +
    (at.customerDeposits - start.customerDeposits);
  return {
    at: { ...at, stock: stockAt },
    start: { ...start, stock: standing.stockBefore },
  };
}

function storesTable({ stores, scale }: Counted): ReportTable {
  const margin = (profit: number, income: number) =>
    income === 0 ? 0 : Math.round((profit * 1000) / income);
  const figures = (store: DemoStore, when: 'now' | 'before') => {
    const book = BOOKS[store.id]![when];
    const income = (['revenue', 'sales', 'otherIncome'] as const).reduce(
      (all, line) => all + lineOf(store, line, scale, when),
      0,
    );
    const profit = profitOf(store, scale, when);
    return [
      k(book.payments * scale),
      income,
      profit,
      margin(profit, income),
      Math.round(book.returned * scale),
      lineOf(store, 'cash', scale, when),
    ];
  };
  const rows = stores.map((store) =>
    row(store.id, store.name, figures(store, 'now'), figures(store, 'before')),
  );
  const sum = (pick: 'values' | 'before') => {
    const total = rows[0]![pick].map((_, i) =>
      rows.reduce((all, one) => all + (one[pick][i] ?? 0), 0),
    );
    total[3] = margin(total[2]!, total[1]!);
    return total;
  };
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
    total: rows.length > 1 ? row('', 'Total', sum('values'), sum('before'), 'total') : null,
    snapshot: false,
  };
}

/** Biaya toko by category: the built-ins first, the business's own among them, "Lainnya" last. */
const COST_CATEGORIES = [
  ['rent', '', 40, 0],
  ['utilities', '', 22, 38],
  ['transport', '', 14, 22],
  ['01920000-0000-7000-8000-0000000000c1', 'Kebersihan dan keamanan', 10, 18],
  ['internet', '', 8, 14],
  ['none', '', 6, 8],
] as const;

function costsTable(costs: ReportRow): ReportTable {
  const now = split(
    costs.values[0] ?? 0,
    COST_CATEGORIES.map(([, , weight]) => weight),
  );
  const before = split(
    costs.before[0] ?? 0,
    COST_CATEGORIES.map(([, , , weight]) => weight),
  );
  return {
    id: 'costs',
    columns: [
      { id: 'category', unit: 'text', compares: false },
      { id: 'amount', unit: 'rupiah', compares: true },
    ],
    rows: COST_CATEGORIES.map(([key, label], at) =>
      row(key, label, [now[at]!], [before[at]!], key === 'none' ? 'cost.other' : undefined),
    ),
    total: row('', 'Total', costs.values, costs.before, 'total'),
    snapshot: false,
  };
}

/** Untung per bulan: each month's Laba rugi beside the others, as the server sets them. */
function monthsTables(
  range: { readonly from: string; readonly to: string },
  storeId: string | null,
  today: string,
  closed: readonly string[],
): ReportTable[] {
  const months: { readonly month: string; readonly table: ReportTable }[] = [];
  for (
    let month = range.from.slice(0, 7);
    month <= range.to.slice(0, 7);
    month = monthAfter(month)
  ) {
    const to = monthEnd(month) < range.to ? monthEnd(month) : range.to;
    const res = demoReport('profit', { from: monthStart(month), to }, storeId, today, closed);
    months.push({ month, table: res.tables.find((table) => table.id === 'profit')! });
  }
  const cell = (table: ReportTable, line: string) =>
    table.rows.find((one) => one.key === line)?.values[0] ?? 0;
  const rowOf = (key: string, term: ReportTerm, values: number[]) =>
    row(
      key,
      '',
      [...values, values.reduce((sum, value) => sum + value, 0)],
      [...values, 0].map(() => null),
      term,
    );
  return [
    {
      id: 'months',
      columns: [
        { id: 'line', unit: 'text', compares: false },
        ...months.map(({ month }) => ({
          id: 'month' as const,
          unit: 'rupiah' as const,
          compares: false,
          month,
        })),
        { id: 'amount', unit: 'rupiah', compares: false },
      ],
      rows: ([...LINES, 'correction'] as const)
        .map((line) =>
          rowOf(
            line,
            `line.${line}`,
            months.map(({ table }) => cell(table, line)),
          ),
        )
        .filter((one) => one.values.some((value) => value !== 0)),
      total: rowOf(
        '',
        'netProfit',
        months.map(({ table }) => table.total?.values[0] ?? 0),
      ),
      snapshot: false,
    },
  ];
}

function profitTables({ stores, scale }: Counted): ReportTable[] {
  const rows = LINES.map((line) =>
    row(
      line,
      '',
      [sumOver(stores, (store) => lineOf(store, line, scale, 'now'))],
      [sumOver(stores, (store) => lineOf(store, line, scale, 'before'))],
      `line.${line}`,
    ),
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
    costsTable(rows.find((one) => one.key === 'costs')!),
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

function balanceTables({ stores, scale }: Counted): ReportTable[] {
  const standings = stores.map((store) => standingOf(store, scale));
  const at = (pick: (one: ReturnType<typeof standingOf>['at']) => number) =>
    [
      standings.reduce((all, one) => all + pick(one.at), 0),
      standings.reduce((all, one) => all + pick(one.start), 0),
    ] as const;
  const section = (
    id: 'assets' | 'debts',
    total: 'assetsTotal' | 'debtsTotal',
    lines: readonly (readonly [ReportTerm, readonly [number, number]])[],
  ): ReportTable => {
    const rows = lines.map(([term, [now, before]]) => row(term, '', [now], [before], term));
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
    ['asset.money', at((one) => one.money)],
    ['asset.receivable', at((one) => one.receivable)],
    ['asset.advances', at((one) => one.advances)],
    ['asset.stock', at((one) => one.stock)],
  ]);
  const debts = section('debts', 'debtsTotal', [
    ['debt.suppliers', at((one) => one.suppliers)],
    ['debt.deposits', at((one) => one.deposits)],
    ['debt.customerDeposits', at((one) => one.customerDeposits)],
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

function cashflowTables({ stores, scale }: Counted): ReportTable[] {
  const flows = (when: 'now' | 'before') =>
    stores.map((store) => flowsOf(BOOKS[store.id]![when], scale));
  const opening = sumOver(stores, (store) => standingOf(store, scale).start.money);
  const now = flows('now');
  const before = flows('before');
  const openingBefore =
    opening - before.reduce((all, one) => all + one.reduce((sum, [, v]) => sum + v, 0), 0);
  const rows = [
    row('flow.opening', '', [opening], [openingBefore], 'flow.opening'),
    ...now[0]!.map(([term], i) =>
      row(
        term,
        '',
        [now.reduce((all, one) => all + one[i]![1], 0)],
        [before.reduce((all, one) => all + one[i]![1], 0)],
        term,
      ),
    ),
  ];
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

function accountantTables(counted: Counted): ReportTable[] {
  const { stores, scale } = counted;
  const standings = stores.map((store) => standingOf(store, scale).at);
  const held = (pick: (one: (typeof standings)[number]) => number) =>
    standings.reduce((all, one) => all + pick(one), 0);
  const money = held((one) => one.money);
  const drawer = k(money * 0.65);
  // Debit positive, credit negative: balances at the end, income and costs of the days.
  const lines: (readonly [string, string, ReportTerm | undefined, number])[] = [
    ['cash', '', 'acct.cash', drawer],
    ['account:bca', 'BCA Toko', undefined, money - drawer],
    ['receivable', '', 'acct.receivable', held((one) => one.receivable)],
    ['advances', '', 'acct.advances', held((one) => one.advances)],
    ['stock', '', 'acct.stock', held((one) => one.stock)],
    ['suppliers', '', 'acct.suppliers', -held((one) => one.suppliers)],
    ['deposits', '', 'acct.deposits', -held((one) => one.deposits)],
    ['customerDeposits', '', 'acct.customerDeposits', -held((one) => one.customerDeposits)],
    ['capital', '', 'acct.capital', -sumOver(stores, (s) => k(BOOKS[s.id]!.now.ownerIn * scale))],
    ['draw', '', 'acct.draw', -sumOver(stores, (s) => k(BOOKS[s.id]!.now.ownerOut * scale))],
    ...LINES.map(
      (line) =>
        [
          `line.${line}`,
          '',
          `line.${line}` as ReportTerm,
          -sumOver(stores, (store) => lineOf(store, line, scale, 'now')),
        ] as const,
    ),
  ];
  lines.push(['opening', '', 'acct.opening', -lines.reduce((sum, line) => sum + line[3], 0)]);
  const rows = lines
    .filter((line) => line[3] !== 0)
    .map(([key, label, term, balance]) =>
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

/** Each store's customers still owing, by age: rupiah and servisan. */
const OWED: Record<string, readonly (readonly [number, number])[]> = {
  [STORES[0].id]: [
    [1_450_000, 4],
    [500_000, 1],
    [0, 0],
    [250_000, 1],
  ],
  [STORES[1].id]: [
    [900_000, 2],
    [350_000, 1],
    [0, 0],
    [150_000, 1],
  ],
};
/** Each store's suppliers: owed, not due, late up to 30, 60, more. */
const SUPPLIERS: Record<string, readonly (readonly [string, string, readonly number[]])[]> = {
  [STORES[0].id]: [
    ['s1', 'CV Sinar Jaya Sparepart Jayapura', [12_400_000, 8_100_000, 4_300_000, 0, 0]],
  ],
  [STORES[1].id]: [
    ['s2', 'Mega Cell Makassar', [3_750_000, 0, 1_250_000, 2_500_000, 0]],
    ['s3', 'Toko Bintang Aksesoris', [980_000, 980_000, 0, 0, 0]],
  ],
};
const METHOD_WEIGHTS = [
  ['cash', 53, 58],
  ['qris', 35, 30],
  ['transfer', 7, 5],
  ['edc', 5, 7],
] as const;

const METHOD_COLUMNS = {
  cash: 'methodCash',
  qris: 'methodQris',
  transfer: 'methodTransfer',
  edc: 'methodEdc',
} as const;
/** What a store paid by method in a period, in `METHOD_WEIGHTS`' order. */
const methodsOf = (store: DemoStore, scale: number, when: 'now' | 'before') =>
  split(
    k(BOOKS[store.id]![when].payments * scale),
    METHOD_WEIGHTS.map((weights) => weights[when === 'now' ? 1 : 2]),
  );
/** Each store's cash of 30 days: banked, everything else, and what nobody confirmed; and what is left. */
const CASH: Record<string, { banked: number; other: number; waits: number; left: number }> = {
  [STORES[0].id]: { banked: -6_500_000, other: -10_900_000, waits: 1_500_000, left: 4_350_000 },
  [STORES[1].id]: { banked: -4_000_000, other: -6_700_000, waits: 0, left: 2_180_000 },
};

/** Each store's payments by method, and where its cash went. */
function cashTables({ stores, scale }: Counted): ReportTable[] {
  const added = (rows: readonly ReportRow[], pick: 'values' | 'before') =>
    rows[0]![pick].map((_, i) => rows.reduce((all, one) => all + (one[pick][i] ?? 0), 0));
  const withTotal = (values: readonly number[]) => [
    values.reduce((all, value) => all + value, 0),
    ...values,
  ];
  const paid = stores.map((store) =>
    row(
      store.id,
      store.name,
      withTotal(methodsOf(store, scale, 'now')),
      withTotal(methodsOf(store, scale, 'before')),
    ),
  );
  const held = stores.map((store) => {
    const { banked, other, waits, left } = CASH[store.id]!;
    const moves = [
      methodsOf(store, scale, 'now')[0]!,
      k(banked * scale),
      k(BOOKS[store.id]!.now.ownerOut * scale),
      k(other * scale),
    ];
    const values = [
      left,
      left - moves.reduce((all, one) => all + one, 0),
      ...moves.slice(0, 3),
      k(waits * scale),
      moves[3]!,
    ];
    return row(
      store.id,
      store.name,
      values,
      values.map(() => null),
    );
  });
  const figures = (ids: readonly ReportColumnId[], compares: boolean): ReportTable['columns'] => [
    { id: 'store', unit: 'text', compares: false },
    ...ids.map((id) => ({ id, unit: 'rupiah' as const, compares })),
  ];
  const several = stores.length > 1;
  return [
    ...(several
      ? [
          {
            id: 'methodStores' as const,
            columns: figures(
              ['payments', ...METHOD_WEIGHTS.map(([method]) => METHOD_COLUMNS[method])],
              true,
            ),
            rows: paid,
            total: row('', 'Total', added(paid, 'values'), added(paid, 'before'), 'total'),
            snapshot: false,
          },
        ]
      : []),
    {
      id: 'storeCash',
      columns: figures(
        [
          'cashLeft',
          'cashOpening',
          'cashIn',
          'cashBanked',
          'cashToOwner',
          'cashUnconfirmed',
          'cashOther',
        ],
        false,
      ),
      rows: held,
      total: several
        ? row(
            '',
            'Total',
            added(held, 'values'),
            held[0]!.values.map(() => null),
            'total',
          )
        : null,
      snapshot: false,
    },
  ];
}

/** What each store's customers newly took unpaid in 30 days, and by how much bills were lowered. */
const CREDIT: Record<string, { taken: number; other: number }> = {
  [STORES[0].id]: { taken: 2_650_000, other: -50_000 },
  [STORES[1].id]: { taken: 1_450_000, other: 0 },
};
const OWING_CUSTOMERS = ['Yohana Kogoya', 'Markus Rumbiak', 'Ester Wambrauw', 'Petrus Mandacan'];

/** Each store's Bayar nanti, from what Neraca held as the days began to what is still owed. */
function creditTable({ stores, scale }: Counted): ReportTable {
  const rows = stores.map((store) => {
    const left = OWED[store.id]!.reduce((all, [owed]) => all + owed, 0);
    const opening = left - k(300_000 * scale);
    const taken = k(CREDIT[store.id]!.taken * scale);
    const other = k(CREDIT[store.id]!.other * scale);
    const values = [left, opening, taken, left - opening - taken - other, other];
    return row(
      store.id,
      store.name,
      values,
      values.map(() => null),
    );
  });
  const ids = ['creditLeft', 'creditOpening', 'creditNew', 'creditPaid', 'creditOther'] as const;
  return {
    id: 'storeCredit',
    columns: [
      { id: 'store', unit: 'text', compares: false },
      ...ids.map((id) => ({ id, unit: 'rupiah' as const, compares: false })),
    ],
    rows,
    total:
      stores.length > 1
        ? row(
            '',
            'Total',
            ids.map((_, i) => rows.reduce((all, one) => all + (one.values[i] ?? 0), 0)),
            ids.map(() => null),
            'total',
          )
        : null,
    snapshot: false,
  };
}

function moneyTables(counted: Counted): ReportTable[] {
  const { stores, scale } = counted;
  const paid = (when: 'now' | 'before') =>
    sumOver(stores, (store) => k(BOOKS[store.id]![when].payments * scale));
  const total = paid('now');
  const totalBefore = paid('before');
  const byMethod = (when: 'now' | 'before') =>
    METHOD_WEIGHTS.map((_, i) => sumOver(stores, (store) => methodsOf(store, scale, when)[i]!));
  const now = byMethod('now');
  const before = byMethod('before');
  const share = (part: number, whole: number) =>
    whole === 0 ? 0 : Math.round((part * 1000) / whole);
  const ages = ['age.upTo30', 'age.upTo60', 'age.upTo90', 'age.over90'] as const;
  const owed = ages.map((age, i) => [
    sumOver(stores, (store) => OWED[store.id]![i]![0]),
    sumOver(stores, (store) => OWED[store.id]![i]![1]),
  ]);
  const suppliers = stores.flatMap((store) => SUPPLIERS[store.id]!);
  return [
    {
      id: 'methods',
      columns: [
        { id: 'method', unit: 'text', compares: false },
        { id: 'amount', unit: 'rupiah', compares: true },
        { id: 'share', unit: 'permille', compares: true },
      ],
      rows: METHOD_WEIGHTS.map(([method], i) =>
        row(
          method,
          method,
          [now[i]!, share(now[i]!, total)],
          [before[i]!, share(before[i]!, totalBefore)],
          `method.${method}`,
        ),
      ),
      total: row('', 'Total', [total, 1000], [totalBefore, 1000], 'total'),
      snapshot: false,
    },
    ...cashTables(counted),
    creditTable(counted),
    {
      id: 'owed',
      columns: [
        { id: 'age', unit: 'text', compares: false },
        { id: 'unpaid', unit: 'rupiah', compares: false },
        { id: 'records', unit: 'count', compares: false },
      ],
      rows: ages.map((age, i) => row(age, age, owed[i]!, [null, null], age)),
      total: row(
        '',
        'Total',
        [owed.reduce((all, one) => all + one[0]!, 0), owed.reduce((all, one) => all + one[1]!, 0)],
        [null, null],
        'total',
      ),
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
      rows: suppliers.map(([key, name, values]) =>
        row(
          key,
          name,
          [...values],
          values.map(() => null),
        ),
      ),
      total: row(
        '',
        'Total',
        [0, 1, 2, 3, 4].map((i) => suppliers.reduce((all, one) => all + one[2][i]!, 0)),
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
  lines: readonly (readonly [
    key: string,
    name: string,
    now: readonly [number, number, number | null],
    before: readonly [number, number, number | null],
    term?: ReportTerm | undefined,
  ])[],
  extra?: readonly (readonly [number, number])[],
): ReportTable {
  const figures = ([count, income, cost]: readonly [number, number, number | null]) => {
    const profit = cost === null ? null : income - cost;
    const margin = profit === null || income === 0 ? null : Math.round((profit * 1000) / income);
    return [count, income, cost, profit, margin];
  };
  const rows = lines.map(([key, name, now, before, term], i) =>
    row(
      key,
      name,
      [...figures(now), ...(extra ? [extra[i]![0]] : [])],
      [...figures(before), ...(extra ? [extra[i]![1]] : [])],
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
  const label = id === 'items' ? 'item' : id === 'categories' ? 'category' : 'technician';
  return {
    id,
    columns: [
      { id: label, unit: 'text', compares: false },
      { id: id === 'technicians' ? 'returned' : 'sold', unit: 'count', compares: true },
      { id: 'income', unit: 'rupiah', compares: true },
      { id: 'cost', unit: 'rupiah', compares: true },
      { id: 'profit', unit: 'rupiah', compares: true },
      { id: 'margin', unit: 'permille', compares: true },
      ...(extra ? [{ id: 'cancelled' as const, unit: 'count' as const, compares: true }] : []),
    ],
    rows,
    total: row('', 'Total', sum('values'), sum('before'), 'total'),
    snapshot: false,
  };
}

/** Parts sold: name, category, pieces, and weights of money taken and cost, now and before. */
const ITEMS = [
  ['i1', 'Tempered glass 9D Samsung A15', 'c1', 148, 131, 518, 148],
  ['i2', 'Charger Vivo 33W Flash Charge Original', 'c2', 37, 41, 444, 296],
  ['i3', 'Case silikon iPhone 13 bening', 'c3', 64, 52, 320, 128],
  ['i4', 'Kabel data Type-C 1 m', 'c2', 58, 66, 232, 87],
  ['i5', 'Earphone Oppo MH151', 'c4', 21, 19, 147, 84],
  ['others', 'others', 'none', 96, 88, 385, 192],
] as const;
const CATEGORIES = [
  ['c1', 'Pelindung layar'],
  ['c2', 'Charger dan kabel'],
  ['c3', 'Case'],
  ['c4', 'Audio'],
  ['none', 'none'],
] as const;

function salesTables({ stores, scale }: Counted): ReportTable[] {
  const of = (when: 'now' | 'before') => {
    const income = sumOver(stores, (store) => lineOf(store, 'sales', scale, when));
    const cost = -sumOver(stores, (store) => lineOf(store, 'goods', scale, when));
    const share = stores.length / STORES.length;
    return {
      sold: ITEMS.map((item) =>
        Math.max(1, Math.round((when === 'now' ? item[3] : item[4]) * scale * share)),
      ),
      income: split(
        income,
        ITEMS.map((item) => item[5]),
      ),
      cost: split(
        cost,
        ITEMS.map((item) => item[6]),
      ),
    };
  };
  const now = of('now');
  const before = of('before');
  const items = ITEMS.map(
    ([key, name], i) =>
      [
        key,
        name,
        [now.sold[i]!, now.income[i]!, now.cost[i]!],
        [before.sold[i]!, before.income[i]!, before.cost[i]!],
        key === 'others' ? ('others' as const) : undefined,
      ] as const,
  );
  const categories = CATEGORIES.map(([key, name]) => {
    const inside = ITEMS.flatMap((item, i) => (item[2] === key ? [i] : []));
    const add = (pick: typeof now, field: 'sold' | 'income' | 'cost') =>
      inside.reduce((all, i) => all + pick[field][i]!, 0);
    return [
      key,
      name,
      [add(now, 'sold'), add(now, 'income'), add(now, 'cost')],
      [add(before, 'sold'), add(before, 'income'), add(before, 'cost')],
      key === 'none' ? ('noCategory' as const) : undefined,
    ] as const;
  });
  return [
    soldTable('items', items),
    soldTable('categories', categories),
    ...soldByTables(now.income, now.cost, before.income, before.cost, scale * stores.length),
  ];
}

const BUYERS = [
  ['none', 'none', 610, 640, 'noCustomer'],
  ['b1', 'Konter Berkah Cell', 180, 120, undefined],
  ['b2', 'Papua Phone Service', 112, 118, undefined],
  ['b3', 'Yuliana Rumbewas', 38, 12, undefined],
  ['b4', 'Konter Jaya Abadi', 24, 41, undefined],
  ['otherCustomers', 'otherCustomers', 36, 29, 'otherCustomers'],
] as const;
const SELLERS = [
  ['t1', 'Yohanis Wenda', 420, 390],
  ['t2', 'Maria Kaisiepo', 340, 372],
  ['t3', 'Ferdinand Rumbiak', 240, 238],
] as const;
/** What each hour takes, from opening at 08.00 to closing at 21.00. */
const HOURS = [22, 41, 63, 88, 74, 58, 66, 92, 118, 131, 104, 72, 31] as const;

/** Penjualan by customer, by cashier and by hour: the same money and cost as its parts. */
function soldByTables(
  incomeNow: readonly number[],
  costNow: readonly number[],
  incomeBefore: readonly number[],
  costBefore: readonly number[],
  size: number,
): ReportTable[] {
  const whole = (parts: readonly number[]) => parts.reduce((all, one) => all + one, 0);
  const salesNow = Math.max(40, Math.round(118 * size));
  const salesBefore = Math.max(40, Math.round(112 * size));
  const table = (
    id: 'customers' | 'cashiers' | 'hours',
    lines: readonly {
      readonly key: string;
      readonly label: string;
      readonly now: number;
      readonly before: number;
      readonly term?: ReportTerm | undefined;
    }[],
  ): ReportTable => {
    const priced = id !== 'hours';
    const figures = (when: 'now' | 'before') => {
      const weights = lines.map((line) => line[when]);
      const income = split(whole(when === 'now' ? incomeNow : incomeBefore), weights);
      const cost = split(whole(when === 'now' ? costNow : costBefore), weights);
      const sales = split(when === 'now' ? salesNow : salesBefore, weights, Math.round);
      return lines.map((_, i) => [
        sales[i]!,
        income[i]!,
        ...(priced ? [cost[i]!, income[i]! - cost[i]!] : []),
      ]);
    };
    const now = figures('now');
    const before = figures('before');
    const total = (rows: readonly (readonly number[])[]) =>
      rows[0]!.map((_, i) => rows.reduce((all, one) => all + one[i]!, 0));
    return {
      id,
      columns: [
        {
          id: id === 'customers' ? 'customer' : id === 'cashiers' ? 'person' : 'hour',
          unit: 'text',
          compares: false,
        },
        { id: 'sales', unit: 'count', compares: true },
        { id: 'income', unit: 'rupiah', compares: true },
        ...(priced
          ? [
              { id: 'cost' as const, unit: 'rupiah' as const, compares: true },
              { id: 'profit' as const, unit: 'rupiah' as const, compares: true },
            ]
          : []),
      ],
      rows: lines.map((line, i) => row(line.key, line.label, now[i]!, before[i]!, line.term)),
      total: row('', 'Total', total(now), total(before), 'total'),
      snapshot: false,
    };
  };
  return [
    table(
      'customers',
      BUYERS.map(([key, label, now, before, term]) => ({ key, label, now, before, term })),
    ),
    table(
      'cashiers',
      SELLERS.map(([key, label, now, before]) => ({ key, label, now, before })),
    ),
    table(
      'hours',
      HOURS.map((weight, i) => ({
        key: String(8 + i).padStart(2, '0'),
        label: '',
        now: weight,
        before: weight + (i % 3) * 5,
      })),
    ),
  ];
}

/** Each store's technicians, with their weight of its servisan. */
const TECHNICIANS: Record<string, readonly (readonly [string, string, number])[]> = {
  [STORES[0].id]: [['t2', 'Ferdinand Rumbiak', 100]],
  [STORES[1].id]: [
    ['t3', 'Agustina Mansawan', 45],
    ['t1', 'Yohanis Wenda', 55],
  ],
};

/** The repairs the demo stores do, with their weight of the servisan now and before. */
const REPAIR_TYPES = [
  ['lcd', 'Ganti LCD', 40, 37],
  ['battery', 'Ganti baterai', 26, 30],
  ['port', 'Ganti konektor cas', 16, 15],
  ['software', 'Instal ulang', 14, 13],
  ['water', 'Servis kena air', 4, 5],
] as const;

function repairTables({ stores, scale }: Counted): ReportTable[] {
  const people = stores.flatMap((store) => {
    const techs = TECHNICIANS[store.id]!;
    const weights = techs.map(([, , weight]) => weight);
    const parts = (when: 'now' | 'before') => {
      const book = BOOKS[store.id]![when];
      return {
        returned: split(Math.round(book.returned * scale), weights, Math.round),
        income: split(lineOf(store, 'revenue', scale, when), weights),
        cost: split(-lineOf(store, 'parts', scale, when), weights),
        cancelled: split(Math.round(book.cancelled * Math.max(scale, 1)), weights, Math.floor),
        bought: split(-suppliesBoughtOf(book, scale), weights),
        supplies: split(-lineOf(store, 'supplies', scale, when), weights),
      };
    };
    const now = parts('now');
    const before = parts('before');
    return techs.map(([key, name], i) => ({
      line: [
        key,
        name,
        [now.returned[i]!, now.income[i]!, now.cost[i]!],
        [before.returned[i]!, before.income[i]!, before.cost[i]!],
      ] as const,
      cancelled: [now.cancelled[i]!, before.cancelled[i]!] as const,
      supplies: [now, before].map(({ bought, supplies }) => [
        supplies[i]!,
        supplies[i]! - bought[i]!,
        bought[i]!,
      ]) as [number[], number[]],
    }));
  });
  const returned = people.reduce((all, one) => all + one.line[2][0], 0);
  const types = REPAIR_TYPES;
  const returnedBefore = people.reduce((all, one) => all + one.line[3][0], 0);
  const now = split(
    returned,
    types.map((type) => type[2]),
    Math.round,
  );
  const before = split(
    returnedBefore,
    types.map((type) => type[3]),
    Math.round,
  );
  const share = (n: number, whole: number) => (whole === 0 ? 0 : Math.round((n * 1000) / whole));
  return [
    soldTable(
      'technicians',
      people.map((one) => one.line),
      people.map((one) => one.cancelled),
    ),
    {
      id: 'repairTypes',
      columns: [
        { id: 'repairType', unit: 'text', compares: false },
        { id: 'returned', unit: 'count', compares: true },
        { id: 'share', unit: 'permille', compares: true },
      ],
      rows: types.map(([key, name], i) =>
        row(
          key,
          name,
          [now[i]!, share(now[i]!, returned)],
          [before[i]!, share(before[i]!, returnedBefore)],
        ),
      ),
      total: null,
      snapshot: false,
    },
    {
      id: 'repairSupplies',
      columns: [
        { id: 'technician', unit: 'text', compares: false },
        { id: 'amount', unit: 'rupiah', compares: true },
        { id: 'fromStock', unit: 'rupiah', compares: true },
        { id: 'bought', unit: 'rupiah', compares: true },
      ],
      rows: [...people]
        .sort((a, b) => b.supplies[0][0]! - a.supplies[0][0]!)
        .map(({ line, supplies }) => row(line[0], line[1], ...supplies)),
      total:
        people.length > 1
          ? row(
              '',
              'Total',
              ...(([0, 1] as const).map((when) =>
                [0, 1, 2].map((i) => people.reduce((all, one) => all + one.supplies[when][i]!, 0)),
              ) as [number[], number[]]),
              'total',
            )
          : null,
      snapshot: false,
    },
  ];
}

/**
 * A month's claims of both stores by the earlier servisan's repair: for a failed part, poor work,
 * new damage and nothing wrong, then phones back with no claim; now and before.
 */
const RETURNS: Readonly<
  Record<
    (typeof REPAIR_TYPES)[number][0],
    readonly [now: readonly number[], before: readonly number[]]
  >
> = {
  lcd: [
    [8, 2, 3, 1, 2],
    [4, 2, 2, 1, 1],
  ],
  battery: [
    [3, 0, 0, 1, 1],
    [4, 1, 0, 0, 0],
  ],
  port: [
    [1, 4, 0, 0, 2],
    [1, 2, 0, 1, 1],
  ],
  software: [
    [0, 0, 0, 2, 0],
    [0, 0, 0, 1, 1],
  ],
  water: [
    [0, 1, 1, 0, 0],
    [0, 0, 1, 0, 0],
  ],
};

/** Where each repair's failed parts came from: the part, pieces used of it, those bad from the start,
 * and its suppliers' shares. */
const RETURNED_PARTS = [
  {
    type: 'lcd',
    key: 'p1',
    name: 'LCD Samsung A10 OLED',
    share: 0.6,
    used: [21, 19],
    dead: [1, 0],
    from: 'u1',
  },
  {
    type: 'lcd',
    key: 'p2',
    name: 'LCD Oppo A3s OEM',
    share: 0.4,
    used: [34, 30],
    dead: [0, 0],
    from: 'unsure',
  },
  {
    type: 'battery',
    key: 'p3',
    name: 'Baterai iPhone 11',
    share: 1,
    used: [26, 28],
    dead: [2, 1],
    from: 'u2',
  },
  {
    type: 'port',
    key: 'p4',
    name: 'Flexible cas Vivo Y12',
    share: 1,
    used: [18, 15],
    dead: [0, 1],
    from: 'u2',
  },
] as const;
const RETURN_SUPPLIERS = [
  ['u1', 'Sinar Jaya Cell'],
  ['u2', 'Papua Sparepart'],
  ['unsure', 'unsure'],
] as const;

/** Why a claim behind a figure came back, where the figure itself does not say. */
function whyBack(open: ReportOpen, at: number): ReportTerm | undefined {
  if (open.column === 'repeats' || (open.table === 'returnReasons' && open.row !== '')) return;
  if (open.column === 'faulty') return 'return.part';
  const reasons = ['return.part', 'return.part', 'return.work', 'return.damage'] as const;
  return reasons[at % (open.column === 'claims' ? 4 : 3)];
}

function returnTables(counted: Counted): ReportTable[] {
  const { stores, scale } = counted;
  const factor = (scale * stores.length) / STORES.length;
  const done = repairTables(counted)[1]!.rows;
  const rate = (part: number, whole: number) =>
    whole === 0 ? null : Math.round((part * 1000) / whole);
  const of = (when: 0 | 1) => {
    const types = REPAIR_TYPES.map(([key], i) => {
      const [part, work, damage, none, repeats] = RETURNS[key][when].map((n) =>
        Math.round(n * factor),
      ) as [number, number, number, number, number];
      const returned = done[i]![when === 0 ? 'values' : 'before'][0]!;
      return { key, part, work, damage, none, repeats, returned };
    });
    const parts = RETURNED_PARTS.map((one) => {
      const failed = types.find((type) => type.key === one.type)!.part;
      const first = Math.round(failed * one.share);
      return {
        ...one,
        // Two parts of one repair share its failures, the second taking what the first left.
        faulty: one.key === 'p2' ? failed - Math.round(failed * 0.6) : first,
        used: Math.max(failed, Math.round(one.used[when] * factor)),
        dead: one.dead[when],
      };
    });
    return { types, parts };
  };
  const now = of(0);
  const before = of(1);
  const sum = (all: readonly number[]) => all.reduce((total, one) => total + one, 0);
  const reasons = ['part', 'work', 'damage', 'none'] as const;
  const COST = { part: 310_000, work: 85_000, damage: 120_000, none: 0 } as const;
  const claims = (one: typeof now) => sum(one.types.flatMap((type) => reasons.map((r) => type[r])));
  const reasonFigures = (one: typeof now, reason: (typeof reasons)[number]) => {
    const many = sum(one.types.map((type) => type[reason]));
    return [many, rate(many, claims(one)), many * COST[reason]];
  };
  const people = stores.flatMap((store) => TECHNICIANS[store.id]!);
  const weights = people.map(([, , weight]) => weight);
  const doneBy = (one: typeof now, type: number) =>
    split(one.types[type]!.returned, weights, Math.round);
  // One technician stands out on each repair, so the table has something to say.
  const technicians = REPAIR_TYPES.flatMap(([type, name], at) =>
    people.flatMap(([id, person], i) => {
      const blamedOf = (one: typeof now) => {
        const all = one.types[at]!.part + one.types[at]!.work;
        const most = Math.ceil(all * 0.7);
        if (people.length === 1) return all;
        if (i === at % people.length) return most;
        return i === (at + 1) % people.length ? all - most : 0;
      };
      const figures = (one: typeof now) => {
        const returned = doneBy(one, at)[i]!;
        return [blamedOf(one), returned, rate(blamedOf(one), returned)];
      };
      if (blamedOf(now) === 0) return [];
      return [{ ...row(`${id}|${type}`, person, figures(now), figures(before)), detail: name }];
    }),
  ).sort((a, b) => b.values[0]! - a.values[0]!);
  const counts = (...ids: ReportColumnId[]) =>
    ids.map((id) => ({ id, unit: 'count' as const, compares: true }));
  const share = (id: ReportColumnId) => ({ id, unit: 'permille' as const, compares: true });
  const label = (id: ReportColumnId) => ({ id, unit: 'text' as const, compares: false });
  const table = (
    id: ReportTable['id'],
    columns: ReportTable['columns'],
    rows: ReportRow[],
  ): ReportTable => ({ id, columns, rows, total: null, snapshot: false });
  const faults = (parts: typeof now.parts) => {
    const faulty = sum(parts.map((part) => part.faulty));
    const used = sum(parts.map((part) => part.used));
    return [faulty, used, rate(faulty, used), sum(parts.map((part) => part.dead))];
  };
  const whole = (one: typeof now) => [
    claims(one),
    claims(one) === 0 ? null : 1000,
    sum(reasons.map((reason) => reasonFigures(one, reason)[2]!)),
  ];
  return [
    {
      ...table(
        'returnReasons',
        [
          label('reason'),
          ...counts('claims'),
          share('share'),
          { id: 'partsCost', unit: 'rupiah', compares: true },
        ],
        claims(now) === 0
          ? []
          : reasons.map((reason) =>
              row(
                reason,
                reason,
                reasonFigures(now, reason),
                reasonFigures(before, reason),
                `return.${reason}`,
              ),
            ),
      ),
      total: claims(now) === 0 ? null : row('', 'Total', whole(now), whole(before), 'total'),
    },
    table(
      'returnTypes',
      [
        label('repairType'),
        ...counts('blamed', 'returned'),
        share('returnRate'),
        ...counts('claims', 'repeats'),
      ],
      REPAIR_TYPES.map(([key, name], i) => {
        const figures = ({ types }: typeof now) => {
          const type = types[i]!;
          const blamed = type.part + type.work;
          return [
            blamed,
            type.returned,
            rate(blamed, type.returned),
            blamed + type.damage + type.none,
            type.repeats,
          ];
        };
        return row(key, name, figures(now), figures(before));
      }),
    ),
    table(
      'returnParts',
      [label('item'), ...counts('faulty', 'used'), share('faultRate'), ...counts('dead')],
      now.parts
        .map((part, i) => row(part.key, part.name, faults([part]), faults([before.parts[i]!])))
        .filter((part) => part.values[0]! + part.values[3]! > 0)
        .sort((a, b) => b.values[0]! - a.values[0]! || b.values[3]! - a.values[3]!),
    ),
    table(
      'returnSuppliers',
      [label('supplier'), ...counts('faulty', 'used'), share('faultRate'), ...counts('dead')],
      RETURN_SUPPLIERS.map(([key, name]) =>
        row(
          key,
          name,
          faults(now.parts.filter((part) => part.from === key)),
          faults(before.parts.filter((part) => part.from === key)),
          key === 'unsure' ? 'supplierUnsure' : undefined,
        ),
      ),
    ),
    table(
      'returnTechnicians',
      [label('technician'), ...counts('blamed', 'returned'), share('returnRate')],
      technicians,
    ),
  ];
}

/** Sums each column of the rows, for a demo total row. */
function totalOf(rows: readonly ReportRow[]): ReportRow {
  const add = (pick: 'values' | 'before') =>
    rows[0]![pick].map((_, i) => rows.reduce((total, one) => total + (one[pick][i] ?? 0), 0));
  return row('', 'Total', add('values'), add('before'), 'total');
}

/** Each store's people: who counts its drawer, and the slips owners check, now and before. */
const PEOPLE: Record<
  string,
  readonly (readonly [string, string, boolean, readonly number[], readonly number[]])[]
> = {
  // Potongan harga, Catatan kas batal, Ke Rusak, Kurang saat dihitung, Ditolak, Keranjang
  // dikosongkan, Jumlah potongan, Penjualan batal, Retur penjualan, Belanjaan tidak dibayar,
  // Belanjaan dikurangi kasir.
  [STORES[0].id]: [
    [
      's1',
      'Maria Kaisiepo',
      true,
      [150_000, 3, 0, 2, 1, 4, 3, 1, 2, 0, 2],
      [100_000, 1, 0, 0, 0, 1, 2, 0, 1, 0, 0],
    ],
    [
      't2',
      'Ferdinand Rumbiak',
      false,
      [250_000, 0, 3, 0, 0, 0, 2, 0, 0, 0, 0],
      [300_000, 0, 1, 0, 2, 0, 2, 0, 0, 0, 0],
    ],
    [
      'u-dina',
      'Dina Mambor',
      false,
      [0, 0, 0, 0, 0, 1, 0, 0, 0, 3, 0],
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ],
  ],
  [STORES[1].id]: [
    [
      't3',
      'Agustina Mansawan',
      true,
      [0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0],
      [0, 0, 0, 0, 1, 2, 0, 1, 0, 0, 0],
    ],
    [
      't1',
      'Yohanis Wenda',
      false,
      [50_000, 0, 2, 0, 0, 0, 1, 0, 0, 0, 0],
      [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0],
    ],
  ],
};

function staffTables(counted: Counted): ReportTable[] {
  const { stores, scale } = counted;
  const technicians = repairTables(counted)[0]!;
  const cancelledOf = (key: string, pick: 'values' | 'before') =>
    technicians.rows.find((one) => one.key === key)?.[pick][5] ?? 0;
  const rows = stores.flatMap((store) =>
    PEOPLE[store.id]!.map(([key, name, counts, now, before]) => {
      const figures = (pick: 'values' | 'before', slips: readonly number[]) => [
        counts ? lineOf(store, 'cash', scale, pick === 'values' ? 'now' : 'before') : 0,
        k(slips[0]! * scale),
        slips[6]!,
        slips[1]!,
        slips[5]!,
        slips[9]!,
        slips[10]!,
        slips[7]!,
        slips[8]!,
        cancelledOf(key, pick),
        slips[2]!,
        slips[3]!,
        slips[4]!,
      ];
      return row(key, name, figures('values', now), figures('before', before));
    }),
  );
  return [
    {
      id: 'staff',
      columns: [
        { id: 'person', unit: 'text', compares: false },
        { id: 'cashDifference', unit: 'rupiah', compares: true },
        { id: 'discounts', unit: 'rupiah', compares: true },
        { id: 'discountCount', unit: 'count', compares: true },
        { id: 'voided', unit: 'count', compares: true },
        { id: 'emptiedCarts', unit: 'count', compares: true },
        { id: 'unpaidOrders', unit: 'count', compares: true },
        { id: 'takenOffOrders', unit: 'count', compares: true },
        { id: 'salesCancelled', unit: 'count', compares: true },
        { id: 'salesReturned', unit: 'count', compares: true },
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

const HELD: Record<
  string,
  { pieces: readonly [number, number]; rusak: readonly [number, number] }
> = {
  [STORES[0].id]: { pieces: [1_284, 1_236], rusak: [7, 4] },
  [STORES[1].id]: { pieces: [742, 781], rusak: [2, 3] },
};

/** What moved most in the demo, then ordinary parts: a store holds far more kinds than fit a screen. */
const CARD_ITEMS: readonly string[] = [
  'Tempered glass 9D Samsung A15',
  'LCD Samsung A55 OLED',
  'Baterai iPhone 11',
  'Kabel data Type-C 1 meter Vivan',
  ...['Samsung A15', 'Oppo A16', 'iPhone 11', 'Vivo Y21', 'Redmi Note 10', 'Oppo A58'].flatMap(
    (phone) =>
      [
        'LCD',
        'Baterai',
        'Konektor cas',
        'Flexible on/off',
        'Kaca kamera',
        'Speaker',
        'Tutup belakang',
        'Softcase bening',
        'Tempered glass',
        'Tombol volume',
      ].map((part) => `${part} ${phone}`),
  ),
];

/** Kartu stok: each store's, or one store's parts, every row and column adding up to the store's. */
function stockCardTable(stores: Counted['stores'], scale: number): ReportTable {
  const flowOf = (id: string) => {
    const [closing] = HELD[id]!.pieces;
    const wentOut = Math.round(HELD[id]!.pieces[1] * 0.24 * scale);
    const recounted = -Math.round(6 * scale);
    const cameIn = Math.round(HELD[id]!.pieces[1] * 0.2 * scale);
    return [closing - cameIn + wentOut - recounted, cameIn, wentOut, recounted, closing];
  };
  const byItem = stores.length === 1;
  const none = [null, null, null, null, null];
  const weights = CARD_ITEMS.map((_, i) => 1 / (i + 2));
  const rows = byItem
    ? (() => {
        const [opening, cameIn, wentOut, recounted] = flowOf(stores[0]!.id);
        const even = CARD_ITEMS.map((_, i) => 3 + (i % 4));
        const came = split(cameIn!, weights, Math.round);
        const went = split(wentOut!, weights, Math.round);
        const held = split(opening! - wentOut!, even, Math.round);
        return CARD_ITEMS.map((name, i) => {
          const found = i === 1 ? recounted! : 0;
          const before = held[i]! + went[i]!;
          return row(
            `c${String(i)}`,
            name,
            [before, came[i]!, went[i]!, found, before + came[i]! - went[i]! + found],
            none,
          );
        });
      })()
    : stores.map((store) => row(store.id, store.name, flowOf(store.id), none));
  return {
    id: 'stockCard',
    columns: [
      { id: byItem ? 'item' : 'store', unit: 'text', compares: false },
      ...(['opening', 'cameIn', 'wentOut', 'recounted', 'closing'] as const).map((id) => ({
        id,
        unit: 'count' as const,
        compares: false,
      })),
    ],
    rows,
    total: rows.length > 1 ? totalOf(rows) : null,
    snapshot: false,
  };
}

function stockTables({ stores, scale }: Counted): ReportTable[] {
  const storeRows = stores.map((store) => {
    const { at, start } = standingOf(store, scale);
    const held = HELD[store.id]!;
    return row(
      store.id,
      store.name,
      [held.pieces[0], at.stock, held.rusak[0]],
      [held.pieces[1], start.stock, held.rusak[1]],
    );
  });
  const lossRows = stores.map((store) =>
    row(
      store.id,
      store.name,
      [lineOf(store, 'stock', scale, 'now')],
      [lineOf(store, 'stock', scale, 'before')],
    ),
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
    stockCardTable(stores, scale),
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

/** A report as an accountant reads it (`platform.read_books`). */
export const withBooksOnly = (res: ReportRes): ReportRes => ({
  ...res,
  opens: false,
  ...(res.tax === undefined ? {} : { tax: { ...res.tax, canChange: false } }),
  ...(res.month === undefined
    ? {}
    : {
        month: {
          month: res.month.month,
          ...(res.month.closed === undefined ? {} : { closed: res.month.closed }),
          cannot: 'notOwner' as const,
        },
      }),
});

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
  const res = countedReport(report, range, storeId, today);
  if (report === 'months') {
    return { ...res, tables: monthsTables(range, storeId, today, closed) };
  }
  return withMonth(
    report === 'accountant' ? { ...res, readsJournal: true } : res,
    closed,
    scaleOf(range, storeId),
  );
}

/** What each of Neraca saldo's rows the demo has is moved against in the jurnal. */
const AGAINST: Partial<Record<ReportTerm, { readonly kind: string; readonly subKind?: string }>> = {
  'line.revenue': { kind: 'charge_recorded' },
  'line.sales': { kind: 'charge_recorded' },
  'line.otherIncome': { kind: 'cash_moved', subKind: 'income' },
  'line.costs': { kind: 'cash_moved', subKind: 'expense' },
  'line.salaries': { kind: 'salary_paid' },
  'line.cash': { kind: 'cash_adjusted' },
  'acct.draw': { kind: 'cash_moved', subKind: 'withdrawal' },
  'acct.capital': { kind: 'cash_moved', subKind: 'float' },
};
const FROM_STOCK: ReadonlySet<ReportTerm> = new Set([
  'line.parts',
  'line.supplies',
  'line.goods',
  'line.stock',
]);

/** The jurnal behind the demo's Neraca saldo: each line's moves once a week, against cash or stock. */
export function withDemoJournal(res: ReportRes): ReportRes {
  const rows = res.tables[0]?.rows ?? [];
  const accounts = rows.map(({ label, term, values }) => ({
    label,
    ...(term === undefined ? {} : { term }),
    opening: (values[0] ?? 0) - (values[1] ?? 0),
  }));
  const at = (term: ReportTerm) => accounts.findIndex((one) => one.term === term);
  const days: string[] = [];
  for (let day = Date.parse(res.from); day <= Date.parse(res.to); day += 7 * 86_400_000) {
    days.push(new Date(day).toISOString().slice(0, 10));
  }
  const entries: JournalEntry[] = [];
  accounts.forEach((account, index) => {
    const { term } = account;
    if (term === undefined) return;
    const stock = FROM_STOCK.has(term);
    const kind = AGAINST[term];
    if (!stock && kind === undefined) return;
    const other = at(stock ? 'acct.stock' : 'acct.cash');
    split(
      account.opening,
      days.map(() => 1),
    ).forEach((amount, week) => {
      if (amount === 0) return;
      entries.push({
        day: days[week]!,
        storeId: res.stores[week % res.stores.length]!.id,
        ...(stock ? { term: term === 'line.stock' ? 'record.count' : 'record.used' } : kind),
        about: null,
        lines: [
          [index, amount],
          [other, -amount],
        ],
      });
      account.opening -= amount;
      accounts[other]!.opening += amount;
    });
  });
  entries.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return { ...res, journal: { daily: days.length > 5, accounts, entries } };
}

/** A year back the stores took a little less: periods of an earlier year count 85%. */
function yearFactor(to: string, today: string): number {
  return to.slice(0, 4) < today.slice(0, 4) ? 0.85 : 1;
}

/** The business's omzet over some days, as Laba rugi counts its income lines. */
function omzetOf(from: string, to: string, today: string): number {
  const scale = (daysIn(from, to) / 30) * yearFactor(to, today);
  return sumOver(STORES, (store) =>
    (['revenue', 'sales', 'otherIncome'] as const).reduce(
      (all, line) => all + lineOf(store, line, scale, 'now'),
      0,
    ),
  );
}

/** The months of `to`'s year up to that day: omzet, what of it is taxed and the PPh final. */
function taxedMonths(settings: TaxSettings, to: string, today: string) {
  const free = settings.form === 'person' ? PPH_FREE_OMZET : 0;
  let before = 0;
  return Array.from({ length: Number(to.slice(5, 7)) }, (_, index) => {
    const month = `${to.slice(0, 4)}-${String(index + 1).padStart(2, '0')}`;
    const end = monthEnd(month) < to ? monthEnd(month) : to;
    const omzet = omzetOf(monthStart(month), end, today);
    const after = before + omzet;
    const taxable = Math.max(0, after - free) - Math.max(0, before - free);
    before = after;
    return { month, omzet, taxable, pph: Math.floor((taxable * PPH_FINAL_PERMILLE) / 1000) };
  });
}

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
    opens: true,
    tax: { settings, canChange: true, payments: [] },
  };
  if (settings === null) return { ...base, tables: [] };
  const year = Number(range.to.slice(0, 4));
  const final = paysFinal(settings, year);
  const months = taxedMonths(settings, range.to, today);
  const totals = [0, 0, 0];
  const rows = months.map(({ month, omzet, taxable, pph }) => {
    totals[0]! += omzet;
    totals[1]! += taxable;
    totals[2]! += pph;
    return row(
      month,
      '',
      final ? [omzet, taxable, pph] : [omzet],
      final ? [null, null, null] : [null],
    );
  });
  const figure = (id: 'omzet' | 'taxable' | 'pph') =>
    ({ id, unit: 'rupiah', compares: false }) as const;
  // Every finished month to pay, with last year's December through January, as the server lists
  // them: the practice store's own book says which are paid (money/demo.ts).
  const december = `${String(year - 1)}-12`;
  const settling =
    range.to.slice(5, 7) === '01' && paysFinal(settings, year - 1)
      ? taxedMonths(settings, monthEnd(december), today).slice(-1)
      : [];
  const payments = [...settling, ...(final ? months : [])].flatMap(
    ({ month, pph }): TaxPayment[] =>
      pph > 0 && month < today.slice(0, 7)
        ? [{ month, amount: pph, dueOn: pphDueOn(month), paid: null }]
        : [],
  );
  return {
    ...base,
    tax: { ...base.tax, payments },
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
  const compared = comparedPeriod(range.from, range.to);
  const stores = STORES.filter((store) => storeId === null || store.id === storeId);
  const counted: Counted = {
    stores,
    scale: (daysIn(range.from, range.to) / 30) * yearFactor(range.to, today),
  };
  const tables: Record<Exclude<ReportId, 'tax' | 'months'>, (counted: Counted) => ReportTable[]> = {
    stores: (one) => [storesTable(one)],
    profit: profitTables,
    balance: balanceTables,
    cashflow: cashflowTables,
    accountant: accountantTables,
    sales: salesTables,
    repairs: repairTables,
    returns: returnTables,
    staff: staffTables,
    stock: stockTables,
    money: moneyTables,
  };
  return {
    report,
    from: range.from,
    to: range.to,
    beforeFrom: compared.from,
    beforeTo: compared.to,
    stores: [...stores].sort((a, b) => a.name.localeCompare(b.name)),
    today,
    opens: true,
    tables: report === 'tax' || report === 'months' ? [] : tables[report](counted),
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
  const base = {
    ...countedReport(report, range, storeId, today),
    // With Koreksi bulan lalu, which opens too.
    tables: demoReport(report, range, storeId, today).tables,
  };
  const end = Date.parse(`${range.to < today ? range.to : today}T12:00:00+09:00`);
  const several =
    storeId === null &&
    !(
      (open.table === 'stores' ||
        open.table === 'methodStores' ||
        open.table === 'storeCash' ||
        open.table === 'storeCredit' ||
        open.table === 'stockLosses' ||
        open.table === 'stockCard') &&
      open.row !== ''
    );
  // Debts name no person; a person's own list does not repeat them.
  const onePerson =
    ((open.table === 'staff' ||
      open.table === 'technicians' ||
      open.table === 'repairSupplies' ||
      open.table === 'cashiers') &&
      open.row !== '') ||
    open.table.startsWith('return') ||
    open.table === 'owed' ||
    open.column === 'creditLeft' ||
    open.column === 'creditNew' ||
    open.table === 'suppliers' ||
    open.table === 'stockLosses';
  const people = ['Maria Kaisiepo', 'Ferdinand Rumbiak', 'Yohanis Wenda'];
  // Inside the period, however short: newest at its end, the rest a few hours apart.
  const start = Date.parse(`${range.from}T08:00:00+09:00`);
  const at = (index: number) =>
    Math.max(start + index * 60_000, end - index * 5 * 3_600_000 - (index % 3) * 1_140_000);
  // Only the first store has cash the owner has not confirmed.
  const storeOf = (index: number) =>
    STORES[open.column === 'cashUnconfirmed' ? 0 : index % 2]!.name;
  const where = (index: number, what: string | null) =>
    [what, several ? storeOf(index) : null, onePerson ? null : people[index % 3]!]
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
  // The figure opened, from the report it is in: the records add up to it, or count it.
  const source = base.tables.find((table) => table.id === open.table);
  const figureAt = (column: string) =>
    (source?.columns.findIndex((one) => one.id === column) ?? 0) - 1;
  const opened = open.row === '' ? source?.total : source?.rows.find((one) => one.key === open.row);
  const valueOf = (column: string) => opened?.values[figureAt(column)] ?? 0;
  const cell = valueOf(open.column);
  /** Records newest first; a figure counting more than the server lists is cut short. */
  const MOST = REPORT_MAX_RECORDS;
  let cut = false;
  const counted = (count: number) => {
    cut = count > MOST;
    return Math.min(count, MOST);
  };
  const ticket = (i: number) => `K-${String(1290 - i * 3).padStart(5, '0')}`;
  let rows: ReportRow[];
  const countsSales =
    open.table === 'customers' || open.table === 'cashiers' || open.table === 'hours';
  switch (countsSales ? 'sold' : open.column) {
    case 'returned':
    case 'cancelled':
    case 'claims':
    case 'blamed':
    case 'repeats':
    case 'faulty':
      rows = Array.from({ length: counted(cell) }, (_, i) =>
        record(i, ticket(i), [], phones[i % phones.length]!, whyBack(open, i)),
      );
      break;
    case 'takenOffOrders':
      columns.push({ id: 'item', unit: 'count', compares: false });
      rows = Array.from({ length: counted(cell) }, (_, i) =>
        record(
          i,
          `J-${String(4410 - i * 7)}`,
          [1],
          'Dina Mambor · 1\u00a0×\u00a0Kabel data Type-C 1 meter Vivan',
          'order.sentBy',
        ),
      );
      break;
    case 'unpaidOrders':
    case 'emptiedCarts': {
      columns.push({ id: 'amount', unit: 'rupiah', compares: false });
      const carts: readonly (readonly [string, number])[] = [
        ['1\u00a0×\u00a0LCD Oppo A3s, 1\u00a0×\u00a0Tempered glass 9D Oppo A3s', 265_000],
        ['2\u00a0×\u00a0Tempered glass 9D Samsung A15', 50_000],
        [
          '1\u00a0×\u00a0Baterai iPhone 11, 1\u00a0×\u00a0Casing bening iPhone 11, 1\u00a0×\u00a0Kabel data Lightning',
          410_000,
        ],
      ];
      rows = Array.from({ length: counted(cell) }, (_, i) => {
        const [items, total] = carts[i % carts.length]!;
        return open.column === 'unpaidOrders'
          ? record(i, items, [total], 'Maria Kaisiepo', 'order.openedBy')
          : record(i, items, [total]);
      });
      break;
    }
    case 'discounts':
    case 'discountCount': {
      columns.push({ id: 'discounts', unit: 'rupiah', compares: false });
      const many = valueOf('discountCount');
      // Bills brought down and sales rung up at a discount, as the server lists them together.
      rows = (many === 0 ? [] : split(valueOf('discounts'), Array(many).fill(1))).map((value, i) =>
        record(i, i % 2 === 0 ? ticket(i) : `J-${String(4410 - i * 7)}`, [value]),
      );
      break;
    }
    case 'salesCancelled':
    case 'salesReturned':
      columns.push({ id: 'amount', unit: 'rupiah', compares: false });
      rows = Array.from({ length: counted(cell) }, (_, i) =>
        record(i, `J-${String(4410 - i * 7)}`, [k(45_000 + ((i * 35_000) % 200_000))]),
      );
      break;
    case 'voided':
      columns.push({ id: 'amount', unit: 'rupiah', compares: false });
      rows = Array.from({ length: counted(cell) }, (_, i) =>
        record(i, ticket(i), [k(150_000 + ((i * 97_000) % 400_000))]),
      );
      break;
    case 'unpaid':
    case 'records': {
      columns.push({ id: 'unpaid', unit: 'rupiah', compares: false });
      const many = valueOf('records');
      rows = split(
        valueOf('unpaid'),
        Array.from({ length: many }, (_, i) => 3 + (i % 2)),
      ).map((value, i) =>
        record(
          i,
          `K-${String(1102 + i * 17).padStart(5, '0')}`,
          [value],
          OWING_CUSTOMERS[i % OWING_CUSTOMERS.length]!,
        ),
      );
      break;
    }
    case 'creditLeft':
    case 'creditNew':
    case 'creditPaid':
      columns.push({ id: open.column, unit: 'rupiah', compares: false });
      rows = split(cell, [4, 3, 3, 2]).map((value, i) =>
        record(
          i,
          `K-${String(1102 + i * 17).padStart(5, '0')}`,
          [value],
          open.column === 'creditPaid' ? null : OWING_CUSTOMERS[i]!,
        ),
      );
      break;
    case 'owed':
    case 'notDue':
    case 'late30':
    case 'late60':
    case 'lateMore': {
      columns.push({ id: open.column, unit: 'rupiah', compares: false });
      const figure = figureAt(open.column);
      const bills = (source?.rows ?? [])
        .filter((one) => open.row === '' || one.key === open.row)
        .flatMap((one) => {
          const value = one.values[figure] ?? 0;
          if (value === 0) return [];
          return split(value, value >= 1_000_000 ? [2, 1] : [1]).map((part) => ({
            part,
            name: one.label,
          }));
        });
      const late = { late30: 6, late60: 41, lateMore: 73 }[open.column as string] ?? 0;
      rows = bills.map(({ part, name }, i) => {
        const bill = record(
          i,
          `INV-${String(5531 - i * 40)}`,
          [part],
          open.row === '' ? name : null,
        );
        return late === 0
          ? bill
          : // Billed two weeks before it fell due.
            {
              ...bill,
              values: [at(i) - (late + i + 14) * 86_400_000, part],
              lateDays: late + i,
            };
      });
      break;
    }
    case 'sold':
    case 'income': {
      if (open.table === 'stores') {
        columns.push({ id: 'income', unit: 'rupiah', compares: false });
        rows = split(cell, [45, 30, 25]).map((value, i) => record(i, ticket(i), [value]));
        break;
      }
      if (open.table === 'technicians') {
        columns.push({ id: 'income', unit: 'rupiah', compares: false });
        rows = split(cell, [3, 5, 2]).map((value, i) => record(i, ticket(i), [value], phones[i]!));
        break;
      }
      columns.push(
        { id: 'sold', unit: 'count', compares: false },
        { id: 'income', unit: 'rupiah', compares: false },
      );
      // These tables count sales, not pieces: two pieces or so each.
      const sold = countsSales ? valueOf('sales') * 2 : valueOf('sold');
      const many = Math.min(sold, 6);
      const pieces = split(
        sold,
        Array.from({ length: many }, () => 1),
        Math.round,
      );
      const income = split(valueOf('income'), pieces);
      const name =
        open.row === '' || countsSales ? 'Tempered glass 9D Samsung A15' : (opened?.label ?? '');
      rows = pieces.map((piece, i) =>
        record(
          i,
          `J-${String(4410 - i * 7)}`,
          [piece, income[i]!],
          open.table === 'items' && open.row !== '' ? null : name,
        ),
      );
      break;
    }
    case 'cashDifference':
      columns.push({ id: 'cashDifference', unit: 'rupiah', compares: false });
      rows = split(cell, Math.abs(cell) >= 20_000 ? [3, 2] : [1]).map((value, i) =>
        record(i, '', [value], null, 'record.cashCount'),
      );
      break;
    case 'fromStock':
      columns.push(
        { id: 'used', unit: 'count', compares: false },
        { id: open.column, unit: 'rupiah', compares: false },
      );
      rows = split(cell, [5, 3]).map((value, i) =>
        record(i, ['Obeng set 24 in 1', 'Lem T-7000 15 ml'][i]!, [i + 1, value]),
      );
      break;
    case 'bought':
      columns.push({ id: open.column, unit: 'rupiah', compares: false });
      rows = split(cell, [4, 3]).map((value, i) =>
        record(i, ['Lem UV dan kuas', 'Pinset'][i]!, [value]),
      );
      break;
    case 'damaged':
    case 'countedShort':
      columns.push({ id: open.column, unit: 'count', compares: false });
      rows = split(cell, cell > 1 ? [1, 1] : [1], Math.round).map((value, i) =>
        record(i, ['LCD Samsung A10 OLED', 'Flexible on/off Oppo A3s'][i]!, [value]),
      );
      break;
    case 'cameIn':
    case 'wentOut':
    case 'recounted': {
      columns.push({ id: open.column, unit: 'count', compares: false });
      const kinds: Partial<Record<ReportColumnId, readonly ReportTerm[]>> = {
        cameIn: ['record.received', 'record.transferIn', 'record.unsold'],
        wentOut: ['record.sold', 'record.used', 'record.transferOut'],
        recounted: ['record.count'],
      };
      const terms = kinds[open.column] ?? [];
      const papers = ['PO-0231', 'KRM-0088', 'J-04410'];
      const sales = ['J-04412', 'K-01290', 'KRM-0091'];
      const parts = Math.min(terms.length, Math.max(1, Math.abs(cell)));
      rows = (cell === 0 ? [] : split(cell, [5, 3, 2].slice(0, parts), Math.round)).map(
        (value, i) =>
          record(
            i,
            '',
            [value],
            [
              storeId !== null && open.row !== '' ? null : CARD_ITEMS[i]!,
              open.column === 'recounted' ? null : (open.column === 'cameIn' ? papers : sales)[i]!,
            ]
              .filter((part) => part !== null)
              .join(' · ') || null,
            terms[i],
          ),
      );
      break;
    }
    case 'cashIn':
    case 'cashBanked':
    case 'cashToOwner':
    case 'cashUnconfirmed': {
      columns.push({ id: open.column, unit: 'rupiah', compares: false });
      const paidIn = open.column === 'cashIn';
      const term = open.column === 'cashBanked' ? 'record.banked' : 'record.toOwner';
      rows = split(cell, [45, 30, 25]).map((value, i) =>
        paidIn ? record(i, ticket(i), [value]) : record(i, '', [value], null, term),
      );
      break;
    }
    case 'stockLoss':
      columns.push({ id: 'stockLoss', unit: 'rupiah', compares: false });
      rows = split(cell, [4, 1, 2, 1]).map((value, i) =>
        record(
          i,
          '',
          [value],
          ['LCD Samsung A10 OLED', 'Flexible on/off Oppo A3s', 'Baterai iPhone 11', 'RTR-0042'][i]!,
          (['record.count', 'record.count', 'record.lost', 'record.credit'] as const)[i],
        ),
      );
      break;
    default:
      if (open.table === 'profit' && open.row === 'stock') {
        // Counts, a part sold before its stock came in, and a supplier's credit, as the server
        // names them.
        columns.push({ id: 'amount', unit: 'rupiah', compares: false });
        rows = split(cell, [4, 2, 1]).map((value, i) =>
          record(
            i,
            '',
            [value],
            ['LCD Samsung A10 OLED', 'Baterai Oppo A58', 'RTR-0042'][i]!,
            (['record.count', 'record.repriced', 'record.credit'] as const)[i],
          ),
        );
        break;
      }
      if (open.table === 'profit' && open.row === 'correction') {
        // The late bill of the month before, on its own day.
        columns.push({ id: 'amount', unit: 'rupiah', compares: false });
        const late = record(0, '', [cell], 'Listrik', 'record.kas');
        rows = [{ ...late, values: [start - 3 * 86_400_000, cell] }];
        break;
      }
      if (open.table === 'cashflow') {
        columns.push({ id: 'amount', unit: 'rupiah', compares: false });
        rows = split(cell, [45, 30, 25]).map((value, i) => record(i, ticket(i), [value]));
        break;
      }
      if (open.table === 'profit' || open.table === 'costs') {
        // The records add up to the line they open, as the server's do.
        columns.push({ id: 'amount', unit: 'rupiah', compares: false });
        rows = split(cell, [45, 30, 25]).map((value, i) =>
          record(
            i,
            ticket(i),
            [value],
            ['LCD Samsung A10 OLED', 'Baterai iPhone 11', 'Flexible on/off Oppo A3s'][i]!,
          ),
        );
        break;
      }
      columns.push({
        id:
          open.column === 'discounts' ||
          open.column === 'profit' ||
          open.table === 'methodStores' ||
          open.column === 'payments'
            ? open.column
            : 'amount',
        unit: 'rupiah',
        compares: false,
      });
      rows = split(cell, [35, 125, 15, 47, 9, 210, 60]).map((value, i) =>
        record(i, ticket(i), [value]),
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
          !cut && columns.length > 2 && rows.length > 1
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
    cut,
  };
}
