// The nota reply's shape is enforced, and the server's arithmetic marks what does not add up.
import { describe, expect, test } from 'vitest';

import { checkNota, parseNota } from './nota.js';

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
  test('that is not JSON or not the shape is refused with the reason, for the model to retry', () => {
    expect(() => parseNota('not json')).toThrow('not JSON');
    expect(() => parseNota(JSON.stringify({ ...reading([], null), date: '27/11/2026' }))).toThrow(
      'date',
    );
    // A price with a fraction is a misread thousands separator, never rupiah.
    expect(() => parseNota(JSON.stringify(reading([line(1, 12.5, 12.5)], null)))).toThrow(
      'lines.0.unitRp',
    );
    expect(() => parseNota(JSON.stringify({ ...reading([], null), extra: 1 }))).toThrow();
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
});
