// "Tanya AI": each figure the answer came from, worded as a card shows it.
import { storeTime, type AiMeasure } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import {
  askStepText,
  conversationTurns,
  conversationWhen,
  endedDrafts,
  openChoices,
} from './model.js';

test("a conversation is listed by the device's own day it was last asked in", () => {
  const now = storeTime(2026, 11, 30, 9, 0);
  expect(conversationWhen(storeTime(2026, 11, 30, 0, 5), now)).toBe('Hari ini');
  expect(conversationWhen(storeTime(2026, 11, 29, 23, 55), now)).toBe('Kemarin');
  expect(conversationWhen(storeTime(2026, 11, 27, 12, 0), now)).toBe('27\u00A0November\u00A02026');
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
    blocks: [{ kind: 'text', spans: [{ text: 'Ada 3 servisan.', bold: false }] }],
    followUps: ['Bagaimana dengan kemarin?'],
    conversationId: conversation,
    turnId: '01920000-0000-7000-8000-0000000000d1',
  });
});

test('a draft is over once a later one corrected it or its person let go of it', () => {
  const cost = { kind: 'money.cost', amountRp: 1, reason: 'r', categoryId: null } as const;
  const turn = (id: string, more: object) => ({
    id,
    question: 'q',
    answer: 'a',
    sources: [],
    today: '2026-11-30',
    followUps: [],
    helpful: null,
    askedAt: 0,
    ...more,
  });
  const turns = conversationTurns({
    id: 'c',
    title: 'q',
    turns: [
      turn('t1', { drafts: [{ ...cost, categoryName: null }] }),
      turn('t2', { drafts: [{ ...cost, categoryName: null, replaces: ['t1'] }], dropped: ['t2'] }),
    ],
  });
  expect([...endedDrafts(turns)].sort()).toEqual([
    ['t1', 'corrected'],
    ['t2', 'dropped'],
  ]);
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

test('choices stay to tap after a tap that failed, until something else is answered', () => {
  const answered = (labels: readonly string[]) =>
    conversationTurns({
      id: '01920000-0000-7000-8000-0000000000c1',
      title: 'Servisan?',
      turns: [
        {
          id: '01920000-0000-7000-8000-0000000000d1',
          question: 'Servisan?',
          answer: 'Servisan mana?',
          sources: [],
          today: '2026-11-30',
          followUps: [],
          ...(labels.length === 0 ? {} : { choices: labels.map((label) => ({ label })) }),
          helpful: null,
          askedAt: 0,
        },
      ],
    })[0]!;
  const back = answered(['Masuk hari ini', 'Masih di toko']);
  const failed = { outcome: { kind: 'offline', message: '' } as const, hidden: false };
  expect(openChoices([])).toEqual([]);
  expect(openChoices([back, failed])).toHaveLength(2);
  expect(openChoices([back, answered([])])).toEqual([]);
  expect(openChoices([{ ...back, hidden: true }])).toEqual([]);
});
