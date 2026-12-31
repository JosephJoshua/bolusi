// The evening summary in words: what stood out first, each figure beside its usual day.
import type { AskEntry, SummaryRes } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { listTitle } from './answer.js';
import { summaryView } from './summary.js';

const STORE = '00000000-0000-4000-8000-000000000001';

test('a figure that stood out leads, said against its top; the rest against their middle', () => {
  const view = summaryView({
    day: '2026-12-06',
    stores: [
      {
        id: STORE,
        name: 'Sorong Kota',
        figures: [
          {
            measure: 'repair.received',
            unit: 'count',
            value: 12,
            usual: { median: 11, low: 3, high: 20 },
            stands: null,
          },
          {
            measure: 'money.refunds',
            unit: 'rupiah',
            value: 750_000,
            usual: { median: 0, low: 0, high: 300_000 },
            stands: 'high',
          },
          { measure: 'money.costs', unit: 'rupiah', value: 0, usual: null, stands: null },
          {
            measure: 'repair.cancelled',
            unit: 'count',
            value: 0,
            usual: { median: 0, low: 0, high: 3 },
            stands: null,
          },
        ],
        checks: [
          { measure: 'repair.late', value: 2 },
          { measure: 'inventory.low', value: 0 },
        ],
      },
    ],
  });
  expect(view.looks).toStrictEqual([
    {
      key: `${STORE}:money.refunds`,
      store: 'Sorong Kota',
      text: 'Pengembalian dana Rp\u00a0750.000',
      detail: 'Sorong Kota · biasanya paling banyak Rp 300.000',
    },
    {
      key: `${STORE}:repair.late`,
      store: 'Sorong Kota',
      text: '2 servisan terlambat',
      detail: 'Sorong Kota',
    },
  ]);
  const rows = view.stores[0]!.rows;
  expect(rows.map((row) => row.usual)).toStrictEqual([
    'biasanya sekitar 11',
    'biasanya paling banyak Rp 300.000',
    // A new store has no usual day yet.
    null,
    'biasanya tidak ada',
  ]);
});

test('looks are ranked over every store: money, then late work, then stock', () => {
  const store = (id: string, name: string, checks: Record<string, number>) => ({
    id,
    name,
    figures: [],
    checks: Object.entries(checks).map(([measure, value]) => ({
      measure: measure as 'repair.late',
      value,
    })),
  });
  const view = summaryView({
    day: '2026-12-24',
    stores: [
      store('a', 'Manokwari', { 'repair.late': 1, 'inventory.low': 1 }),
      store('b', 'Sentani', { 'repair.late': 6, 'purchasing.overdue': 900_000 }),
      store('c', 'Sorong Kota', { 'inventory.low': 9, 'purchasing.overdue': 4_200_000 }),
    ],
  });
  expect(view.looks.map((look) => look.key)).toStrictEqual([
    'c:purchasing.overdue',
    'b:purchasing.overdue',
    'b:repair.late',
    'a:repair.late',
    'c:inventory.low',
    'a:inventory.low',
  ]);
});

test('a day before the business had records is blank; a quiet day of a working store is not', () => {
  const day = (value: number, usual: { median: number; low: number; high: number } | null) =>
    summaryView({
      day: '2026-12-24',
      stores: [
        {
          id: STORE,
          name: 'Sentani',
          figures: [{ measure: 'money.payments', unit: 'rupiah', value, usual, stands: null }],
          checks: [{ measure: 'repair.late', value: 0 }],
        },
      ],
    }).blank;
  expect(day(0, null)).toBe(true);
  expect(day(50_000, null)).toBe(false);
  expect(day(0, { median: 0, low: 0, high: 100_000 })).toBe(false);
});

test('the weekly check leads with its records called by what was done, and says when all is well', () => {
  const week = (
    from: string,
    findings: NonNullable<SummaryRes['week']>['findings'],
    unchecked = 0,
  ) =>
    summaryView({
      day: '2027-01-03',
      week: { from, to: '2027-01-03', findings, unchecked },
      stores: [{ id: STORE, name: 'Sentani', figures: [], checks: [] }],
    });
  const row = (value: AskEntry['value']): AskEntry => ({
    id: '1',
    storeId: STORE,
    storeName: 'Sentani',
    title: 'Servisan dibatalkan: ST-0012',
    customerName: null,
    at: 0,
    value,
    status: null,
    facts: [],
    lines: [],
    figures: [],
    record: null,
  });
  const source = (ref: string, value: AskEntry['value']) => ({
    ref,
    kind: 'changes' as const,
    about: 'Servisan dibatalkan',
    found: 31,
    rows: [row(value)],
  });
  const finding = {
    id: STORE,
    storeId: STORE,
    title: '31 dibatalkan',
    text: 'Cek pembatalan.',
    sources: [source('S1', null), source('S2', { value: 9, unit: 'count' })],
    verdict: null,
  };
  const view = week('2026-12-28', [finding]);
  expect(view.blank).toBe(false);
  expect(view.week?.heading).toBe('Pemeriksaan mingguan 28\u00a0Desember sampai 3\u00a0Januari');
  expect(view.week?.card).toEqual({
    text: '31 dibatalkan',
    detail: 'Sentani\u00a0· minggu lalu',
  });
  expect(
    view.week?.findings[0]?.sources.map((one) => (one.kind === 'list' ? listTitle(one.list) : '')),
  ).toEqual(['Servisan dibatalkan (31)', 'Servisan dibatalkan']);

  const quiet = week('2026-12-28', []);
  expect(quiet.blank).toBe(false);
  expect(quiet.week).toMatchObject({
    findings: [],
    more: [],
    note: 'Tidak ada yang perlu dicek.',
    card: null,
  });

  // Five stand in view, and none of the others is lost: they wait behind a press.
  const titles = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const many = week(
    '2026-12-28',
    titles.map((title) => ({ ...finding, title })),
  ).week!;
  expect(many.findings.map((one) => one.title)).toEqual(titles.slice(0, 5));
  expect(many.more.map((one) => one.title)).toEqual(titles.slice(5));
  expect(many.card?.detail).toBe('Sentani\u00a0· minggu lalu, dan 7 hal lain');
  expect(many.note).toBeNull();

  // What could not be looked into is said, never "nothing needs checking".
  const cut = week('2026-12-28', [], 4).week!;
  expect(cut.note).toBe('Bolusi belum selesai memeriksa 4 hal tidak biasa.');
  expect(cut.card?.text).toBe(cut.note);
});
