// What the form says about money about to be spent (money/spend-check.ts).
import type { AheadSpendRes } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import { registerMoneyCatalog } from '../src/money/index.js';
import { spendWarningText, type SpendWarning } from '../src/money/spend-check.js';
import en from '../src/money/i18n/en.json' with { type: 'json' };
import id from '../src/money/i18n/id.json' with { type: 'json' };

const NOW = Date.UTC(2026, 11, 23, 1);

beforeAll(async () => {
  await initI18n({ locale: 'id' });
  registerMoneyCatalog({ id, en });
});

const res = (over: Partial<NonNullable<AheadSpendRes['warning']>>): AheadSpendRes => ({
  amount: 1_234_000,
  unpriced: 0,
  warning: {
    kind: 'empty',
    day: '2026-12-31',
    left: -50_100,
    safe: 500_000,
    spare: 456_000,
    next: { kind: 'salary', dueOn: '2026-12-31', amount: 2_500_000, name: null },
    ...over,
  },
});

const said = (warning: SpendWarning | null) =>
  [warning?.lead, ...(warning?.details ?? []), warning?.most].map((line) =>
    line?.replace(/\u00a0/g, ' '),
  );

test('says what will be missing, what is counted, and the most that is safe, rounded the careful way', () => {
  expect(said(spendWarningText({ kind: 'owner', amount: 1_234_000 }, res({}), NOW))).toEqual([
    'Setelah ini, uang diperkirakan kurang Rp 60.000 pada 31 Des.',
    'Sudah dihitung: gaji Rp 2.500.000 hari itu.',
    'Agar tetap aman, keluarkan paling banyak Rp 450.000.',
  ]);
  const under = res({ kind: 'safe', left: 359_000, spare: 0, next: null });
  expect(said(spendWarningText({ kind: 'costs', amount: 1_234_000 }, under, NOW))).toEqual([
    'Setelah ini, uang diperkirakan tinggal Rp 350.000 pada 31 Des.',
    'Batas aman Anda Rp 500.000.',
    undefined,
  ]);
});

test('an order says what it is counted at; nothing to warn of says nothing', () => {
  const asked = { kind: 'order', orders: [] } as never;
  const bill = { kind: 'bill', dueOn: '2026-12-28', amount: 900_000, name: 'Jaya Cell' } as const;
  expect(said(spendWarningText(asked, res({ next: bill }), NOW))).toEqual([
    'Jika ini dipesan, uang diperkirakan kurang Rp 60.000 pada 31 Des.',
    'Harganya sekitar Rp 1.240.000 menurut harga beli terakhir.',
    'Sudah dihitung: tagihan Jaya Cell Rp 900.000 pada 28 Des.',
    'Agar tetap aman, pesan paling banyak Rp 450.000.',
  ]);
  expect(spendWarningText(asked, { ...res({}), warning: null }, NOW)).toBeNull();
});
