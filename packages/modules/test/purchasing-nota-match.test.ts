// A nota's lines, in the supplier's shorthand, fill the order's parts; what is unsure is marked.
import type { NotaLine, ReadNotaRes } from '@bolusi/schemas';
import { describe, expect, test } from 'vitest';

import {
  matchNota,
  notaWord,
  partOfLines,
  piecePriceOfPacks,
  reassign,
  repeatedPages,
  repeatsPage,
  type NotaFill,
  type NotaMatch,
} from '../src/purchasing/nota-match.js';

const part = (itemId: string, name: string) => ({ itemId, name, qty: 2, received: 0 });
const line = (text: string, over: Partial<NotaLine> = {}): NotaLine => ({
  text,
  qty: 2,
  unitRp: 450_000,
  lineRp: 900_000,
  sure: true,
  ...over,
});
const read = (lines: NotaLine[], over: Partial<ReadNotaRes> = {}): ReadNotaRes => ({
  reading: { supplier: null, number: null, date: null, lines, totalRp: null },
  lineChecks: lines.map(() => true),
  totalCheck: null,
  ...over,
});

const ORDER = [
  part('lcd', 'LCD iPhone 11 Incell Hitam'),
  part('bat', 'Baterai Samsung A55'),
  part('cam', 'Kamera belakang Redmi Note 13'),
];

const doubtful = (fill: NotaFill): boolean =>
  fill.unclear || fill.sumsOff || fill.packs || fill.loose;
const one = (match: NotaMatch, itemId: string) => match.fills[itemId]?.[0];

describe('a nota against the order', () => {
  test('shorthand and typos find their part, in any order', () => {
    const match = matchNota(ORDER, [
      read([
        line('bat samsung a55', { qty: 3, unitRp: 150_000, lineRp: 450_000 }),
        line('lcd iphone 11 incel hitam'),
      ]),
    ]);
    expect(one(match, 'lcd')).toMatchObject({
      qty: 2,
      unitRp: 450_000,
      unclear: false,
      loose: false,
    });
    expect(one(match, 'bat')).toMatchObject({ qty: 3, unitRp: 150_000 });
    expect(match.fills['cam']).toBeUndefined();
    expect(match.extra).toEqual([]);
  });

  test('the supplier’s shorthand is a sure match; a loose one fills the part but is marked', () => {
    const match = matchNota(ORDER, [
      read([line('lcd ip 11 inc hitam'), line('batre samsung a55 ori')]),
    ]);
    expect(doubtful(one(match, 'lcd')!)).toBe(false);
    expect(doubtful(one(match, 'bat')!)).toBe(true);
  });

  test('a line on no part of the order is listed apart, never forced onto one', () => {
    const match = matchNota(ORDER, [
      read([line('lcd iphone 11 incell hitam'), line('tempered glass')]),
    ]);
    expect(match.extra.map((extra) => extra.text)).toEqual(['tempered glass']);
    expect(Object.keys(match.fills)).toEqual(['lcd']);
  });

  test('a line the model was unsure of, or whose sums are off, is marked to check', () => {
    const match = matchNota(ORDER, [
      read([line('lcd iphone 11 incell hitam', { sure: false }), line('baterai samsung a55')], {
        lineChecks: [true, false],
        totalCheck: false,
      }),
    ]);
    expect(doubtful(one(match, 'lcd')!)).toBe(true);
    expect(doubtful(one(match, 'bat')!)).toBe(true);
    expect(match.totalOff).toBe(true);
  });

  test('the supplier’s own words, kept from an earlier receipt, are that part outright', () => {
    const nota = read([line('kd-7781 ori'), line('BAT  Samsung a55')]);
    expect(matchNota(ORDER, [nota]).fills['cam']).toBeUndefined();
    const match = matchNota(ORDER, [nota], [{ word: notaWord('KD-7781 ORI'), itemId: 'cam' }]);
    expect(one(match, 'cam')).toMatchObject({ text: 'kd-7781 ori', loose: false });
    expect(one(match, 'bat')?.text).toBe('BAT  Samsung a55');
    expect(match.extra).toEqual([]);
  });

  test('a line nobody could read is no word: never kept, and never found by one kept before', () => {
    expect(['?', ' - ', '…'].map(notaWord)).toEqual(['', '', '']);
    const kept = [
      { word: '?', itemId: 'cam' },
      { word: '', itemId: 'cam' },
    ];
    const match = matchNota(ORDER, [read([line('?')])], kept);
    expect(match.fills['cam']).toBeUndefined();
    expect(match.extra.map((extra) => extra.text)).toEqual(['?']);
  });

  test('a line said the same on two pages is one photographed twice; two on one page are not', () => {
    const said = (page: number, text: string, over = {}) => ({
      page,
      text,
      qty: 2,
      unitRp: 450_000,
      ...over,
    });
    expect(repeatsPage([said(0, 'LCD ip 11'), said(1, 'lcd  ip11.')])).toBe(true);
    expect(repeatsPage([said(0, 'lcd ip 11'), said(0, 'lcd ip 11')])).toBe(false);
    expect(repeatsPage([said(0, 'lcd ip 11'), said(1, 'lcd ip 11', { qty: 3 })])).toBe(false);
    expect(repeatsPage([said(0, 'lcd ip 11'), said(1, 'lcd ip 11', { unitRp: 1 })])).toBe(false);
  });

  test('a page that says most of what another does repeats it, however much of it was read', () => {
    const page = (...texts: string[]) => read(texts.map((text) => line(text)));
    const full = page('lcd ip 11', 'bat a55', 'kabel c');
    // The later one, unless fewer lines were read on the first.
    expect(repeatedPages([full, page('LCD ip11', 'bat  a55.', 'kabeI c')])).toEqual([
      { page: 1, of: 0 },
    ]);
    expect(repeatedPages([page('lcd ip 11', 'bat a55'), null, full])).toEqual([{ page: 0, of: 2 }]);
    // Taken three times, each extra one is a repeat of the first.
    expect(repeatedPages([full, full, full])).toEqual([
      { page: 1, of: 0 },
      { page: 2, of: 0 },
    ]);
    // A fold over one line, other counts, and words nobody could read are no repeat.
    expect(repeatedPages([full, page('kabel c', 'casan', 'tg')])).toEqual([]);
    const other = read(['lcd ip 11', 'bat a55'].map((text) => line(text, { qty: 9 })));
    expect(repeatedPages([full, other])).toEqual([]);
    expect(repeatedPages([page('?'), page('?')])).toEqual([]);
  });

  test('a pack’s price is never a piece’s; its amount over the pieces is, when that is exact', () => {
    const lusin = line('2 lusin baterai samsung a55', { unitRp: 510_000, lineRp: 1_020_000 });
    const [pack] = matchNota(ORDER, [read([lusin])]).fills['bat']!;
    expect(partOfLines([pack!]).unitRp).toBeNull();
    const one = { ...pack!, packs: false, qty: 3, unitRp: 50_000 };
    expect(partOfLines([pack!, one])).toMatchObject({ unitRp: null, pricesDiffer: false });
    expect(piecePriceOfPacks([pack!], 24)).toBe(42_500);
    // Still the packs, no whole packs, not whole rupiah, or several lines: the person's to type.
    for (const pieces of [0, 1, 2, 25, 22]) expect(piecePriceOfPacks([pack!], pieces)).toBeNull();
    expect(piecePriceOfPacks([pack!, pack!], 24)).toBeNull();
    expect(piecePriceOfPacks([one], 24)).toBeNull();
  });

  test('a line put by hand on a part named "Box" counts pieces, and packs again off it', () => {
    const match = matchNota([part('box', 'Box Samsung A55')], [read([line('box hp a55 putih')])]);
    const key = [...match.extra, ...(match.fills['box'] ?? [])][0]!.key;
    const on = reassign(match, key, 'box');
    expect(on.fills['box']![0]!.packs).toBe(false);
    expect(reassign(on, key, null).extra[0]!.packs).toBe(true);
  });

  test('a piece’s price comes from the amount when only that was read, if it divides', () => {
    const match = matchNota(ORDER, [
      read([
        line('baterai samsung a55', { qty: 3, unitRp: null, lineRp: 450_000 }),
        line('lcd iphone 11 incell hitam', { qty: 3, unitRp: null, lineRp: 1_000_000 }),
      ]),
    ]);
    expect(one(match, 'bat')?.unitRp).toBe(150_000);
    expect(one(match, 'lcd')?.unitRp).toBeNull();
  });

  test('several pages are one nota: lines from every page, the total from the page that has it', () => {
    const match = matchNota(ORDER, [
      read([line('lcd iphone 11 incell hitam'), line('tempered glass', { lineRp: 50_000 })]),
      read([line('baterai samsung a55', { lineRp: 300_000 })], {
        reading: {
          supplier: null,
          number: null,
          date: null,
          lines: [line('baterai samsung a55', { lineRp: 300_000 })],
          totalRp: 1_250_000,
        },
      }),
    ]);
    expect(one(match, 'lcd')).toMatchObject({ key: '0.0', page: 0 });
    expect(one(match, 'bat')).toMatchObject({ key: '1.0', page: 1 });
    expect(match.extra.map((extra) => extra.key)).toEqual(['0.1']);
    expect(match).toMatchObject({ totalRp: 1_250_000, linesRp: 1_250_000, totalOff: false });
  });

  test('a total the pages do not make is off; an unread amount leaves it unknown', () => {
    const withTotal = (lines: NotaLine[], totalRp: number | null) =>
      read(lines, { reading: { supplier: null, number: null, date: null, lines, totalRp } });
    expect(
      matchNota(ORDER, [withTotal([line('a')], null), withTotal([line('b')], 1_000_000)]).totalOff,
    ).toBe(true);
    const unread = matchNota(ORDER, [
      withTotal([line('a', { lineRp: null, unitRp: null })], null),
      withTotal([line('b')], 1_000_000),
    ]);
    expect(unread).toMatchObject({ linesRp: null, totalOff: false });
  });

  test('a discount and an ongkir printed on any page count toward the total', () => {
    const page = (lines: NotaLine[], rest: Partial<ReadNotaRes['reading']>) =>
      read(lines, {
        reading: { supplier: null, number: null, date: null, lines, totalRp: null, ...rest },
      });
    const first = [line('a', { qty: 1, unitRp: 600_000, lineRp: 600_000 })];
    const second = [line('b', { qty: 1, unitRp: 400_000, lineRp: 400_000 })];
    const match = matchNota(ORDER, [
      page(first, { shippingRp: 25_000 }),
      page(second, { discountRp: 50_000, totalRp: 975_000 }),
    ]);
    expect(match).toMatchObject({
      linesRp: 1_000_000,
      discountRp: 50_000,
      shippingRp: 25_000,
      totalOff: false,
    });
    expect(
      matchNota(ORDER, [page(first, {}), page(second, { discountRp: 50_000, totalRp: 1_000_000 })])
        .totalOff,
    ).toBe(true);
  });

  test('a person moves a line to another part or to none, and what the part had is set apart', () => {
    const match = matchNota(ORDER, [
      read([
        line('lcd iphone 11 incell hitam'),
        line('kd-7781 ori'),
        line('batre samsung a55 ori'),
      ]),
    ]);
    expect(match.extra.map((extra) => extra.key)).toEqual(['0.1']);
    const picked = reassign(match, '0.1', 'bat');
    expect(one(picked, 'bat')).toMatchObject({ key: '0.1', loose: false });
    expect(picked.extra.map((extra) => extra.key)).toEqual(['0.2']);
    const none = reassign(picked, '0.0', null);
    expect(none.fills['lcd']).toBeUndefined();
    expect(none.extra.map((extra) => extra.key)).toEqual(['0.0', '0.2']);
    expect(reassign(none, '9.9', 'lcd')).toBe(none);
  });

  test('where a line sits on its page comes as a share of the page, when the model said', () => {
    const match = matchNota(ORDER, [
      read([line('lcd iphone 11 incell hitam', { top: 250 }), line('tempered glass')]),
    ]);
    expect(one(match, 'lcd')?.top).toBe(0.25);
    expect(match.extra[0]?.top).toBeNull();
  });

  test('a line of another model or grade is never taken as the ordered part', () => {
    for (const [ordered, billed] of [
      ['LCD Samsung A14', 'lcd samsung a15'],
      ['LCD Oppo A5s', 'lcd oppo a5'],
      ['LCD iPhone 11 Incell', 'lcd iphone 11 pro max original'],
      ['Baterai Redmi 9A', 'baterai redmi 9'],
      ['LCD Redmi Note 10', 'lcd redmi note 11'],
      ['LCD iPhone 11 Incell', 'lcd iphone 11 original'],
    ] as const) {
      const match = matchNota([part('p', ordered)], [read([line(billed)])]);
      const fill = one(match, 'p');
      expect([billed, fill === undefined || doubtful(fill)]).toEqual([billed, true]);
    }
  });

  test('a word kept for another model than it names is not followed', () => {
    const order = [part('a14', 'LCD Samsung A14'), part('a15', 'LCD Samsung A15')];
    const nota = [read([line('lcd samsung a15')])];
    const words = [{ word: 'lcd samsung a15', itemId: 'a14' }];
    expect(Object.keys(matchNota(order, nota, words).fills)).toEqual(['a15']);
    const only = matchNota([order[0]!], nota, words);
    expect(doubtful(one(only, 'a14')!)).toBe(true);
  });

  test('lines plainly the same part add up; a guess takes only a part no line plainly is', () => {
    const match = matchNota(ORDER, [
      read([
        line('lcd iphone 11 incell hitam', { qty: 3, unitRp: 400_000, lineRp: 1_200_000 }),
        line('lcd ip 11 inc hitam', { qty: 1, unitRp: 440_000, lineRp: 440_000 }),
        line('lcd iphone 11'),
      ]),
    ]);
    expect(match.fills['lcd']?.map((fill) => fill.key)).toEqual(['0.0', '0.1']);
    expect(match.extra.map((fill) => fill.key)).toEqual(['0.2']);
    expect(partOfLines(match.fills['lcd']!)).toEqual({
      qty: 4,
      unitRp: 410_000,
      pricesDiffer: true,
    });
  });

  test('a line counted by the dozen or the box is marked, unless the part is itself a box', () => {
    const order = [...ORDER, part('box', 'Box iPhone 11')];
    const match = matchNota(order, [
      read([line('1 lusin baterai samsung a55', { qty: 1 }), line('box iphone 11')]),
    ]);
    expect(one(match, 'bat')).toMatchObject({ packs: true });
    expect(doubtful(one(match, 'bat')!)).toBe(true);
    expect(doubtful(one(match, 'box')!)).toBe(false);
  });

  test('a unit in its own column marks the line as counted in packs, unless it is a piece', () => {
    const units = ['lsn', 'dus', 'roll', 'pcs', 'Bh.', null];
    const marked = units.map((unit) =>
      one(matchNota(ORDER, [read([line('baterai samsung a55', { qty: 2, unit })])]), 'bat')!,
    );
    expect(marked.map((fill) => fill.packs)).toEqual([true, true, true, false, false, false]);
  });
});
