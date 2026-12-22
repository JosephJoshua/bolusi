// What the server keeps of a night's lesson: only what the person's own questions carry.
import { expect, test } from 'vitest';

import { checkLessons, learningRequest, type LearningContext, type Lessons } from './learning.js';
import type { Memory } from './memories.js';

const DAY = 86_400_000;
/** 30 November 2026, 22.05 WIT. */
const NOW = Date.UTC(2026, 10, 30, 13, 5);
const said = (question: string, daysAgo: number, offered = false) => ({
  conversationId: `c${String(daysAgo)}`,
  question,
  at: NOW - daysAgo * DAY - 3_600_000,
  offered,
});
const memory = (id: string, more: Partial<Memory> = {}): Memory => ({
  id,
  text: `Catatan ${id}.`,
  shared: false,
  proposed: false,
  topic: null,
  times: null,
  until: null,
  keptAt: NOW - 5 * DAY,
  fresh: false,
  ...more,
});
const context = (more: Partial<LearningContext> = {}): LearningContext => ({
  said: [
    said('servisan Sentani hari ini?', 3),
    said('uang masuk Sentani kemarin', 2),
    said('stok LCD Sentani', 1),
    said('bukan, maksud saya toko pusat itu Sorong Kota', 0),
    said('Bagaimana di Sentani bulan lalu?', 0, true),
  ],
  memories: [],
  stores: ['Sentani', 'Sorong Kota'],
  owner: true,
  learning: { learns: true, learnsFrom: 0, readTo: NOW - DAY / 2, quiet: {} },
  now: NOW,
  ...more,
});
type Change = Lessons['changes'][number];
const change = (kind: Change['kind'], more: Partial<Change> = {}): Change => ({
  kind,
  text: 'Biasanya bertanya tentang Toko Sentani.',
  topic: kind === 'habit' ? 'store' : null,
  until: null,
  replaces: null,
  from: [0, 1, 2],
  ...more,
});
const HABIT = { topic: 'store', text: 'Anda biasanya bertanya tentang Manokwari.' } as const;
const PUSAT = { text: 'Toko pusat berarti Toko Sorong Kota.', from: [3] };
const check = (changes: Change[], more: Partial<LearningContext> = {}) =>
  checkLessons({ changes }, context(more));
const texts = (...args: Parameters<typeof check>) => check(...args).add.map((one) => one.text);

test('a habit needs three questions of their own on two days', () => {
  expect(check([change('habit')]).add).toMatchObject([
    { topic: 'store', times: 3, shared: false, known: false, until: '2027-01-28' },
  ]);
  expect(texts([change('habit', { from: [0, 1] })])).toEqual([]);
  // A question it offered itself, one that is not there and one cited twice do not count.
  expect(texts([change('habit', { from: [0, 1, 4] })])).toEqual([]);
  expect(texts([change('habit', { from: [0, 1, 1, 9] })])).toEqual([]);
  const oneDay = [said('Sentani?', 0), said('Sentani lagi', 0), said('Sentani', 0)];
  expect(texts([change('habit')], { said: oneDay })).toEqual([]);
  expect(texts([change('habit', { topic: null })])).toEqual([]);
});

test('a habit forgotten is not guessed at again until its time is over', () => {
  const quiet = (until: number) => ({
    learning: { ...context().learning, quiet: { store: until } },
  });
  expect(texts([change('habit')], quiet(NOW + DAY))).toEqual([]);
  expect(texts([change('habit')], quiet(NOW - DAY))).toHaveLength(1);
  expect(learningRequest(context(quiet(NOW + DAY))).system).toContain('note none: "store"');
});

test('a habit seen again takes the old one’s place without being new, and never what was told', () => {
  const same = memory('h', { topic: 'store', text: 'Biasanya bertanya tentang Toko Sentani.' });
  expect(check([change('habit')], { memories: [same] })).toMatchObject({
    add: [{ known: true, was: 'h' }],
    remove: [],
  });
  expect(
    check([change('habit', { text: 'Biasanya bertanya tentang Sorong Kota.' })], {
      memories: [same],
    }),
  ).toMatchObject({ add: [{ known: false, was: 'h' }], remove: [] });
  expect(check([change('habit', { replaces: 't' })], { memories: [memory('t')] })).toEqual({
    add: [],
    remove: [],
  });
});

test('what they told is kept from a new question, once, and gives way only to later words', () => {
  expect(texts([change('told', PUSAT)])).toEqual([PUSAT.text]);
  // Read on an earlier night: it was noted then, or left out on purpose.
  expect(texts([change('told', { from: [0] })])).toEqual([]);
  expect(
    texts([change('told', PUSAT)], {
      memories: [memory('s', { shared: true, text: 'toko pusat berarti toko sorong kota' })],
    }),
  ).toEqual([]);
  const later = memory('t', { keptAt: NOW });
  expect(
    check([change('told', { ...PUSAT, replaces: 't' }), change('drop', { replaces: 't' })], {
      memories: [later],
    }),
  ).toEqual({ add: [], remove: [] });
  expect(check([change('drop', { replaces: 't' })], { memories: [memory('t')] }).remove).toEqual([
    't',
  ]);
});

test('for everyone only from an owner, without money, and never in place of a note', () => {
  const closed = {
    text: 'Toko Sentani tutup hari Minggu.',
    from: [5],
  };
  const asked = [...context().said, said('ingat Sentani tutup hari minggu, sewanya 5 juta', 0)];
  expect(check([change('business', closed)], { said: asked }).add).toMatchObject([
    { shared: true },
  ]);
  expect(texts([change('business', closed)], { said: asked, owner: false })).toEqual([]);
  expect(
    texts([change('business', { ...closed, text: 'Sewa Sentani Rp 5 juta.' })], { said: asked }),
  ).toEqual([]);
  const shared = memory('s', { shared: true });
  const touch = [
    change('business', { ...closed, replaces: 's' }),
    change('drop', { replaces: 's' }),
  ];
  expect(check(touch, { said: asked, memories: [shared] })).toEqual({ add: [], remove: [] });
});

test('figures they did not write, secrets, customers and days gone by are left out', () => {
  const asked = [said('ingat target 45 juta, pin 482913', 0), said('omset bulan ini', 0)];
  const kept = (text: string, until: string | null = null) =>
    texts([change('told', { text, until, from: [0] })], { said: asked });
  expect(kept('Target omset Rp 45.000.000 sebulan.')).toHaveLength(1);
  expect(kept('Target omset Rp 50.000.000 sebulan.')).toEqual([]);
  expect(kept('PIN adalah 482913.')).toEqual([]);
  expect(kept('Kodenya 482913.')).toEqual([]);
  expect(kept('[[P1]] pelanggan tetap.')).toEqual([]);
  expect(kept('Sentani tutup.', '2026-11-01')).toEqual([]);
  expect(kept('Sentani tutup.', '2026-12-31')).toHaveLength(1);
  expect(kept('Sentani tutup.', '2027-02-31')).toEqual([]);
});

test('a full list keeps what it has: a habit seen again stays, a new note waits', () => {
  const full = Array.from({ length: 50 }, (_, i) => memory(`m${String(i)}`, i === 0 ? HABIT : {}));
  expect(check([change('told', PUSAT), change('habit')], { memories: full })).toMatchObject({
    add: [{ was: 'm0' }],
    remove: [],
  });
});
