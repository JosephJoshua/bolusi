// The Gaji demo seeds last month's payouts; on the 29th to 31st four weeks back is still this month.
import { describe, expect, test } from 'vitest';

import { PAY_PERMISSION } from '../src/pay/constants.js';
import { demoPayRuntime } from '../src/pay/demo.js';

describe('Gaji demo', () => {
  test.each(['2026-11-30T10:00:00', '2026-03-31T10:00:00', '2026-03-01T10:00:00'])(
    'on %s nobody is paid this month yet',
    async (day) => {
      const now = new Date(day).getTime();
      const port = demoPayRuntime({
        now,
        actor: () => ({ userId: 'u-andi', permissions: Object.values(PAY_PERMISSION) }),
        staff: [
          { id: 'u-siti', name: 'Siti Rahayu' },
          { id: 'u-budi', name: 'Budi Santoso' },
        ],
        owners: ['u-andi'],
        subscribe: () => () => undefined,
        notify: () => undefined,
      });
      const page = await port.query('payPeople', { userIds: ['u-siti', 'u-budi'], at: now });
      const board = page.rows[0];
      expect(board?.people.map((person) => person.paidThisMonth)).toEqual([false, false]);
    },
  );
});
