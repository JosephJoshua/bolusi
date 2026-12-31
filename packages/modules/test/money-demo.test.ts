// The made-up store Latihan and the previews start from.
import { expect, test } from 'vitest';

import { drawerState } from '../src/money/drawer-shift.js';
import { demoMoneyLedger } from '../src/money/demo.js';

test('its cash is still to count today, at any hour', async () => {
  for (let hour = 0; hour < 24; hour += 1) {
    const now = new Date(2026, 11, 22, hour, 30, 0, 1).getTime();
    const demo = demoMoneyLedger(
      {
        now,
        accounts: [],
        actor: () => 'u-siti',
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
    const [drawer] = (await demo.query('cashDrawer', {})).rows as Parameters<
      typeof drawerState
    >[0][];
    // Times are whole milliseconds, as a device records them: queries refuse anything else.
    expect(JSON.stringify(demo.documentMoney('t-demo-a'))).toContain('"paid":350000');
    expect(JSON.stringify(demo.documentMoney('t-demo-a'))).not.toMatch(/\d\.\d/);
    expect(drawer!.counts.length).toBeGreaterThan(0);
    expect(drawerState(drawer!, now).kind, `at ${String(hour)}.30`).toBe('unopened');
  }
});
