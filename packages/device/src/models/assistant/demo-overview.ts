// Beranda's built-in cards in the visual harnesses: two stores over November 2026, counted the way
// the server does, so the cards, comparisons and day charts draw real shapes. NODE-SAFE.
import type { MeasureRes, OverviewCard, OverviewPeriod, OverviewRes } from '@bolusi/schemas';

const STORES = [
  { id: '01920000-0000-7000-8000-00000000d002', name: 'Toko Abepura' },
  { id: '01920000-0000-7000-8000-00000000d001', name: 'Toko Sentani' },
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

/** A store's payments on a day: busier on Saturdays, quieter on Sundays, never random. */
function paymentsOn(day: string, store: number): number {
  const date = new Date(`${day}T00:00:00Z`);
  const weekday = date.getUTCDay();
  const base = store === 0 ? 1_150_000 : 1_650_000;
  const swing = ((date.getUTCDate() * 37 + store * 11) % 9) * 95_000;
  const busy = weekday === 6 ? 1.4 : weekday === 0 ? 0.55 : 1;
  return Math.round(((base + swing) * busy) / 5_000) * 5_000;
}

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
  const span = daysBetween(days.from, days.to).length;
  const cards: OverviewCard[] = [
    {
      id: 'payments',
      current: daily('money.payments', 'rupiah', paymentsOn, days.from, days.to),
      previous: daily('money.payments', 'rupiah', paymentsOn, days.before.from, days.before.to),
      aside: null,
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
          { key: '', label: 'Belum ada teknisi', value: 3 },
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
          { key: 'a-1', label: 'Laci utama · Toko Sentani', value: 2_350_000 },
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
  ];
  // The demo device is in Toko Sentani.
  return { today, from: days.from, to: days.to, deviceStoreId: STORES[1].id, cards };
}
