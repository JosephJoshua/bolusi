// The demo's Gaji is seeded with last month's payouts; on any day of the month nobody is paid yet.
import { describe, expect, test } from 'vitest';

import { demoMoneyLedger } from '../src/money/demo.js';
import { PAY_PERMISSION } from '../src/pay/constants.js';
import { demoPayRuntime } from '../src/pay/demo.js';
import type { PayPeople } from '../src/pay/index.js';
import { readPayBoard } from '../src/pay/forms.js';
import { formerStillListed, LEFT_RECENTLY_MS } from '../src/pay/leavers.js';

const kas = (now: number) =>
  demoMoneyLedger(
    {
      now,
      accounts: [],
      actor: () => 'u-andi',
      holds: () => true,
      limitOf: () => null,
      roomOf: () => null,
      rolesHeld: () => [],
      priceOf: () => null,
      depositorsWith: (customerId) => [customerId],
      storeId: 'store-sorong',
      isOwner: () => true,
      approvedCashOut: () => 0,
    },
    () => undefined,
  );

function board(now: number): Promise<PayPeople> {
  const pay = demoPayRuntime({
    now,
    money: kas(now),
    actor: () => ({ userId: 'u-andi', permissions: Object.values(PAY_PERMISSION) }),
    staff: [
      { id: 'u-siti', name: 'Siti Rahayu' },
      { id: 'u-budi', name: 'Budi Santoso' },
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

describe('who left stays in Gaji while their pay is settled', () => {
  test('listed while kasbon or commission is owed, or for a while after their last pay', () => {
    const at = 1_000 * LEFT_RECENTLY_MS;
    const none = { kasbon: 0, commission: 0, salary: false };
    expect(formerStillListed(null, { kasbon: 500_000, commission: 0, salary: false }, at)).toBe(
      false,
    );
    expect(formerStillListed(at - LEFT_RECENTLY_MS, none, at)).toBe(true);
    expect(formerStillListed(at - LEFT_RECENTLY_MS - 1, none, at)).toBe(false);
    const longAgo = at - 10 * LEFT_RECENTLY_MS;
    expect(formerStillListed(longAgo, { ...none, salary: true }, at)).toBe(true);
    expect(formerStillListed(longAgo, { kasbon: 1, commission: 0, salary: false }, at)).toBe(true);
    expect(formerStillListed(longAgo, { kasbon: 0, commission: -5_000, salary: false }, at)).toBe(
      true,
    );
  });

  test('the board lists them after the active staff, marked', async () => {
    const now = new Date(2026, 10, 20, 9).getTime();
    const pay = demoPayRuntime({
      now,
      money: kas(now),
      actor: () => ({ userId: 'u-andi', permissions: Object.values(PAY_PERMISSION) }),
      staff: [{ id: 'u-siti', name: 'Siti Rahayu' }],
      former: [
        { id: 'u-yohan', name: 'Yohan Tabuni' },
        // Left, but never worked here: nothing to settle.
        { id: 'u-lain', name: 'Orang Lain' },
      ],
      owners: ['u-andi'],
      subscribe: () => () => undefined,
      notify: () => undefined,
    });
    const board = await readPayBoard(pay as never, now);
    expect(board.rows.map((row) => [row.person.id, row.former])).toEqual([
      ['u-siti', false],
      ['u-yohan', true],
    ]);
    expect(board.rows[1]!.kasbon?.balance).toBe(600_000);
  });
});
