import { describe, expect, test } from 'vitest';

import { cashRounding, roundingAllowed } from '../src/sales/cash-rounding.js';

describe('cash rounding', () => {
  test('rounds to the nearest step, halves up, never to nothing', () => {
    expect(cashRounding(25_030, 100)).toBe(-30);
    expect(cashRounding(25_050, 100)).toBe(50);
    expect(cashRounding(25_070, 100)).toBe(30);
    expect(cashRounding(25_030, 50)).toBe(20);
    expect(cashRounding(25_020, 50)).toBe(-20);
    expect(cashRounding(25_030, 1000)).toBe(-30);
    expect(cashRounding(25_600, 1000)).toBe(400);
    expect(cashRounding(25_000, 100)).toBe(0);
    expect(cashRounding(25_030, 0)).toBe(0);
    expect(cashRounding(300, 1000)).toBe(0);
  });

  test('allows either nearest step, never further or off the step', () => {
    expect(roundingAllowed(25_030, -30, 100)).toBe(true);
    expect(roundingAllowed(25_050, -50, 100)).toBe(true);
    expect(roundingAllowed(25_050, 50, 100)).toBe(true);
    expect(roundingAllowed(25_030, 70, 100)).toBe(false);
    expect(roundingAllowed(25_030, -20, 100)).toBe(false);
    expect(roundingAllowed(25_030, -30, 0)).toBe(false);
    expect(roundingAllowed(25_030, 0, 0)).toBe(true);
  });
});
