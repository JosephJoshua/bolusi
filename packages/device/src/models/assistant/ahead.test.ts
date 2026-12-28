// What an owner reads on Perkiraan uang: the day the money is gone before the safe limit, and which
// step covers what is missing.
import { describe, expect, test } from 'vitest';

import { t } from '@bolusi/i18n';
import type { AheadRes } from '@bolusi/schemas';

import { aheadModel } from './ahead.js';

const A = 'a';
const B = 'b';

/** 30 November with 10.000.000, going to `lefts` on the days after it. */
function res(lefts: readonly number[], over: Partial<AheadRes> = {}): AheadRes {
  const days = [10_000_000, ...lefts].map((left, index) => ({
    day: new Date(Date.UTC(2026, 10, 30 + index)).toISOString().slice(0, 10),
    income: 0,
    out: 0,
    left,
  }));
  const lowest = days.reduce((low, one) => (one.left < low.left ? one : low));
  const safe = 5_000_000;
  const under = days.find((one) => one.left < safe);
  return {
    today: '2026-11-30',
    stores: [
      { id: A, name: 'Toko Satu' },
      { id: B, name: 'Toko Dua' },
    ],
    deviceStoreId: A,
    ready: true,
    weeks: 8,
    money: { drawers: 4_000_000, accounts: 6_000_000 },
    unset: [],
    days,
    lowest: { day: lowest.day, left: lowest.left },
    short: under === undefined ? null : { day: under.day, gap: safe - lowest.left },
    spare: Math.max(0, lowest.left - safe),
    causes: [],
    week: null,
    coming: [],
    owing: { amount: 0, count: 0 },
    steps: [
      { kind: 'owing', amount: 3_000_000, closes: true, count: 2, storeIds: [A, B] },
      { kind: 'pickup', amount: 900_000, closes: false, count: 1, storeIds: [B] },
    ],
    settings: { payday: 1, safe },
    canChange: true,
    whole: true,
    suggestedSafe: null,
    ...over,
  };
}

describe('aheadModel', () => {
  test('the estimate says the days it is counted from: whole weeks back from yesterday', () => {
    expect(aheadModel(res([3_000_000], { weeks: 5 })).chart!.note).toBe(
      'Perkiraan dari catatan 5 minggu terakhir (26\u00a0Okt sampai 29\u00a0Nov).',
    );
  });

  test('money that runs out: the day it is gone first, then the safe limit passed before it', () => {
    const { headline, chart, steps } = aheadModel(res([3_000_000, -2_000_000, 1_000_000]));
    expect(headline.tone).toBe('short');
    expect(headline.title).toContain('2.000.000');
    const gone = t('auth.ahead.starts', { when: '2\u00a0Des' });
    expect(headline.details[0]!.startsWith(gone)).toBe(true);
    expect(headline.details[0]).toContain('besok');
    // The line really goes under zero, and its lowest day is the one marked.
    expect(chart!.points.map((one) => one.value)).toEqual([
      10_000_000, 3_000_000, -2_000_000, 1_000_000,
    ]);
    expect(chart!.resting.key).toBe('2026-12-02');
    expect(steps[0]!.closes).toBe(t('auth.ahead.closes'));
  });

  test('under the safe limit only, nothing says the money is gone', () => {
    const { headline, steps } = aheadModel(res([4_000_000]));
    expect(headline.title).toContain('1.000.000');
    expect(headline.details[0]).toBe(t('auth.ahead.startsUnder', { when: 'besok' }));
    expect(steps[0]!.closes).toBe(t('auth.ahead.closesSafe'));
  });

  test('a step opens this device’s store alone, and says so when it is about several', () => {
    const [owing, pickup] = aheadModel(res([-1])).steps;
    expect(owing!.open!.label).toContain('Toko Satu');
    expect(pickup!.open).toBeNull();
  });

  test('with too few records it names no estimate', () => {
    const { headline, chart } = aheadModel(res([6_000_000], { ready: false, weeks: 1 }));
    expect(headline.tone).toBe('early');
    expect(chart).toBeNull();
  });
});
