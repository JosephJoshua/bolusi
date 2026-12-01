import { describe, expect, it } from 'vitest';

import {
  areaPath,
  axisLabelIndices,
  columnPath,
  columnWidth,
  nearestIndex,
  niceTicks,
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
  });
});

describe('axisLabelIndices', () => {
  it('labels every point when they all fit', () => {
    expect(axisLabelIndices(7, 8)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('labels a month on an even rhythm from the first day, never more than fit', () => {
    expect(axisLabelIndices(30, 5)).toEqual([0, 6, 12, 18, 24]);
    expect(axisLabelIndices(31, 4)).toEqual([0, 8, 16, 24]);
  });
});

describe('tipLeft', () => {
  it('keeps the readout inside the drawing at both edges', () => {
    expect(tipLeft(5, 100, 300)).toBe(0);
    expect(tipLeft(295, 100, 300)).toBe(200);
    expect(tipLeft(150, 100, 300)).toBe(100);
  });
});
