import { describe, expect, it } from 'vitest';

import {
  areaPath,
  axisLabelIndices,
  axisLabels,
  axisLabelWidth,
  columnPath,
  columnWidth,
  nearestIndex,
  niceTicks,
  keepApart,
  linePath,
  tipLeft,
  yOf,
} from '../src/chart.js';

describe('niceTicks', () => {
  it('steps in round amounts from zero up to at least the largest value', () => {
    expect(niceTicks(1_870_000)).toEqual([0, 500_000, 1_000_000, 1_500_000, 2_000_000]);
    expect(niceTicks(9)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(niceTicks(12)).toEqual([0, 5, 10, 15]);
  });

  it('keeps a count on whole steps', () => {
    expect(niceTicks(9, 4, true)).toEqual([0, 5, 10]);
    expect(niceTicks(3, 4, true)).toEqual([0, 1, 2, 3]);
  });

  it('goes on below zero in the same steps', () => {
    expect(niceTicks(16_000_000, 4, false, -2_940_000)).toEqual([
      -5_000_000, 0, 5_000_000, 10_000_000, 15_000_000, 20_000_000,
    ]);
    expect(niceTicks(0, 4, false, -8)).toEqual([-8, -6, -4, -2, 0]);
  });

  it('draws an empty chart on a scale of one rather than dividing by zero', () => {
    expect(niceTicks(0)).toEqual([0, 1]);
  });
});

describe('nearestIndex', () => {
  it('picks the column whose band the finger is in', () => {
    expect(nearestIndex(5, 7, 70, 'columns')).toBe(0);
    expect(nearestIndex(69, 7, 70, 'columns')).toBe(6);
    expect(nearestIndex(35, 7, 70, 'columns')).toBe(3);
  });

  it('picks the nearest line point and stays inside the chart past its edges', () => {
    expect(nearestIndex(-20, 31, 300, 'area')).toBe(0);
    expect(nearestIndex(146, 31, 300, 'area')).toBe(15);
    expect(nearestIndex(999, 31, 300, 'area')).toBe(30);
    expect(nearestIndex(10, 0, 300, 'area')).toBe(-1);
  });
});

describe('linePath', () => {
  it('joins the days with straight lines and closes the area down to the baseline', () => {
    expect(
      linePath([
        [0, 10],
        [50, 5],
      ]),
    ).toBe('M0 10L50 5');
    expect(
      areaPath(
        [
          [0, 10],
          [50, 5],
        ],
        80,
      ),
    ).toBe('M0 10L50 5L50 80L0 80Z');
  });
});

describe('columns', () => {
  it('caps a column at 24 wide with air either side, and rounds only its top', () => {
    expect(columnWidth(3, 300)).toBe(24);
    expect(columnWidth(31, 300)).toBeLessThan(300 / 31);
    expect(columnPath(0, 10, 50, 100)).toMatch(/^M0 100V54Q0 50 4 50/);
    expect(columnPath(0, 10, 100, 100)).toBe('');
  });

  it('maps a value to its height against the top tick', () => {
    const box = { width: 100, height: 100, top: 20 };
    expect(yOf(0, 10, box)).toBe(120);
    expect(yOf(10, 10, box)).toBe(20);
    expect(yOf(-5, 10, box)).toBe(120);
    expect(yOf(-10, 10, box, -10)).toBe(120);
    expect(yOf(0, 10, box, -10)).toBe(70);
  });
});

describe('axisLabelIndices', () => {
  it('labels every point when they all fit', () => {
    expect(axisLabelIndices(7, 8)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('labels a month on an even rhythm ending on its last day, never more than fit', () => {
    expect(axisLabelIndices(30, 5)).toEqual([5, 11, 17, 23, 29]);
    expect(axisLabelIndices(31, 4)).toEqual([6, 14, 22, 30]);
  });
});

describe('axisLabelWidth', () => {
  it('gives a date with its year the room it takes, and a short one the least', () => {
    const at = (axisLabel: string) => ({
      key: axisLabel,
      value: 0,
      compare: null,
      axisLabel,
      tip: { title: '', value: '', compare: null, change: null },
    });
    expect(axisLabelWidth([at('1 Des'), at('9 Des')], 14, 64)).toBe(64);
    // "25 Jan 2027" at 14px takes about 80 px in the app's fonts.
    expect(axisLabelWidth([at('31 Des'), at('25 Jan 2027')], 14, 64)).toBeGreaterThanOrEqual(82);
  });
});

describe('keepApart', () => {
  it('drops a label the pulled-in last label would touch', () => {
    // The last label sits at 70, pulled in from 90; the one at 60 would overlap it.
    const left = (i: number) => [0, 30, 60, 70][i] ?? 0;
    expect(keepApart([0, 1, 2, 3], left, 20)).toEqual([0, 1, 3]);
  });
});

describe('axisLabels', () => {
  it('keeps an even rhythm to a last label pulled inside, with fewer labels where it is tight', () => {
    // 30 days over 435px, labels of 90px: 17 Jan would touch 25 Jan, so all of them step wider.
    const left = (i: number) => Math.min(435 - 90, (i * 435) / 29 - 45);
    expect(axisLabels(30, 435, left, 90)).toEqual([9, 19, 29]);
    expect(axisLabels(7, 900, (i) => i * 128, 90)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});

describe('tipLeft', () => {
  it('keeps the readout inside the drawing at both edges', () => {
    expect(tipLeft(5, 100, 300)).toBe(0);
    expect(tipLeft(295, 100, 300)).toBe(200);
    expect(tipLeft(150, 100, 300)).toBe(100);
  });
});
