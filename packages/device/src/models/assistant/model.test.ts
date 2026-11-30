// "Tanya AI": each figure the answer came from, worded as a card shows it.
import { expect, test } from 'vitest';

import { assistantAnswer, periodName } from './model.js';

const STORE = '01920000-0000-7000-8000-0000000000a1';

test('a period says its shared month or year once', () => {
  expect(periodName('2026-11-30', '2026-11-30')).toBe('30 November 2026');
  expect(periodName('2026-11-01', '2026-11-30')).toBe('1–30 November 2026');
  expect(periodName('2026-11-30', '2026-12-01')).toBe('30 November – 1 Desember 2026');
  expect(periodName('2025-12-31', '2026-01-01')).toBe('31 Desember 2025 – 1 Januari 2026');
});

test('figures are named, counted or in rupiah, and broken down by store or day', () => {
  const view = assistantAnswer({
    answer: 'Ada 3 servisan, Rp 150.000.',
    results: [
      {
        measure: 'repair.received',
        unit: 'count',
        from: '2026-11-30',
        to: '2026-12-01',
        by: 'day',
        stores: [{ id: STORE, name: 'Sorong Kota' }],
        rows: [
          { key: '2026-11-30', label: '2026-11-30', value: 2 },
          { key: '2026-12-01', label: '2026-12-01', value: 1 },
        ],
        total: 3,
      },
      {
        measure: 'money.payments',
        unit: 'rupiah',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
        stores: [],
        rows: [],
        total: 150_000,
      },
    ],
  });
  expect(view.answer).toBe('Ada 3 servisan, Rp\u00A0150.000.');
  expect(view.figures[0]).toMatchObject({
    title: 'Servisan masuk',
    stores: 'Sorong Kota',
    totalText: '3',
    rows: [
      { label: '30 November 2026', value: '2' },
      { label: '1 Desember 2026', value: '1' },
    ],
  });
  expect(view.figures[1]).toMatchObject({
    title: 'Pembayaran masuk',
    stores: 'Belum ada toko',
    totalText: 'Rp 150.000',
    rows: [],
  });
});
