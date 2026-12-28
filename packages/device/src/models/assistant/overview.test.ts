// Beranda's cards: each figure said against the period before, in words, with its chart.
import { formatDayTimeInText, t } from '@bolusi/i18n';
import { AI_REST_ROW_KEY, type MeasureRes, type OverviewCard } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { demoOverview } from './demo-overview.js';
import { overviewModel } from './overview.js';

test('today is said against the same weekday last week, in words', () => {
  const model = overviewModel(demoOverview('today', null), 'today');
  const payments = model.cards.find((card) => card.id === 'payments')!;
  // The same name as the measure, so a chart kept from Tanya AI reads as the same figure.
  expect(payments.figure.title).toBe('Pembayaran masuk');
  expect(payments.comparison).toBe('Senin\u00a0lalu, sehari penuh: Rp\u00a0610.000');
  // Today alone splits by store: no day chart, so no legend.
  expect(payments.figure.days).toBeNull();
  expect(payments.legend).toBeNull();
});

test('the days are said once for the page, and on a card only where they differ', () => {
  const today = overviewModel(demoOverview('today', null), 'today');
  expect(today.period).toBe('30 November 2026');
  const daysOf = (model: typeof today, id: string) =>
    model.cards.find((card) => card.id === id)!.days;
  expect(daysOf(today, 'payments')).toBeNull();
  // What stands now stands on the day shown; Untung rugi always counts its month.
  expect(daysOf(today, 'open')).toBeNull();
  expect(daysOf(today, 'profit')).toBe('1–30 November 2026');
  const month = overviewModel(demoOverview('month', null), 'month');
  expect(month.period).toBe('1–30 November 2026');
  expect(daysOf(month, 'payments')).toBeNull();
  expect(daysOf(month, 'open')).toBe('Per 30 November 2026');
});

test('a week of one day so far does not repeat its total as that day', () => {
  const res = demoOverview('week', null);
  const weekFrom = (from: string) =>
    overviewModel(
      {
        ...res,
        from,
        cards: res.cards.map((card) =>
          card.current.by === 'day'
            ? {
                ...card,
                current: {
                  ...card.current,
                  from,
                  rows: card.current.rows.filter((row) => row.key >= from),
                },
              }
            : card,
        ),
      },
      'week',
    ).cards.find((card) => card.id === 'payments')!.figure;
  expect(res.cards.find((card) => card.id === 'payments')!.current.by).toBe('day');
  expect(weekFrom(res.to).rows).toEqual([]);
  const yesterday = new Date(Date.parse(res.to) - 86_400_000).toISOString().slice(0, 10);
  expect(weekFrom(yesterday).rows).not.toEqual([]);
});

/** The demo's cards with some of their figures replaced. */
function cardsWith(
  period: 'today' | 'week' | 'month',
  change: (card: OverviewCard) => Partial<Record<'current' | 'previous', number>>,
) {
  const res = demoOverview(period, null);
  const as = (result: MeasureRes, total: number | undefined): MeasureRes =>
    total === undefined ? result : { ...result, total, rows: total === 0 ? [] : result.rows };
  return overviewModel(
    {
      ...res,
      cards: res.cards.map((card) => {
        const { current, previous } = change(card);
        return {
          ...card,
          current: as(card.current, current),
          previous: card.previous === null ? null : as(card.previous, previous),
        };
      }),
    },
    period,
  );
}

test('a day still running names the whole day behind it, never "lebih sedikit"', () => {
  const comparisonOf = (period: 'today' | 'week', id: string, current: number, previous: number) =>
    cardsWith(period, (card) => (card.id === id ? { current, previous } : {})).cards.find(
      (card) => card.id === id,
    )!.comparison;
  expect(comparisonOf('today', 'payments', 0, 2_670_000)).toBe(
    'Senin\u00a0lalu, sehari penuh: Rp\u00a02.670.000',
  );
  expect(comparisonOf('today', 'received', 2, 7)).toBe('Senin\u00a0lalu, sehari penuh: 7 servisan');
  // Ahead of a whole day already, or the same as it, is true at any hour.
  expect(comparisonOf('today', 'payments', 3_000_000, 2_670_000)).toBe(
    'Rp\u00a0330.000 lebih banyak dari Senin\u00a0lalu',
  );
  // The demo's today is a Monday, so its week is that one running day.
  expect(comparisonOf('week', 'payments', 0, 2_670_000)).toBe(
    'Senin\u00a0lalu, sehari penuh: Rp\u00a02.670.000',
  );
});

test('nothing is compared with days before the business had any record', () => {
  const before = cardsWith('month', () => ({ previous: 0 }));
  expect(before.cards.map((card) => card.comparison)).toStrictEqual(before.cards.map(() => null));
  const payments = before.cards.find((card) => card.id === 'payments')!;
  expect(payments.legend).toBeNull();
  expect(payments.figure.days!.points.every((point) => point.compare === null)).toBe(true);
  // One figure that was nothing among others that were not is still a comparison.
  const some = cardsWith('today', (card) => (card.id === 'costs' ? { previous: 0 } : {}));
  expect(some.cards.find((card) => card.id === 'costs')!.comparison).toMatch(/lebih banyak dari/);
});

test('a month is drawn day by day with last month in grey beside each day', () => {
  const model = overviewModel(demoOverview('month', null), 'month');
  const payments = model.cards.find((card) => card.id === 'payments')!;
  const points = payments.figure.days!.points;
  expect(points).toHaveLength(30);
  expect(points.every((point) => point.compare !== null)).toBe(true);
  expect(points[0]!.tip.compare).toMatch(/^Bulan\u00a0lalu Rp/);
  expect(payments.legend).toStrictEqual({ value: 'Bulan ini', compare: 'Bulan\u00a0lalu' });
  expect(payments.comparison).toMatch(/dari bulan\u00a0lalu$/);
});

test('a card says its second figure, and an overdue debt as a warning', () => {
  const model = overviewModel(demoOverview('week', null), 'week');
  expect(model.cards.find((card) => card.id === 'received')!.aside).toStrictEqual({
    text: '8 sudah diambil',
    warning: false,
  });
  expect(model.cards.find((card) => card.id === 'owed')!.aside).toStrictEqual({
    text: 'Rp 1.200.000 lewat jatuh tempo',
    warning: true,
  });
  // What stood at the end of today is not compared.
  expect(model.cards.find((card) => card.id === 'cash')!.comparison).toBeNull();
});

test('money given back is said under Pembayaran masuk, and not at all when none was', () => {
  const asideOf = (period: 'today' | 'month', store: string) => {
    const { stores } = overviewModel(demoOverview(period, null), period);
    const storeId = stores.find(({ name }) => name === store)!.id;
    return overviewModel(demoOverview(period, storeId), period).cards.find(
      (card) => card.id === 'payments',
    )!.aside;
  };
  expect(asideOf('month', 'Toko Sorong Kota')).toStrictEqual({
    text: 'Rp\u00a0150.000 dikembalikan ke pelanggan',
    warning: false,
  });
  expect(asideOf('today', 'Toko Sorong Kota')).toBeNull();
});

test("this device's store opens its lists, another store only its Kas", () => {
  // Every store: another store's lists are not on this device, so no card opens one.
  const every = overviewModel(demoOverview('today', null), 'today');
  expect(every.cards.map((card) => card.place)).toStrictEqual(every.cards.map(() => null));
  // Toko Sorong Kota is the demo device's store: low parts open their own list.
  const sentani = every.stores.find((store) => store.name === 'Toko Sorong Kota');
  const here = overviewModel(demoOverview('today', sentani?.id ?? null), 'today');
  expect(Object.fromEntries(here.cards.map((card) => [card.id, card.place]))).toStrictEqual({
    payments: 'kas',
    open: 'board',
    received: 'board',
    cash: 'kas',
    costs: 'kas',
    used: 'low',
    owed: 'bills',
    gudang: 'bills',
    // Laba rugi opens each part whose buy price it still waits on, not the card.
    profit: null,
  });
  expect(here.cards.find((card) => card.id === 'profit')!.unpriced).toStrictEqual({
    parts: [
      { id: 'i-1', name: 'LCD iPhone 11' },
      { id: 'i-3', name: 'Konektor cas Type-C' },
    ],
    more: 0,
    opens: true,
    note: null,
  });
  // Abepura is another store.
  const abepura = every.stores.find((store) => store.name === 'Toko Abepura');
  const there = overviewModel(demoOverview('today', abepura?.id ?? null), 'today');
  // Only its Kas opens, as a store visit; its other lists are not on this device.
  expect(Object.fromEntries(there.cards.map((card) => [card.id, card.place]))).toStrictEqual({
    payments: 'kas',
    open: null,
    received: null,
    cash: 'kas',
    costs: 'kas',
    used: null,
    owed: null,
    gudang: null,
    profit: null,
  });
  expect(there.cards.find((card) => card.id === 'cash')!.store).toStrictEqual({
    id: abepura!.id,
    name: 'Toko Abepura',
  });
  expect(there.cards.find((card) => card.id === 'cash')!.openLabel).toBe('Buka Kas Toko Abepura');
  expect(here.cards.find((card) => card.id === 'open')!.openLabel).toBe('Buka Servisan');
  expect(here.cards.every((card) => card.store === null)).toBe(true);
  expect(every.cards.every((card) => card.store === null)).toBe(true);
});

test('money of a week or a month opens Riwayat, where past days are, not today', () => {
  const store = overviewModel(demoOverview('week', null), 'week').stores.find(
    (one) => one.name === 'Toko Sorong Kota',
  )!;
  for (const period of ['week', 'month'] as const) {
    const { cards } = overviewModel(demoOverview(period, store.id), period);
    const places = Object.fromEntries(cards.map((card) => [card.id, card.place]));
    expect(places).toMatchObject({ payments: 'history', costs: 'history', cash: 'kas' });
  }
});

test("at the Gudang, what the stores owe it opens nothing: it is no bill of the Gudang's", () => {
  const every = demoOverview('today', null);
  const sentani = overviewModel(every, 'today').stores.find((s) => s.name === 'Toko Sorong Kota')!;
  const res = demoOverview('today', sentani.id);
  const gudangSide = {
    ...res,
    cards: res.cards.map((card) =>
      card.id === 'gudang'
        ? { ...card, current: { ...card.current, measure: 'inventory.owedToGudang' as const } }
        : card,
    ),
  };
  const card = overviewModel(gudangSide, 'today').cards.find((one) => one.id === 'gudang')!;
  expect(card.place).toBeNull();
  expect(card.openLabel).toBeNull();
});

test('Untung rugi reads as a result for the month, beside the whole of last month', () => {
  // Whatever the period, it counts the month: each store's result, signed in words.
  const every = overviewModel(demoOverview('today', null), 'today');
  const profit = every.cards.find((card) => card.id === 'profit')!;
  expect(profit.figure.title).toBe('Untung rugi');
  expect(profit.figure.totalText).toBe('Untung Rp\u00a05.735.000');
  expect(profit.figure.bars).toBe(false);
  expect(profit.figure.rows.map((row) => [row.label, row.value])).toStrictEqual([
    ['Toko Sorong Kota', 'Untung Rp\u00a06.235.000'],
    ['Toko Abepura', 'Rugi Rp\u00a0500.000'],
  ]);
  expect(profit.comparison).toBe('Oktober 2026: untung Rp\u00a05.162.000');
  expect(profit.figure.totalDanger).toBe(false);
  expect(profit.figure.rows.map((row) => row.danger)).toStrictEqual([false, true]);
  expect(profit.aside).toStrictEqual({
    text: 'Untung belum lengkap: 2 barang belum ada harga belinya',
    warning: true,
  });
  // Every store together: the parts are named, and this device's store is the one to choose.
  expect(profit.place).toBeNull();
  expect(profit.unpriced).toStrictEqual({
    parts: [
      { id: 'i-1', name: 'LCD iPhone 11' },
      { id: 'i-3', name: 'Konektor cas Type-C' },
    ],
    more: 0,
    opens: false,
    note: 'Pilih Toko Sorong Kota untuk mengisi harga beli LCD iPhone 11 dan Konektor cas Type-C.',
  });
  // One store reads line by line, costs with their sign.
  const sentani = every.stores.find((store) => store.name === 'Toko Sorong Kota')!;
  const one = overviewModel(demoOverview('week', sentani.id), 'week');
  const lines = one.cards.find((card) => card.id === 'profit')!.figure.rows;
  expect(lines[0]).toMatchObject({ label: 'Pendapatan servis', value: 'Rp\u00a021.450.000' });
  expect(lines[2]).toMatchObject({ label: 'Modal sparepart', value: '−Rp\u00a08.920.000' });
});

test('Untung rugi names the first few unpriced parts and counts the rest, a folded row too', () => {
  const res = demoOverview('month', '01920000-0000-7000-8000-00000000d001');
  const many = {
    ...res,
    cards: res.cards.map((card) =>
      card.id === 'profit' && card.aside !== null
        ? {
            ...card,
            aside: {
              ...card.aside,
              rows: [
                { key: 'i-1', label: 'LCD iPhone 11', value: 3 },
                { key: 'i-2', label: 'Baterai Samsung A55', value: 2 },
                { key: 'i-3', label: 'Konektor cas Type-C', value: 1 },
                { key: 'i-4', label: 'Tempered glass A15', value: 1 },
                { key: AI_REST_ROW_KEY, label: 'Lainnya', value: 4 },
              ],
              total: 11,
            },
          }
        : card,
    ),
  };
  const profit = overviewModel(many, 'month').cards.find((card) => card.id === 'profit')!;
  expect(profit.unpriced?.parts.map((part) => part.name)).toStrictEqual([
    'LCD iPhone 11',
    'Baterai Samsung A55',
    'Konektor cas Type-C',
  ]);
  expect(profit.unpriced?.more).toBe(2);
  // Not this device's store alone: one sentence, the rest counted at its end.
  const every = { ...many, cards: many.cards.map((card) => ({ ...card })) };
  expect(
    overviewModel({ ...every, deviceStoreId: null }, 'month').cards.find((c) => c.id === 'profit')!
      .unpriced?.note,
  ).toBe('Sparepart: LCD iPhone 11, Baterai Samsung A55, Konektor cas Type-C dan 2 lainnya.');
  // Another store's parts are named only: its own devices price them.
  const abepura = overviewModel(
    demoOverview('month', '01920000-0000-7000-8000-00000000d002'),
    'month',
  );
  expect(abepura.cards.find((card) => card.id === 'profit')!.unpriced).toMatchObject({
    opens: false,
    note: 'Sparepart: LCD iPhone 11 dan Konektor cas Type-C.',
  });
});

test('unpriced parts counted only in another store name that store, not this device’s', () => {
  const res = demoOverview('month', null);
  const abepura = overviewModel(res, 'month').stores.find((s) => s.name === 'Toko Abepura')!;
  const elsewhere = {
    ...res,
    cards: res.cards.map((card) =>
      card.id === 'profit' ? { ...card, asideStoreIds: [abepura.id] } : card,
    ),
  };
  const profit = overviewModel(elsewhere, 'month').cards.find((card) => card.id === 'profit')!;
  expect(profit.unpriced?.note).toBe(
    'Harga beli LCD iPhone 11 dan Konektor cas Type-C diisi dari perangkat Toko Abepura.',
  );
  // Counted in both: each is named, since which part waits in which store is not told.
  const here = {
    ...res,
    cards: res.cards.map((card) =>
      card.id === 'profit' ? { ...card, asideStoreIds: [abepura.id, res.deviceStoreId!] } : card,
    ),
  };
  expect(
    overviewModel(here, 'month').cards.find((card) => card.id === 'profit')!.unpriced?.note,
  ).toBe(
    'Harga beli LCD iPhone 11 dan Konektor cas Type-C diisi dari perangkat Toko Abepura dan Toko Sorong Kota.',
  );
  const own = {
    ...res,
    cards: res.cards.map((card) =>
      card.id === 'profit' ? { ...card, asideStoreIds: [res.deviceStoreId!] } : card,
    ),
  };
  expect(
    overviewModel(own, 'month').cards.find((card) => card.id === 'profit')!.unpriced?.note,
  ).toBe('Pilih Toko Sorong Kota untuk mengisi harga beli LCD iPhone 11 dan Konektor cas Type-C.');
});

test('a store that stopped reporting is named with its last data, and nothing is said otherwise', () => {
  const res = demoOverview('today', null);
  const [one, two] = res.cards[0]!.current.stores;
  const at = Date.now();
  const said = overviewModel({ ...res, behind: [{ ...one!, at }] }, 'today').behind;
  expect(said).toStrictEqual([
    t('auth.overview.noneFromSince', { store: one!.name, time: formatDayTimeInText(at) }),
  ]);
  expect(two).toBeDefined();
  // The one store shown needs no name.
  const alone = demoOverview('today', one!.id);
  expect(overviewModel({ ...alone, behind: [{ ...one!, at }] }, 'today').behind).toStrictEqual([
    t('auth.overview.noneSince', { time: formatDayTimeInText(at) }),
  ]);
  expect(overviewModel({ ...res, behind: undefined }, 'today').behind).toStrictEqual([]);
});
