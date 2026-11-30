// The count-sheet reply's shape is enforced, and a row number read twice is marked.
import { describe, expect, test } from 'vitest';

import { checkCountSheet, parseCountSheet } from './count-sheet.js';

const line = (row: number, count: number | null, damaged: number | null = null) => ({
  row,
  name: `Part ${row}`,
  count,
  damaged,
  sure: true,
  top: 100 + row * 10,
});

describe('a count-sheet reply', () => {
  test('that is not JSON or not the shape is refused with the reason, for the model to retry', () => {
    expect(() => parseCountSheet('not json')).toThrow('not JSON');
    // A row number is the printed "No.": never 0, never a fraction.
    expect(() => parseCountSheet(JSON.stringify({ reference: null, lines: [line(0, 2)] }))).toThrow(
      'lines.0.row',
    );
    expect(() =>
      parseCountSheet(JSON.stringify({ reference: null, lines: [{ ...line(1, 2), count: 1.5 }] })),
    ).toThrow('lines.0.count');
  });

  test('a row number read twice is marked, the rest kept as read', () => {
    const reading = parseCountSheet(
      JSON.stringify({
        reference: 'OP-W4M-0003',
        lines: [line(1, 4), line(2, 0, 1), line(2, 3), line(5, null, 2)],
      }),
    );
    expect(checkCountSheet(reading)).toEqual({ reading, repeatedRows: [2] });
  });
});
