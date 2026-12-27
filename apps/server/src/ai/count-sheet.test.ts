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
  test('that is no reading is refused; an odd row is left out or marked, the rest kept', () => {
    expect(() => parseCountSheet('not json')).toThrow('not JSON');
    const read = (legible: string) =>
      parseCountSheet(
        JSON.stringify({
          legible,
          reference: null,
          // A row number is the printed "No.": never 0, never a fraction.
          lines: [line(0, 2), line(1, 1.5, 1), line(2, -3), line(3, 4)],
        }),
      ).lines.map((one) => [one.row, one.count, one.damaged, one.sure]);
    expect(read('clear')).toEqual([
      [1, null, 1, false],
      [2, null, null, false],
      [3, 4, null, true],
    ]);
    expect(read('poor').map((row) => row[3])).toEqual([false, false, false]);
  });

  test('a row with a number written over is always marked to look at', () => {
    const rows = parseCountSheet(
      JSON.stringify({
        legible: 'clear',
        reference: null,
        lines: [
          { ...line(1, 10), corrected: true },
          { ...line(2, 7), corrected: false },
        ],
      }),
    ).lines;
    expect(rows.map((row) => [row.count, row.sure])).toEqual([
      [10, false],
      [7, true],
    ]);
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
