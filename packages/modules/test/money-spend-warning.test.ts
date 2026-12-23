// What the form says about money about to be spent (money/spend-check.ts).
import type { AheadSpendRes } from '@bolusi/schemas';
import { beforeAll, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';

import { registerMoneyCatalog } from '../src/money/index.js';
import { spendWarningText } from '../src/money/spend-check.js';
import en from '../src/money/i18n/en.json' with { type: 'json' };
import id from '../src/money/i18n/id.json' with { type: 'json' };

const NOW = Date.UTC(2026, 11, 23, 1);
const plain = (text: string | undefined) => text?.replace(/\u00a0/g, ' ');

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

test('says what will be missing, why, and what is still safe, rounded the careful way', () => {
  const owner = spendWarningText({ kind: 'owner', amount: 1_234_000 }, res({}), NOW);
  expect(plain(owner?.lead)).toMatch(
    /^Setelah ini, uang diperkirakan kurang Rp 60\.000 pada .*31 Des/,
  );
  expect(owner?.details.map(plain)).toEqual([
    expect.stringMatching(/^Gaji Rp 2\.500\.000 harus dibayar .*31 Des.*\.$/),
    'Yang masih aman digunakan: Rp 450.000.',
  ]);
  const safe = spendWarningText(
    { kind: 'costs', amount: 1_234_000 },
    res({ kind: 'safe', left: 359_000, spare: 0, next: null }),
    NOW,
  );
  expect(plain(safe?.lead)).toMatch(/tinggal Rp 350\.000 .* di bawah batas aman Rp 500\.000\.$/);
  expect(safe?.details).toEqual([]);
});

test('an order says what it is counted at; nothing to warn of says nothing', () => {
  const asked = { kind: 'order', orders: [] } as never;
  expect(spendWarningText(asked, res({ next: null, spare: 0 }), NOW)?.details.map(plain)).toEqual([
    'Pesanan ini sekitar Rp 1.240.000 menurut harga beli terakhir.',
  ]);
  expect(spendWarningText(asked, { ...res({}), warning: null }, NOW)).toBeNull();
});
