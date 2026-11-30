// The demo's Gaji is seeded with last month's payouts; on any day of the month nobody is paid yet.
import { describe, expect, test } from 'vitest';

import { PAY_PERMISSION } from '../src/pay/constants.js';
import { demoPayRuntime } from '../src/pay/demo.js';
import type { PayPeople } from '../src/pay/index.js';

function board(now: number): Promise<PayPeople> {
  const pay = demoPayRuntime({
    now,
    actor: () => ({ userId: 'u-andi', permissions: Object.values(PAY_PERMISSION) }),
    staff: [
      { userId: 'u-siti', name: 'Siti Rahayu' },
      { userId: 'u-budi', name: 'Budi Santoso' },
    ],
    owners: ['u-andi'],
    subscribe: () => () => undefined,
    notify: () => undefined,
  });
  return pay
    .query('payPeople', { userIds: ['u-siti', 'u-budi'], at: now })
    .then((page) => (page.rows as PayPeople[])[0]!);
}

describe('demo pay', () => {
  test.each([
    ['the first', new Date(2026, 10, 1, 9)],
    ['the 29th', new Date(2026, 10, 29, 9)],
    ['the last', new Date(2026, 10, 30, 23)],
    ['a 31st', new Date(2026, 11, 31, 9)],
  ])('on %s day of a month, last month is paid and this month is not', async (_, day) => {
    const people = await board(day.getTime());
    for (const person of people.people) {
      expect(person.paidThisMonth).toBe(false);
      expect(person.paid).toBeNull();
    }
  });
});
