// "Batas biaya AI": this month's spending against each limit, how each limit stands, and the change
// a save sends.
import { describe, expect, test } from 'vitest';

import { aiLimitChange, aiLimitFieldHint, aiLimitsView, aiMonthName } from './model.js';

const STORE = '01920000-0000-7000-8000-0000000000a1';
const ANI = '01920000-0000-7000-8000-0000000000b1';
const BUDI = '01920000-0000-7000-8000-0000000000b2';

const usage = {
  month: '2026-12',
  business: { limitRp: 500_000, spentRp: 410_000 },
  stores: [{ storeId: STORE, name: 'Toko Sentani', limitRp: 100_000, spentRp: 100_000 }],
  features: [
    { feature: 'assistant' as const, limitRp: null, spentRp: 10_000 },
    { feature: 'scan' as const, limitRp: 200_000, spentRp: 40_000 },
  ],
  users: [
    { userId: BUDI, name: 'Budi', limitRp: null, spentRp: 0 },
    { userId: ANI, name: 'Ani', limitRp: 50_000, spentRp: 12_000 },
  ],
};

describe('the month’s spending against each limit', () => {
  const view = aiLimitsView(usage);

  test('the business past 80% uses cheaper models; a store at its limit has stopped', () => {
    expect(view.month).toBe('Biaya Desember 2026');
    expect(view.business).toMatchObject({
      level: 'cheaper',
      share: 0.82,
      usedText: 'Rp 410.000',
      ofText: 'terpakai dari Rp 500.000 · 82%',
      title: 'Batas seluruh usaha',
      levelText: 'Menggunakan model hemat',
    });
    expect(view.stores[0]).toMatchObject({ name: 'Toko Sentani', level: 'stopped', share: 1 });
  });

  test('features in their fixed order, people most spent first, no limit said as spent only', () => {
    expect(view.features.map((row) => row.name)).toEqual(['Membaca nota dan kertas', 'Asisten']);
    expect(view.people.map((row) => row.name)).toEqual(['Ani', 'Budi']);
    expect(view.people[1]).toMatchObject({
      limitRp: null,
      share: null,
      level: 'ok',
      usedText: 'Rp 0',
      ofText: 'terpakai · tanpa batas sendiri',
      title: 'Batas Budi',
    });
  });

  test('a store owner sees only their stores', () => {
    const only = aiLimitsView({ month: '2026-12', stores: usage.stores });
    expect([only.business, only.features, only.people]).toEqual([null, [], []]);
  });

  test('a month the server never sends is shown as it came', () => {
    expect(aiMonthName('2026-13')).toBe('2026-13');
  });
});

describe('the change a save sends', () => {
  const view = aiLimitsView(usage);

  test('each scope with its id; empty removes the row’s own limit', () => {
    expect(aiLimitChange(view.business!, 300_000)).toEqual({
      scope: 'business',
      monthlyRp: 300_000,
    });
    expect(aiLimitChange(view.features[0]!, null)).toEqual({
      scope: 'feature',
      scopeId: 'scan',
      monthlyRp: null,
    });
    expect(aiLimitChange(view.people[0]!, 0)).toEqual({
      scope: 'user',
      scopeId: ANI,
      monthlyRp: 0,
    });
  });

  test('leaving the business empty returns it to the default; another row follows the business', () => {
    expect(aiLimitFieldHint(view.business!)).toBe(
      'Kosongkan untuk menggunakan batas bawaan Rp 500.000.',
    );
    expect(aiLimitFieldHint(view.stores[0]!)).toBe(
      'Kosongkan agar hanya ikut batas seluruh usaha.',
    );
  });
});
