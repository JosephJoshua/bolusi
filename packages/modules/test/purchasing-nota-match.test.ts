// A nota's lines, in the supplier's shorthand, fill the order's parts; what is unsure is marked.
import type { NotaLine, ReadNotaRes } from '@bolusi/schemas';
import { describe, expect, test } from 'vitest';

import { doubtful, matchNota, notaWord, reassign } from '../src/purchasing/nota-match.js';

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

describe('a nota against the order', () => {
  test('shorthand and typos find their part, in any order, each part once', () => {
    const match = matchNota(ORDER, [
      read([
        line('bat samsung a55', { qty: 3, unitRp: 150_000, lineRp: 450_000 }),
        line('lcd iphone 11 incel hitam'),
      ]),
    ]);
    expect(match.fills['lcd']).toMatchObject({
      qty: 2,
      unitRp: 450_000,
      unclear: false,
      loose: false,
    });
    expect(match.fills['bat']).toMatchObject({ qty: 3, unitRp: 150_000 });
    expect(match.fills['cam']).toBeUndefined();
    expect(match.extra).toEqual([]);
  });

  test('the supplier’s shorthand is a sure match; a loose one fills the part but is marked', () => {
    const match = matchNota(ORDER, [
      read([line('lcd ip 11 inc hitam'), line('batre samsung a55 ori')]),
    ]);
    expect(doubtful(match.fills['lcd']!)).toBe(false);
    expect(doubtful(match.fills['bat']!)).toBe(true);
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
    expect(doubtful(match.fills['lcd']!)).toBe(true);
    expect(doubtful(match.fills['bat']!)).toBe(true);
    expect(match.totalOff).toBe(true);
  });

  test('the supplier’s own words, kept from an earlier receipt, are that part outright', () => {
    const nota = read([line('kd-7781 ori'), line('BAT  Samsung a55')]);
    expect(matchNota(ORDER, [nota]).fills['cam']).toBeUndefined();
    const match = matchNota(ORDER, [nota], [{ word: notaWord('KD-7781 ORI'), itemId: 'cam' }]);
    expect(match.fills['cam']).toMatchObject({ text: 'kd-7781 ori', loose: false });
    expect(match.fills['bat']?.text).toBe('BAT  Samsung a55');
    expect(match.extra).toEqual([]);
  });

  test('a piece’s price comes from the amount when only that was read, if it divides', () => {
    const match = matchNota(ORDER, [
      read([
        line('baterai samsung a55', { qty: 3, unitRp: null, lineRp: 450_000 }),
        line('lcd iphone 11 incell hitam', { qty: 3, unitRp: null, lineRp: 1_000_000 }),
      ]),
    ]);
    expect(match.fills['bat']?.unitRp).toBe(150_000);
    expect(match.fills['lcd']?.unitRp).toBeNull();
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
    expect(match.fills['lcd']).toMatchObject({ key: '0.0', page: 0 });
    expect(match.fills['bat']).toMatchObject({ key: '1.0', page: 1 });
    expect(match.extra.map((one) => one.key)).toEqual(['0.1']);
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
    expect(match.extra.map((one) => one.key)).toEqual(['0.1']);
    const picked = reassign(match, '0.1', 'bat');
    expect(picked.fills['bat']).toMatchObject({ key: '0.1', loose: false });
    expect(picked.extra.map((one) => one.key)).toEqual(['0.2']);
    const none = reassign(picked, '0.0', null);
    expect(none.fills['lcd']).toBeUndefined();
    expect(none.extra.map((one) => one.key)).toEqual(['0.0', '0.2']);
    expect(reassign(none, '9.9', 'lcd')).toBe(none);
  });

  test('where a line sits on its page comes as a share of the page, when the model said', () => {
    const match = matchNota(ORDER, [
      read([line('lcd iphone 11 incell hitam', { top: 250 }), line('tempered glass')]),
    ]);
    expect(match.fills['lcd']?.top).toBe(0.25);
    expect(match.extra[0]?.top).toBeNull();
  });
});
