// Beranda's cards: each figure said against the period before, in words, with its chart.
import { AI_REST_ROW_KEY } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { demoOverview } from './demo-overview.js';
import { overviewModel } from './overview.js';

test('today is said against the same weekday last week, in words', () => {
  const model = overviewModel(demoOverview('today', null), 'today');
  const payments = model.cards.find((card) => card.id === 'payments')!;
  // The same name as the measure, so a chart kept from Tanya AI reads as the same figure.
  expect(payments.figure.title).toBe('Pembayaran masuk');
  expect(payments.comparison).toMatch(/^Rp [\d.]+ lebih (banyak|sedikit) dari Senin\u00a0lalu$/);
  // Today alone splits by store: no day chart, so no legend.
  expect(payments.figure.days).toBeNull();
  expect(payments.legend).toBeNull();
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

test("this device's store opens its lists, another store only its Kas", () => {
  // Every store: another store's lists are not on this device, so no card opens one.
  const every = overviewModel(demoOverview('today', null), 'today');
  expect(every.cards.map((card) => card.place)).toStrictEqual(every.cards.map(() => null));
  // Toko Sorong Kota is the demo device's store: late servisan and low parts open their own lists.
  const sentani = every.stores.find((store) => store.name === 'Toko Sorong Kota');
  const here = overviewModel(demoOverview('today', sentani?.id ?? null), 'today');
  expect(Object.fromEntries(here.cards.map((card) => [card.id, card.place]))).toStrictEqual({
    payments: 'kas',
    open: 'late',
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
  expect(here.cards.find((card) => card.id === 'open')!.openLabel).toBe('Lihat yang terlambat');
  expect(here.cards.every((card) => card.store === null)).toBe(true);
  expect(every.cards.every((card) => card.store === null)).toBe(true);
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

test('Laba rugi reads as a result for the month, beside the whole of last month', () => {
  // Whatever the period, it counts the month: each store's result, signed in words.
  const every = overviewModel(demoOverview('today', null), 'today');
  const profit = every.cards.find((card) => card.id === 'profit')!;
  expect(profit.figure.title).toBe('Laba rugi bulan ini');
  expect(profit.figure.totalText).toBe('Laba Rp\u00a05.735.000');
  expect(profit.figure.bars).toBe(false);
  expect(profit.figure.rows.map((row) => [row.label, row.value])).toStrictEqual([
    ['Toko Sorong Kota', 'Laba Rp\u00a06.235.000'],
    ['Toko Abepura', 'Rugi Rp\u00a0500.000'],
  ]);
  expect(profit.comparison).toBe('Oktober 2026: laba Rp\u00a05.162.000');
  expect(profit.figure.totalDanger).toBe(false);
  expect(profit.figure.rows.map((row) => row.danger)).toStrictEqual([false, true]);
  expect(profit.aside).toStrictEqual({
    text: 'Laba belum lengkap: 2 sparepart belum ada harga beli',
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

test('Laba rugi names the first few unpriced parts and counts the rest, a folded row too', () => {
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
  ).toBe('Sparepart: LCD iPhone 11, Baterai Samsung A55, Konektor cas Type-C dan 2 lagi.');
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
  // Counted here too: choosing this device's store opens them.
  const here = {
    ...res,
    cards: res.cards.map((card) =>
      card.id === 'profit' ? { ...card, asideStoreIds: [abepura.id, res.deviceStoreId!] } : card,
    ),
  };
  expect(
    overviewModel(here, 'month').cards.find((card) => card.id === 'profit')!.unpriced?.note,
  ).toBe('Pilih Toko Sorong Kota untuk mengisi harga beli LCD iPhone 11 dan Konektor cas Type-C.');
});
