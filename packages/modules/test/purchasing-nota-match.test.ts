// A nota's lines, in the supplier's shorthand, fill the order's parts; what is unsure is marked.
import type { NotaLine, ReadNotaRes } from '@bolusi/schemas';
import { describe, expect, test } from 'vitest';

import { matchNota, notaWord } from '../src/purchasing/nota-match.js';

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
    const match = matchNota(
      ORDER,
      read([
        line('bat samsung a55', { qty: 3, unitRp: 150_000, lineRp: 450_000 }),
        line('lcd iphone 11 incel hitam'),
      ]),
    );
    expect(match.fills['lcd']).toMatchObject({ qty: 2, unitRp: 450_000, doubtful: false });
    expect(match.fills['bat']).toMatchObject({ qty: 3, unitRp: 150_000 });
    expect(match.fills['cam']).toBeUndefined();
    expect(match.extra).toEqual([]);
  });

  test('the supplier’s shorthand is a sure match; a loose one fills the part but is marked', () => {
    const match = matchNota(
      ORDER,
      read([line('lcd ip 11 inc hitam'), line('batre samsung a55 ori')]),
    );
    expect(match.fills['lcd']?.doubtful).toBe(false);
    expect(match.fills['bat']?.doubtful).toBe(true);
  });

  test('a line on no part of the order is listed apart, never forced onto one', () => {
    const match = matchNota(
      ORDER,
      read([line('lcd iphone 11 incell hitam'), line('tempered glass')]),
    );
    expect(match.extra.map((extra) => extra.text)).toEqual(['tempered glass']);
    expect(Object.keys(match.fills)).toEqual(['lcd']);
  });

  test('a line the model was unsure of, or whose sums are off, is marked to check', () => {
    const match = matchNota(
      ORDER,
      read([line('lcd iphone 11 incell hitam', { sure: false }), line('baterai samsung a55')], {
        lineChecks: [true, false],
        totalCheck: false,
      }),
    );
    expect(match.fills['lcd']?.doubtful).toBe(true);
    expect(match.fills['bat']?.doubtful).toBe(true);
    expect(match.totalOff).toBe(true);
  });

  test('the supplier’s own words, kept from an earlier receipt, are that part outright', () => {
    const nota = read([line('kd-7781 ori'), line('BAT  Samsung a55')]);
    expect(matchNota(ORDER, nota).fills['cam']).toBeUndefined();
    const match = matchNota(ORDER, nota, [{ word: notaWord('KD-7781 ORI'), itemId: 'cam' }]);
    expect(match.fills['cam']).toMatchObject({ text: 'kd-7781 ori', doubtful: false });
    expect(match.fills['bat']?.text).toBe('BAT  Samsung a55');
    expect(match.extra).toEqual([]);
  });

  test('a piece’s price comes from the amount when only that was read, if it divides', () => {
    const match = matchNota(
      ORDER,
      read([
        line('baterai samsung a55', { qty: 3, unitRp: null, lineRp: 450_000 }),
        line('lcd iphone 11 incell hitam', { qty: 3, unitRp: null, lineRp: 1_000_000 }),
      ]),
    );
    expect(match.fills['bat']?.unitRp).toBe(150_000);
    expect(match.fills['lcd']?.unitRp).toBeNull();
  });
});
