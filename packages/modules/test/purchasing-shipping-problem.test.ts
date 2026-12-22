// What the shipping form says still stops it, before the rules are asked.
import { expect, test } from 'vitest';

import { shippingProblem } from '../src/purchasing/claims/shipping-problem.js';

const NOTHING = { courier: null, resi: null, photo: null, amount: 0, drawer: null };
const photo = { mediaId: 'm' } as never;
/** Rp 70.000 of a day's Rp 100.000 already taken out. */
const drawer = { limit: 100_000, takenToday: 70_000 };

test('something is noted, and a cost carries the photo of its resi', () => {
  expect(shippingProblem(NOTHING)).toBe('purchasing.shipping.needSomething');
  expect(shippingProblem({ ...NOTHING, courier: 'JNE' })).toBeNull();
  expect(shippingProblem({ ...NOTHING, amount: 30_000, drawer })).toBe(
    'purchasing.shipping.needPhoto',
  );
});

test("a cost stays within what is left of the drawer's day, which a store owner has no limit on", () => {
  const cost = (amount: number) => ({ ...NOTHING, photo, amount, drawer });
  expect(shippingProblem(cost(30_000))).toBeNull();
  expect(shippingProblem(cost(30_001))).toBe('purchasing.shipping.aboveLimit');
  expect(
    shippingProblem({ ...cost(9_000_000), drawer: { limit: null, takenToday: 70_000 } }),
  ).toBeNull();
});
