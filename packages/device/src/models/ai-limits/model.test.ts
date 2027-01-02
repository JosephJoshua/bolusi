// "Batas biaya AI": this month's spending against the business's one limit, how it stands, and where
// the money went.
import { describe, expect, test } from 'vitest';

import { aiLimitFieldHint, aiLimitSaved, aiLimitsView, aiMonthName } from './model.js';

const usage = {
  month: '2026-12',
  limitRp: 500_000,
  spentRp: 410_000,
  stores: [
    { name: 'Toko Abepura', spentRp: 10_000 },
    { name: null, spentRp: 2_000 },
    { name: 'Toko Sentani', spentRp: 400_000 },
  ],
  features: [
    { feature: 'assistant' as const, spentRp: 10_000 },
    { feature: 'scan' as const, spentRp: 40_000 },
  ],
  users: [],
};

describe('the month’s spending against the limit', () => {
  const view = aiLimitsView(usage);

  test('near the limit cheaper models are used, and only reading paper spends the share kept for it', () => {
    // Rp 60.000 of that share is unspent, so the rest stops at Rp 440.000 and goes cheaper at 352.000.
    expect(aiLimitsView({ ...usage, spentRp: 351_000 }).level).toBe('ok');
    expect(aiLimitsView({ ...usage, spentRp: 440_000 })).toMatchObject({
      level: 'scansOnly',
      levelText: 'Hanya baca nota yang masih bisa',
    });
    expect(view).toMatchObject({
      month: 'Biaya Desember 2026',
      level: 'cheaper',
      share: 0.82,
      usedText: 'Rp\u00a0410.000',
      ofText: 'terpakai dari Rp\u00a0500.000 · 82%',
      levelText: 'Mode hemat aktif',
    });
  });

  test('at the limit, or with a limit of Rp 0, AI has stopped', () => {
    expect(aiLimitsView({ ...usage, spentRp: 500_000 })).toMatchObject({
      level: 'stopped',
      share: 1,
    });
    expect(aiLimitsView({ ...usage, limitRp: 0, spentRp: 0 })).toMatchObject({
      level: 'stopped',
      share: 1,
    });
    expect(aiLimitsView({ ...usage, spentRp: 0 })).toMatchObject({ level: 'ok', levelText: null });
  });

  test('where it went, most spent first; a group nothing was spent on is left out', () => {
    expect(view.groups.map(({ key, rows }) => [key, rows.map((row) => row.name)])).toEqual([
      ['stores', ['Toko Sentani', 'Toko Abepura', 'Bukan dari satu toko']],
      ['features', ['Membaca nota dan kertas', 'Menjawab di Tanya AI']],
    ]);
    expect(view.groups[0]!.rows[0]!.spentText).toBe('Rp\u00a0400.000');
  });

  test('a month the server never sends is shown as it came', () => {
    expect(aiMonthName('2026-13')).toBe('2026-13');
  });
});

test('an emptied amount returns to the default, and the save says the amount it left', () => {
  expect(aiLimitFieldHint()).toBe(
    'Jika habis, AI berhenti sampai bulan depan. Jika dikosongkan, batasnya Rp\u00a0500.000.',
  );
  expect(aiLimitSaved(null)).toBe('Batas biaya AI sekarang Rp\u00a0500.000 per bulan.');
  expect(aiLimitSaved(750_000)).toBe('Batas biaya AI sekarang Rp\u00a0750.000 per bulan.');
});
