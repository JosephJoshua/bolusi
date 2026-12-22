// What Tanya AI says first: the most pressing thing first, work waiting in several stores as one line.
import type { SummaryRes } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { openingGreeting, openingView } from './opening.js';

type Store = SummaryRes['stores'][number];

const store = (name: string, more: Partial<Store>): Store => ({
  id: `00000000-0000-4000-8000-00000000000${name === 'Sentani' ? '2' : '1'}`,
  name,
  figures: [],
  checks: [],
  ...more,
});
const summary = (...stores: Store[]): SummaryRes => ({ day: '2026-12-06', stores });
/** `hour` o'clock at the stores (WIT). */
const at = (hour: number): number => Date.UTC(2026, 11, 6, hour - 9);
const figure = (measure: Store['figures'][number]['measure'], stands: 'high' | 'low') =>
  ({
    measure,
    unit: 'count',
    value: 4,
    usual: { median: 1, low: 0, high: 3 },
    stands,
  }) as const;

test('late work leads as one line over its stores; a slow start of the day is not news', () => {
  const view = openingView(
    summary(
      store('Sorong Kota', {
        figures: [figure('repair.received', 'low'), figure('repair.cancelled', 'high')],
        checks: [
          { measure: 'inventory.low', value: 3 },
          { measure: 'inventory.slow', value: 8 },
          { measure: 'repair.late', value: 5 },
        ],
      }),
      store('Sentani', {
        checks: [
          { measure: 'repair.late', value: 4 },
          { measure: 'purchasing.overdue', value: 1_200_000 },
        ],
      }),
    ),
    at(9),
  );
  expect(view.points.map(({ text, detail, question }) => [text, detail, question])).toStrictEqual([
    ['9 servisan terlambat', 'Sorong Kota 5 · Sentani 4', 'Servisan mana yang terlambat?'],
    [
      'Utang supplier lewat jatuh tempo Rp\u00a01.200.000',
      'Sentani',
      'Tagihan supplier mana yang lewat jatuh tempo?',
    ],
    [
      '4 servisan batal',
      'Sorong Kota · biasanya paling banyak 3',
      'Servisan mana yang dibatalkan hari ini di Sorong Kota?',
    ],
  ]);
  // Parts to order wait in the summary.
  expect(view.more).toBe(true);
});

test('the greeting follows the hour at the stores', () => {
  expect([3, 9, 12, 16, 19].map((hour) => openingGreeting(at(hour)))).toStrictEqual([
    'Selamat malam!',
    'Selamat pagi!',
    'Selamat siang!',
    'Selamat sore!',
    'Selamat malam!',
  ]);
});

const calm = (measure: Store['figures'][number]['measure']) => ({
  ...figure(measure, 'high'),
  value: 1,
  stands: null,
});
const all: Partial<Store> = {
  figures: [
    calm('money.refunds'),
    calm('repair.cancelled'),
    calm('money.costs'),
    calm('repair.received'),
    calm('money.payments'),
  ],
  checks: [
    { measure: 'repair.late', value: 0 },
    { measure: 'purchasing.overdue', value: 0 },
    { measure: 'inventory.low', value: 0 },
  ],
};

test('nothing urgent is said only when all of it was counted and has a usual day', () => {
  const quiet = (...stores: Store[]) => openingView(summary(...stores), at(9)).quiet;
  expect(quiet(store('Sorong Kota', all))).toBe(true);
  expect(quiet()).toBe(false);
  // Supplier bills this person may not read.
  expect(
    quiet(
      store('Sorong Kota', all),
      store('Sentani', {
        ...all,
        checks: all.checks!.filter(({ measure }) => measure !== 'purchasing.overdue'),
      }),
    ),
  ).toBe(false);
  // A new store has no usual day to judge by.
  expect(
    quiet(
      store('Sentani', { ...all, figures: all.figures!.map((one) => ({ ...one, usual: null })) }),
    ),
  ).toBe(false);
});

test('a slow day is said once it is over, and one store is not named', () => {
  const slow = summary(
    store('Sorong Kota', { ...all, figures: [figure('repair.received', 'low')] }),
  );
  expect(openingView(slow, at(21)).points).toStrictEqual([]);
  expect(openingView(slow, at(22)).points).toMatchObject([
    {
      detail: 'biasanya sekitar 1',
      question: 'Kenapa servisan masuk hari ini sedikit?',
    },
  ]);
});

test('one figure high in several stores is one line', () => {
  const high = { figures: [figure('repair.cancelled', 'high')] };
  expect(
    openingView(summary(store('Sorong Kota', high), store('Sentani', high)), at(9)).points,
  ).toMatchObject([{ text: '8 servisan batal', detail: 'Sorong Kota 4 · Sentani 4' }]);
});
