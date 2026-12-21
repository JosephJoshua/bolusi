// "Tanya AI": each figure the answer came from, worded as a card shows it.
import {
  AI_REST_ROW_KEY,
  storeTime,
  type AiMeasure,
  type AskRes,
  type MeasureRes,
} from '@bolusi/schemas';
import { expect, test } from 'vitest';

import {
  askStepText,
  assistantAnswer,
  conversationTurns,
  conversationWhen,
  periodName,
  plainAnswer,
} from './model.js';

const STORE = '01920000-0000-7000-8000-0000000000a1';

/** Figures as the server hands them over with an answer. */
function figures(all: readonly MeasureRes[]): AskRes['sources'] {
  return all.map((figure, i) => ({ ref: `S${String(i + 1)}`, kind: 'figure', figure }));
}

test('a period says its shared month or year once', () => {
  expect(periodName('2026-11-30', '2026-11-30')).toBe('30 November 2026');
  expect(periodName('2026-11-01', '2026-11-30')).toBe('1–30 November 2026');
  expect(periodName('2026-11-30', '2026-12-01')).toBe('30 November – 1 Desember 2026');
  expect(periodName('2025-12-31', '2026-01-01')).toBe('31 Desember 2025 – 1 Januari 2026');
});

test('figures are named, counted or in rupiah, and broken down by store or day', () => {
  const view = assistantAnswer({
    answer: 'Ada 3 servisan, Rp 150.000.',
    sources: figures([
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
    ]),
  });
  expect(view.answer).toBe('Ada 3 servisan, Rp\u00A0150.000.');
  expect(view.figures[0]).toMatchObject({
    title: 'Servisan masuk',
    // A store's name never breaks across lines.
    stores: 'Sorong\u00A0Kota',
    totalText: '3',
    rows: [
      // Under a day chart a day is named short; the card says the month and year.
      { label: '30 Nov', value: '2', quiet: false },
      { label: '1 Des', value: '1', quiet: false },
    ],
  });
  expect(view.figures[1]).toMatchObject({
    title: 'Pembayaran masuk',
    stores: 'Belum ada toko',
    totalText: 'Rp 150.000',
    rows: [],
  });
});

test('the folded tail of a long breakdown is marked, so a screen draws it quieter', () => {
  const view = assistantAnswer({
    answer: null,
    sources: figures([
      {
        measure: 'inventory.used',
        unit: 'count',
        from: '2026-11-01',
        to: '2026-11-30',
        by: 'item',
        stores: [
          { id: STORE, name: 'Sorong Kota' },
          { id: STORE, name: 'Toko Sentani' },
        ],
        rows: [
          { key: 'i-1', label: 'LCD iPhone 11', value: 18 },
          { key: AI_REST_ROW_KEY, label: '12 sparepart lain', value: 44 },
        ],
        total: 62,
      },
    ]),
  });
  expect(view.figures[0]).toMatchObject({
    title: 'Sparepart terpakai',
    stores: 'Sorong\u00A0Kota, Toko\u00A0Sentani',
    rows: [
      // The folded rest, though larger, has no bar: the named parts measure against each other.
      { label: 'LCD iPhone 11', value: '18', quiet: false, share: 1 },
      { label: '12 sparepart lain', value: '44', quiet: true, share: 0 },
    ],
  });
});

test('a breakdown by store carries bars against its largest row', () => {
  const view = assistantAnswer({
    answer: null,
    sources: figures([
      {
        measure: 'repair.received',
        unit: 'count',
        from: '2026-11-24',
        to: '2026-11-30',
        by: 'store',
        stores: [{ id: STORE, name: 'Sorong Kota' }],
        rows: [
          { key: 'a', label: 'Sentani', value: 40 },
          { key: 'b', label: 'Abepura', value: 10 },
        ],
        total: 50,
      },
    ]),
  });
  expect(view.figures[0]).toMatchObject({
    bars: true,
    days: null,
    rows: [{ share: 1 }, { share: 0.25 }],
  });
});

test('a breakdown by day becomes a column for every day, a day with none at 0', () => {
  const view = assistantAnswer({
    answer: null,
    sources: figures([
      {
        measure: 'money.payments',
        unit: 'rupiah',
        from: '2026-11-29',
        to: '2026-12-01',
        by: 'day',
        stores: [{ id: STORE, name: 'Sorong Kota' }],
        rows: [
          { key: '2026-11-29', label: '2026-11-29', value: 200_000 },
          { key: '2026-12-01', label: '2026-12-01', value: 50_000 },
        ],
        total: 250_000,
      },
    ]),
  });
  const figure = view.figures[0];
  expect(figure?.bars).toBe(false);
  const days = figure?.days;
  expect(days?.kind).toBe('columns');
  expect(days?.whole).toBe(false);
  expect(days?.peak).toBe('Tertinggi Rp\u00A0200.000 (29 Nov)');
  expect(days?.points.map((point) => [point.key, point.value, point.axisLabel])).toEqual([
    ['2026-11-29', 200_000, '29 Nov'],
    ['2026-11-30', 0, '30 Nov'],
    ['2026-12-01', 50_000, '1 Des'],
  ]);
  expect(days?.points[1]?.tip).toEqual({
    title: '30 November 2026',
    value: 'Rp\u00A00',
    compare: null,
    change: null,
  });
  expect(days?.tick(1_500_000)).toBe('1,5\u00A0jt');
  // Every day is a row too, the one with none quieter.
  expect(figure?.rows).toEqual([
    { key: '2026-11-29', label: '29 Nov', value: 'Rp\u00A0200.000', quiet: false, share: 1 },
    { key: '2026-11-30', label: '30 Nov', value: 'Rp\u00A00', quiet: true, share: 0 },
    { key: '2026-12-01', label: '1 Des', value: 'Rp\u00A050.000', quiet: false, share: 0.25 },
  ]);
});

test('a period longer than the chart holds keeps its rows only', () => {
  const view = assistantAnswer({
    answer: null,
    sources: figures([
      {
        measure: 'repair.received',
        unit: 'count',
        from: '2026-01-01',
        to: '2026-12-01',
        by: 'day',
        stores: [],
        rows: [{ key: '2026-03-01', label: '2026-03-01', value: 1 }],
        total: 1,
      },
    ]),
  });
  expect(view.figures[0]?.days).toBeNull();
});

test('a narrowed figure says what it was narrowed to; one read at a day end says "Per"', () => {
  const view = assistantAnswer({
    answer: 'Ada 2 servisan Samsung di toko.',
    sources: figures([
      {
        measure: 'repair.open',
        unit: 'count',
        from: '2026-11-30',
        to: '2026-11-30',
        by: 'total',
        stores: [{ id: STORE, name: 'Sorong Kota' }],
        filter: { technician: 'Andi', brand: 'Samsung' },
        snapshot: true,
        rows: [{ key: '', label: 'Total', value: 2 }],
        total: 2,
      },
    ]),
  });
  expect(view.figures[0]).toMatchObject({
    title: 'Servisan di toko',
    period: 'Per 30 November 2026',
    filter: 'Merek Samsung · Teknisi Andi',
  });
  expect(view.figures[0]?.spec.filter).toEqual({ technician: 'Andi', brand: 'Samsung' });
});

test("a conversation is listed by the device's own day it was last asked in", () => {
  const now = storeTime(2026, 11, 30, 9, 0);
  expect(conversationWhen(storeTime(2026, 11, 30, 0, 5), now)).toBe('Hari ini');
  expect(conversationWhen(storeTime(2026, 11, 29, 23, 55), now)).toBe('Kemarin');
  expect(conversationWhen(storeTime(2026, 11, 27, 12, 0), now)).toBe('27 November 2026');
});

test('a reopened conversation answers each turn as it was, and keeps a hidden one hidden', () => {
  const conversation = '01920000-0000-7000-8000-0000000000c1';
  const turns = conversationTurns({
    id: conversation,
    title: 'Berapa servisan masuk?',
    turns: [
      {
        id: '01920000-0000-7000-8000-0000000000d1',
        question: 'Berapa servisan masuk?',
        answer: 'Ada 3 servisan.',
        sources: [],
        today: '2026-11-30',
        followUps: ['Bagaimana dengan kemarin?'],
        helpful: true,
        askedAt: 0,
      },
      {
        id: '01920000-0000-7000-8000-0000000000d2',
        question: 'Berapa biaya toko?',
        answer: null,
        sources: [],
        hidden: true,
        today: '2026-11-30',
        followUps: [],
        helpful: null,
        askedAt: 0,
      },
    ],
  });
  expect(turns.map((turn) => [turn.key, turn.hidden, turn.helpful])).toEqual([
    ['01920000-0000-7000-8000-0000000000d1', false, true],
    ['01920000-0000-7000-8000-0000000000d2', true, null],
  ]);
  const first = turns[0]?.outcome;
  expect(first?.kind === 'answered' ? first.answer : null).toMatchObject({
    answer: 'Ada 3 servisan.',
    followUps: ['Bagaimana dengan kemarin?'],
    conversationId: conversation,
    turnId: '01920000-0000-7000-8000-0000000000d1',
  });
});

test('what the assistant does while answering reads as a short line', () => {
  expect(askStepText({ kind: 'thinking' })).toBe('Berpikir…');
  const figure = (measure: AiMeasure) => ({ kind: 'figure', measure }) as const;
  expect(
    askStepText({
      kind: 'looking',
      at: ['repair.received', 'money.payments', 'repair.received', 'money.refunds'].map((one) =>
        figure(one as AiMeasure),
      ),
    }),
  ).toBe('Memeriksa servisan masuk, pembayaran masuk dan pengembalian dana…');
  expect(
    askStepText({
      kind: 'looking',
      at: [
        { kind: 'repairs', words: 'S1A-0100' },
        { kind: 'report', report: 'sales' },
      ],
    }),
  ).toBe('Memeriksa servisan “S1A-0100” dan laporan Penjualan…');
});

test('an answer’s marks are not read as words, whole or half written', () => {
  expect(plainAnswer('**Sentani** turun.\n\n[[S1]]\n\nCek stok.')).toBe(
    'Sentani turun.\n\nCek stok.',
  );
  expect(plainAnswer('Sentani turun.\n[[S')).toBe('Sentani turun.');
});
