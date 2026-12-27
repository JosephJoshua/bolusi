// The nota reply's shape is enforced, and the server's arithmetic marks what does not add up.
import { describe, expect, test } from 'vitest';

import { checkNota, notaDoubts, notaRereadRequest, parseNota } from './nota.js';

const line = (qty: number | null, unitRp: number | null, lineRp: number | null) => ({
  text: 'lcd a55',
  qty,
  unitRp,
  lineRp,
  sure: true,
});
const reading = (lines: ReturnType<typeof line>[], totalRp: number | null) => ({
  supplier: null,
  number: null,
  date: null,
  lines,
  totalRp,
});

describe('a nota reply', () => {
  test('that is no reading at all is refused with the reason, for the model to retry', () => {
    expect(() => parseNota('not json')).toThrow('not JSON');
    expect(() => parseNota('[]')).toThrow('not an object');
    expect(() => parseNota('{}')).toThrow('lines');
  });

  test('with an odd value leaves only that value out and marks its line', () => {
    const read = parseNota(
      JSON.stringify({
        ...reading([line(2, 450_000, 900_000)], 900_000),
        legible: 'clear',
        date: '27/11/2026',
        supplier: 'S'.repeat(300),
        discountRp: -50_000,
        lines: [
          { ...line(2, 450_000, 900_000), top: 1200 },
          line(0, 10_000, 0),
          line(-1, -5, 5_000),
          // A price with a fraction is a misread thousands separator, never rupiah.
          line(1, 12.5, 12_500),
          { ...line(1, 5_000, 5_000), text: 'a'.repeat(500) },
          { ...line(1, 7_000, 7_000), text: '' },
          { ...line(null, null, null), text: ' ' },
          'tulisan',
        ],
      }),
    );
    expect(read).toMatchObject({ date: null, discountRp: 50_000, totalRp: 900_000 });
    expect(read.supplier).toHaveLength(200);
    expect(read.lines.map((one) => [one.qty, one.unitRp, one.lineRp, one.sure])).toEqual([
      [2, 450_000, 900_000, true],
      [null, 10_000, 0, false],
      [null, null, 5_000, false],
      [1, null, 12_500, false],
      [1, 5_000, 5_000, true],
      [1, 7_000, 7_000, false],
    ]);
    expect(read.lines[0]!.top).toBeNull();
    expect(read.lines[4]!.text).toHaveLength(200);
  });

  test('of a photo too poor to read has every line in doubt, whatever the model says of each', () => {
    const reply = reading([line(2, 450_000, 900_000), line(1, 5_000, 5_000)], 905_000);
    const read = parseNota(JSON.stringify({ ...reply, legible: 'poor' }));
    expect(read.lines.map((one) => one.sure)).toEqual([false, false]);
    expect(read).not.toHaveProperty('legible');
    expect(notaDoubts(checkNota(read))).toBe(2);
    expect(notaDoubts(checkNota(parseNota(JSON.stringify({ ...reply, legible: 'clear' }))))).toBe(
      0,
    );
  });

  test('is checked line by line and against its total', () => {
    expect(
      checkNota(reading([line(2, 450_000, 900_000), line(3, 150_000, 400_000)], 1_300_000)),
    ).toMatchObject({ lineChecks: [true, false], totalCheck: true });
    expect(checkNota(reading([line(2, 450_000, 900_000)], 1_000_000)).totalCheck).toBe(false);
    // A missing amount is worked out from quantity and price for the total.
    expect(checkNota(reading([line(2, 450_000, null)], 900_000))).toMatchObject({
      lineChecks: [null],
      totalCheck: true,
    });
    // Nothing to check against is no check, never a pass.
    expect(checkNota(reading([line(null, null, 900_000)], null))).toMatchObject({
      lineChecks: [null],
      totalCheck: null,
    });
    expect(checkNota(reading([line(1, null, null)], 900_000)).totalCheck).toBeNull();
    expect(checkNota(reading([], 900_000)).totalCheck).toBeNull();
  });

  test('with a discount or an ongkir makes its total from the lines less the one plus the other', () => {
    const lines = [line(2, 450_000, 900_000), line(1, 100_000, 100_000)];
    expect(checkNota({ ...reading(lines, 950_000), discountRp: 50_000 }).totalCheck).toBe(true);
    expect(
      checkNota({ ...reading(lines, 975_000), discountRp: 50_000, shippingRp: 25_000 }).totalCheck,
    ).toBe(true);
    // The discount is on the paper, yet the total is still not what the lines come to.
    expect(checkNota({ ...reading(lines, 900_000), discountRp: 50_000 }).totalCheck).toBe(false);
    // A reading kept before these were asked has neither.
    expect(checkNota(reading(lines, 1_000_000)).totalCheck).toBe(true);
  });

  test('counts what a person would have to look at, and the second look is told where', () => {
    const clean = checkNota(reading([line(2, 450_000, 900_000)], 900_000));
    expect(notaDoubts(clean)).toBe(0);
    const doubted = checkNota(
      reading(
        [
          line(2, 450_000, 900_000),
          { ...line(1, 80_000, 80_000), text: 'bat a12', sure: false },
          { ...line(3, 150_000, 400_000), text: 'lcd ip 11' },
        ],
        2_000_000,
      ),
    );
    // One line unclear, one whose sums are off, and the total.
    expect(notaDoubts(doubted)).toBe(3);
    const ask = notaRereadRequest({ kind: 'image', mimeType: 'image/jpeg', base64: '' }, doubted)
      .messages[0]?.parts[1];
    expect(ask).toMatchObject({ kind: 'text' });
    const text = ask?.kind === 'text' ? ask.text : '';
    expect(text).toContain('- bat a12');
    expect(text).toContain('- lcd ip 11');
    expect(text).not.toContain('- lcd a55');
    expect(text).toContain('did not add up');
  });
});
