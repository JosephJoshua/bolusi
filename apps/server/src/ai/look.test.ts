import type { MeasureRes } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { checkFindings, findingSignature } from './look.js';

const STORE = '01920000-0000-7000-8000-000000000001';
const result = (over: Partial<MeasureRes> = {}): MeasureRes => ({
  measure: 'money.refunds',
  unit: 'rupiah',
  from: '2026-11-30',
  to: '2026-11-30',
  by: 'total',
  stores: [{ id: STORE, name: 'Sentani' }],
  rows: [{ key: 'total', label: 'Total', value: 750_000 }],
  total: 750_000,
  ...over,
});

test('a finding keeps its amounts whole and is marked about staff by what it cites', () => {
  const results = [
    result(),
    result({ measure: 'repair.cancelled', unit: 'count', by: 'technician' }),
  ];
  const kept = checkFindings(
    {
      findings: [
        { storeId: STORE, text: ' Pengembalian dana  Rp 750.000\nperlu dicek. ', cites: [0, 0] },
        { storeId: STORE, text: 'Satu teknisi membatalkan 4 servisan.', cites: [1] },
      ],
    },
    results,
    new Set([STORE]),
    new Set(),
  );
  expect(kept.map((one) => [one.text, one.aboutStaff, one.sources.length])).toStrictEqual([
    ['Pengembalian dana Rp 750.000 perlu dicek.', false, 1],
    ['Satu teknisi membatalkan 4 servisan.', true, 1],
  ]);
});

test('a look the owner dismissed, or one already said tonight, is not kept', () => {
  const results = [result()];
  const dismissed = new Set([findingSignature(STORE, results)]);
  const found = { findings: [{ storeId: STORE, text: 'Lagi.', cites: [0] }] };
  expect(checkFindings(found, results, new Set([STORE]), dismissed)).toHaveLength(0);
  const twice = {
    findings: [...found.findings, { storeId: STORE, text: 'Sekali lagi.', cites: [0] }],
  };
  expect(checkFindings(twice, results, new Set([STORE]), new Set())).toHaveLength(1);
});
