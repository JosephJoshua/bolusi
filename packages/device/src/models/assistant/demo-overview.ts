// Beranda's built-in cards in the visual harnesses: two stores over November 2026, counted the way
// the server does, so the cards, comparisons and day charts draw real shapes. NODE-SAFE.
import type {
  MeasureRes,
  OverviewCard,
  OverviewPeriod,
  OverviewRecordsRes,
  OverviewRes,
} from '@bolusi/schemas';

import { demoReport } from '../reports/demo.js';
import type { OverviewOpen } from './overview.js';

const STORES = [
  { id: '01920000-0000-7000-8000-00000000d002', name: 'Toko Abepura' },
  { id: '01920000-0000-7000-8000-00000000d001', name: 'Toko Sorong Kota' },
] as const;

/** The demo's today, a Monday. */
export const DEMO_OVERVIEW_TODAY = '2026-11-30';

function shiftDay(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = shiftDay(day, 1)) days.push(day);
  return days;
}

/**
 * Both stores' payments over November, day by day, two days with none: what Tanya AI's demo answer
 * for the month says, so a chart kept from it matches Beranda's card.
 */
export const DEMO_NOVEMBER_PAYMENTS: readonly number[] = [
  610, 540, 720, 480, 905, 1_120, 0, 655, 590, 700, 515, 880, 1_240, 430, 600, 575, 690, 525, 940,
  1_180, 0, 640, 610, 735, 560, 910, 1_305, 470, 620, 585,
].map((thousands) => thousands * 1_000);

/**
 * A store's payments on a day: November's share of the month above (Abepura two fifths), other
 * months busier on Saturdays, quieter on Sundays, never random.
 */
function paymentsOn(day: string, store: number): number {
  const date = new Date(`${day}T00:00:00Z`);
  if (day.startsWith('2026-11-')) {
    const both = DEMO_NOVEMBER_PAYMENTS[date.getUTCDate() - 1] ?? 0;
    const abepura = Math.round((both * 0.4) / 5_000) * 5_000;
    return store === 0 ? abepura : both - abepura;
  }
  const weekday = date.getUTCDay();
  const base = store === 0 ? 250_000 : 380_000;
  const swing = ((date.getUTCDate() * 37 + store * 11) % 9) * 25_000;
  const busy = weekday === 6 ? 1.4 : weekday === 0 ? 0.55 : 1;
  return Math.round(((base + swing) * busy) / 5_000) * 5_000;
}

/** Money given back to customers, by day, at each store: Abepura's is the one its summary asks about. */
const DEMO_REFUNDS: Readonly<Record<string, readonly [number, number]>> = {
  '2026-11-30': [750_000, 0],
  '2026-11-17': [0, 150_000],
};

function receivedOn(day: string, store: number): number {
  const date = new Date(`${day}T00:00:00Z`);
  return (
    (store === 0 ? 4 : 6) + ((date.getUTCDate() * 7 + store) % 5) - (date.getUTCDay() === 0 ? 3 : 0)
  );
}

function periodOf(period: OverviewPeriod, today: string) {
  if (period === 'today') {
    return {
      from: today,
      to: today,
      before: { from: shiftDay(today, -7), to: shiftDay(today, -7) },
    };
  }
  if (period === 'week') {
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const from = shiftDay(today, -((weekday + 6) % 7));
    return { from, to: today, before: { from: shiftDay(from, -7), to: shiftDay(today, -7) } };
  }
  const from = `${today.slice(0, 8)}01`;
  const lastEnd = shiftDay(from, -1);
  const same = `${lastEnd.slice(0, 8)}${today.slice(8)}`;
  return {
    from,
    to: today,
    before: { from: `${lastEnd.slice(0, 8)}01`, to: same < lastEnd ? same : lastEnd },
  };
}

/** Each demo store's month, line by line, as the server reads Laba rugi. */
const PROFIT_LINES_OF: Readonly<Record<string, readonly [string, string, number][]>> = {
  [STORES[1].id]: [
    ['revenue', 'Pendapatan servis', 21_450_000],
    ['otherIncome', 'Pendapatan lain', 350_000],
    ['parts', 'Modal sparepart', -8_920_000],
    ['costs', 'Biaya toko', -2_140_000],
    ['salaries', 'Gaji dan komisi', -4_300_000],
    ['stock', 'Selisih stok', -185_000],
    ['cash', 'Selisih kas', -20_000],
  ],
  [STORES[0].id]: [
    ['revenue', 'Pendapatan servis', 9_800_000],
    ['parts', 'Modal sparepart', -4_610_000],
    ['costs', 'Biaya toko', -1_790_000],
    ['salaries', 'Gaji dan komisi', -3_900_000],
  ],
};

/**
 * Laba rugi for the month whatever the period: by store, or by line for one store, beside the whole
 * of last month, with the parts still unpriced.
 */
function profitCard(
  stores: readonly { readonly id: string; readonly name: string }[],
  storeId: string | null,
  today: string,
): OverviewCard {
  const from = `${today.slice(0, 8)}01`;
  const lastEnd = shiftDay(from, -1);
  const oneStore = stores.length === 1;
  const result = (scale: number, start: string, end: string): MeasureRes => {
    const rows = oneStore
      ? (PROFIT_LINES_OF[stores[0]!.id] ?? []).map(([key, label, value]) => ({
          key,
          label,
          value: Math.round((value * scale) / 1_000) * 1_000,
        }))
      : stores
          .map((store) => ({
            key: store.id,
            label: store.name,
            value:
              Math.round(
                ((PROFIT_LINES_OF[store.id] ?? []).reduce((sum, [, , value]) => sum + value, 0) *
                  scale) /
                  1_000,
              ) * 1_000,
          }))
          .sort((a, b) => b.value - a.value);
    return {
      measure: 'money.profit',
      unit: 'rupiah',
      from: start,
      to: end,
      by: oneStore ? 'line' : 'store',
      stores: stores.map((store) => ({ ...store })),
      ...(storeId === null ? {} : { scoped: true as const }),
      rows,
      total: rows.reduce((sum, row) => sum + row.value, 0),
    };
  };
  return {
    id: 'profit',
    current: result(1, from, today),
    previous: result(0.9, `${lastEnd.slice(0, 8)}01`, lastEnd),
    aside: {
      measure: 'inventory.unpriced',
      unit: 'count',
      from,
      to: today,
      by: 'item',
      stores: stores.map((store) => ({ ...store })),
      // Largest first, as the server lists them: the first is the one the card offers to price.
      rows: [
        { key: 'i-1', label: 'LCD iPhone 11', value: 1 },
        { key: 'i-3', label: 'Konektor cas Type-C', value: 1 },
      ],
      total: 2,
    },
  };
}

export function demoOverview(
  period: OverviewPeriod,
  storeId: string | null,
  today = DEMO_OVERVIEW_TODAY,
): OverviewRes {
  const stores = STORES.filter((store) => storeId === null || store.id === storeId);
  const index = (id: string) => STORES.findIndex((store) => store.id === id);
  const days = periodOf(period, today);
  const base = (measure: MeasureRes['measure'], unit: MeasureRes['unit']) => ({
    measure,
    unit,
    stores: stores.map((store) => ({ ...store })),
    ...(storeId === null ? {} : { scoped: true as const }),
  });
  const daily = (
    measure: MeasureRes['measure'],
    unit: MeasureRes['unit'],
    on: (day: string, store: number) => number,
    from: string,
    to: string,
  ): MeasureRes => {
    if (period === 'today') {
      const rows = stores
        .map((store) => ({ key: store.id, label: store.name, value: on(from, index(store.id)) }))
        .sort((a, b) => b.value - a.value);
      return {
        ...base(measure, unit),
        from,
        to,
        by: 'store',
        rows,
        total: rows.reduce((sum, row) => sum + row.value, 0),
      };
    }
    const rows = daysBetween(from, to).map((day) => ({
      key: day,
      label: day,
      value: stores.reduce((sum, store) => sum + on(day, index(store.id)), 0),
    }));
    return {
      ...base(measure, unit),
      from,
      to,
      by: 'day',
      rows,
      total: rows.reduce((sum, row) => sum + row.value, 0),
    };
  };
  const ranked = (
    measure: MeasureRes['measure'],
    unit: MeasureRes['unit'],
    by: MeasureRes['by'],
    rows: { key: string; label: string; value: number }[],
    snapshot = false,
  ): MeasureRes => {
    const share = stores.length / STORES.length;
    const scaled = rows
      .map((row) => ({ ...row, value: Math.round(row.value * share) }))
      .filter((row) => row.value !== 0);
    return {
      ...base(measure, unit),
      from: snapshot ? days.to : days.from,
      to: days.to,
      by,
      ...(snapshot ? { snapshot: true as const } : {}),
      rows: scaled,
      total: scaled.reduce((sum, row) => sum + row.value, 0),
    };
  };
  const refundsIn = (from: string, to: string): MeasureRes => {
    const value = daysBetween(from, to).reduce(
      (sum, day) =>
        stores.reduce((all, store) => all + (DEMO_REFUNDS[day]?.[index(store.id)] ?? 0), sum),
      0,
    );
    return {
      ...base('money.refunds', 'rupiah'),
      from,
      to,
      by: 'total',
      rows: [{ key: '', label: 'Total', value }],
      total: value,
    };
  };
  const span = daysBetween(days.from, days.to).length;
  const cards: OverviewCard[] = [
    {
      id: 'payments',
      current: daily('money.payments', 'rupiah', paymentsOn, days.from, days.to),
      previous: daily('money.payments', 'rupiah', paymentsOn, days.before.from, days.before.to),
      aside: refundsIn(days.from, days.to),
    },
    {
      id: 'open',
      current: ranked(
        'repair.open',
        'count',
        'technician',
        [
          { key: 'u-1', label: 'Yakob Tabuni', value: 9 },
          { key: 'u-2', label: 'Markus Wenda', value: 7 },
          { key: '', label: 'Tanpa teknisi', value: 3 },
        ],
        true,
      ),
      previous: null,
      aside: ranked('repair.late', 'count', 'total', [{ key: '', label: 'Total', value: 4 }], true),
    },
    {
      id: 'received',
      current: daily('repair.received', 'count', receivedOn, days.from, days.to),
      previous: daily('repair.received', 'count', receivedOn, days.before.from, days.before.to),
      aside: ranked('repair.returned', 'count', 'total', [
        { key: '', label: 'Total', value: 8 * span },
      ]),
    },
    {
      id: 'cash',
      current: ranked(
        'money.cash',
        'rupiah',
        'account',
        [
          { key: 'a-1', label: 'Laci utama · Toko Sorong Kota', value: 2_350_000 },
          { key: 'a-2', label: 'Laci utama · Toko Abepura', value: 1_480_000 },
        ].filter((row) => storeId === null || row.label.endsWith(stores[0]?.name ?? '')),
        true,
      ),
      previous: null,
      aside: null,
    },
    {
      id: 'costs',
      current: ranked('money.costs', 'rupiah', 'category', [
        { key: 'electricity', label: 'Listrik', value: 45_000 * span },
        { key: 'meals', label: 'Makan', value: 30_000 * span },
        { key: 'fuel', label: 'Bensin', value: 15_000 * span },
      ]),
      previous: ranked('money.costs', 'rupiah', 'category', [
        { key: '', label: 'Total', value: 100_000 * span },
      ]),
      aside: null,
    },
    {
      id: 'used',
      current: ranked('inventory.used', 'count', 'item', [
        { key: 'i-1', label: 'LCD iPhone 11', value: Math.max(1, Math.round(span * 0.6)) },
        { key: 'i-2', label: 'Baterai Samsung A55', value: Math.max(1, Math.round(span * 0.45)) },
        { key: 'i-3', label: 'Konektor cas Type-C', value: Math.max(1, Math.round(span * 0.3)) },
      ]),
      previous: null,
      aside: ranked(
        'inventory.low',
        'count',
        'total',
        [{ key: '', label: 'Total', value: 3 }],
        true,
      ),
    },
    {
      id: 'owed',
      current: ranked(
        'purchasing.owed',
        'rupiah',
        'supplier',
        [
          { key: 's-1', label: 'Jaya Cell', value: 4_250_000 },
          { key: 's-2', label: 'Maju Part', value: 1_900_000 },
        ],
        true,
      ),
      previous: null,
      aside: ranked(
        'purchasing.overdue',
        'rupiah',
        'total',
        [{ key: '', label: 'Total', value: 1_200_000 }],
        true,
      ),
    },
    {
      id: 'gudang',
      current: ranked(
        'purchasing.gudangOwed',
        'rupiah',
        'store',
        stores.map((store, i) => ({
          key: store.id,
          label: store.name,
          value: [3_150_000, 1_720_000][i] ?? 0,
        })),
        true,
      ),
      previous: null,
      aside: null,
    },
    profitCard(stores, storeId, today),
  ];
  // The demo device is in Toko Sorong Kota.
  return {
    today,
    from: days.from,
    to: days.to,
    deviceStoreId: STORES[1].id,
    cards,
    behind: stores
      .filter((store) => store.id === STORES[0].id)
      .map((store) => ({ ...store, at: Date.now() - 26 * 3_600_000 })),
  };
}

/**
 * The cards with the payments and the profit Laporan counts over the same days, for whoever reads
 * one after the other. The canned answers of Tanya AI do not hold for these.
 */
export function asReported(res: OverviewRes, storeId: string | null): OverviewRes {
  const counted = ({ from, to }: MeasureRes) => {
    const { columns, rows } = demoReport('stores', { from, to }, storeId, res.today).tables[0]!;
    return (column: 'payments' | 'income' | 'profit') => {
      const at = columns.findIndex(({ id }) => id === column) - 1;
      return rows.map(({ key, label, values }) => ({ key, label, value: values[at] ?? 0 }));
    };
  };
  const sum = (rows: readonly { readonly value: number }[]): number =>
    rows.reduce((all, { value }) => all + value, 0);
  const paid = (figure: MeasureRes): MeasureRes => {
    const total = sum(counted(figure)('payments'));
    const rows = figure.rows.map((row) => ({
      ...row,
      value: Math.round((row.value * total) / figure.total / 1_000) * 1_000,
    }));
    // The first takes what the rounding left.
    rows[0]!.value += total - sum(rows);
    return { ...figure, rows, total };
  };
  const earned = (figure: MeasureRes): MeasureRes => {
    const of = counted(figure);
    const total = sum(of('profit'));
    const income = sum(of('income'));
    return {
      ...figure,
      rows:
        storeId === null
          ? [...of('profit')].sort((a, b) => b.value - a.value)
          : [
              { key: 'revenue', label: 'Pendapatan', value: income },
              { key: 'costs', label: 'Modal dan biaya', value: total - income },
            ],
      total,
    };
  };
  return {
    ...res,
    cards: res.cards.map((card) => {
      const as = card.id === 'payments' ? paid : card.id === 'profit' ? earned : null;
      return as === null
        ? card
        : {
            ...card,
            current: as(card.current),
            previous: card.previous === null ? null : as(card.previous),
          };
    }),
  };
}

const DEMO_PHONES = ['Samsung A15', 'Oppo A3s', 'iPhone 11', 'Vivo Y12', 'Redmi Note 10'];
const DEMO_STAFF = ['Maria Kaisiepo', 'Ferdinand Rumbiak', 'Yohanis Wenda'];

/** The records behind a demo figure, newest first: as many as it counts, or adding up to it. */
export function demoOverviewRecords(
  res: OverviewRes,
  { card: id, figure, row }: OverviewOpen,
): OverviewRecordsRes {
  const card = res.cards.find((one) => one.id === id)!;
  const counted = figure === 'main' ? card.current : card.aside!;
  const value =
    row === null ? counted.total : (counted.rows.find((one) => one.key === row)?.value ?? 0);
  const { measure, unit, stores } = counted;
  const servisan = measure.startsWith('repair.');
  const low = measure === 'inventory.low';
  const late = measure === 'repair.late' || measure === 'purchasing.overdue';
  const used = measure === 'inventory.used';
  // A day picked lists that day; a snapshot reaches back from its end.
  const last = counted.by === 'day' && row !== null ? row : counted.to;
  const end = Date.parse(`${last}T17:30:00+09:00`);
  const pieces = unit === 'count' ? Array<number>(value).fill(1) : demoAmounts(value);
  const several = stores.length > 1 && !(counted.by === 'store' && row !== null);
  const rows = pieces.map((piece, i) => {
    const what = low
      ? null
      : servisan
        ? DEMO_PHONES[i % DEMO_PHONES.length]!
        : used
          ? `K-${String(1290 - i * 3).padStart(5, '0')}`
          : null;
    const label = low
      ? (['LCD Oppo A3s', 'Baterai iPhone 11', 'Konektor cas Type-C'][i % 3] ?? '')
      : used
        ? (counted.rows.find((one) => one.key === row)?.label ??
          counted.rows[i % counted.rows.length]!.label)
        : id === 'costs'
          ? (counted.rows.find((one) => one.key === row)?.label ??
            counted.rows[i % counted.rows.length]!.label)
          : id === 'owed'
            ? `INV-${String(2210 - i * 13)}`
            : id === 'gudang'
              ? `TR-G-${String(118 - i).padStart(4, '0')}`
              : servisan || i % 3 !== 1
                ? `K-${String(1290 - i * 3).padStart(5, '0')}`
                : `J-${String(4410 - i * 7)}`;
    const detail = [
      what,
      several ? stores[i % stores.length]!.name : null,
      low ? null : DEMO_STAFF[i % DEMO_STAFF.length]!,
    ]
      .filter((part) => part !== null)
      .join(' · ');
    // Late ones say by how much, and came in that long before.
    const lateDays = late ? 1 + i * 2 : 0;
    const values = [
      low ? null : end - i * 47 * 60_000 - (late ? (7 + lateDays) * 86_400_000 : 0),
      ...(servisan || low ? [] : [piece]),
    ];
    return {
      key: `r${String(i)}`,
      label,
      detail,
      values,
      before: values.map(() => null),
      ...(late ? { lateDays } : {}),
    };
  });
  const amount = used ? 'used' : id === 'owed' || id === 'gudang' ? 'owed' : 'amount';
  return {
    from: counted.from,
    to: counted.to,
    stores,
    table: {
      id: 'records',
      columns: [
        { id: 'record', unit: 'text', compares: false },
        { id: 'when', unit: 'time', compares: false },
        ...(servisan || low ? [] : [{ id: amount, unit, compares: false } as const]),
      ],
      rows,
      total:
        servisan || low
          ? null
          : { key: '', label: 'Total', values: [null, value], before: [null, null] },
      snapshot: false,
    },
    cut: false,
  };
}

/** An amount in a few uneven parts, to the thousand, adding up to it. */
function demoAmounts(whole: number): number[] {
  if (whole === 0) return [];
  const many = whole < 100_000 ? 1 : whole < 600_000 ? 3 : 6;
  const parts = Array.from(
    { length: many },
    (_, i) => Math.round((whole * (i + 2)) / ((many * (many + 3)) / 2) / 1_000) * 1_000,
  );
  parts[many - 1]! += whole - parts.reduce((sum, part) => sum + part, 0);
  return parts;
}
