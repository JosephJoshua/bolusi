import { expect, test } from 'vitest';

import { workOut } from './sum.js';

test('sums are worked out in the usual order', () => {
  expect(workOut('2 + 3 * 4')).toBe(14);
  expect(workOut('-(2 + 3) * 4 / 2')).toBe(-10);
  expect(workOut('10 - 4 - 3')).toBe(3);
  expect(workOut('round((2790000 - 6190000) / 6190000 * 100, 1)')).toBe(-54.9);
  expect(workOut('0.1 + 0.2')).toBe(0.3);
});

test('what is not a sum is refused, saying why', () => {
  for (const [sum, why] of [
    ['1 / 0', 'divided by zero'],
    ['process.exit()', 'cannot read'],
    ['(1 + 2', '")" is missing'],
    ['1 2', 'does not belong'],
    ['', 'a number is missing'],
  ] as const) {
    expect(() => workOut(sum)).toThrow(why);
  }
});
