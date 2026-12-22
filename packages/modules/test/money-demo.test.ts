// The made-up store Latihan and the previews start from.
import { storeDayBounds } from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { countToday } from '../src/money/kas.js';
import { demoMoneyLedger } from '../src/money/demo.js';

const ledgerAt = (now: number) =>
  demoMoneyLedger(
    {
      now,
      accounts: [],
      actor: () => 'u-siti',
      holds: () => true,
      limitOf: () => null,
      rolesHeld: () => [],
      priceOf: () => null,
      approvedCashOut: () => 0,
    },
    () => undefined,
  );

test('its cash is still to count today, at any hour', async () => {
  for (let hour = 0; hour < 24; hour += 1) {
    const now = new Date(2026, 11, 22, hour, 30).getTime();
    const demo = ledgerAt(now);
    const [drawer] = (await demo.query('cashDrawer', {})).rows as {
      counts: Parameters<typeof countToday>[0];
    }[];
    expect(drawer!.counts.length).toBeGreaterThan(0);
    expect(countToday(drawer!.counts, now), `at ${String(hour)}.30`).toBeNull();
  }
});

test('its records are at whole milliseconds just after midnight, as every query asks', () => {
  const now = storeDayBounds(Date.UTC(2026, 11, 22)).start + 20 * 60_000 + 1;
  const demo = ledgerAt(now);
  const made = Array.from({ length: 40 }, (_, n) => demo.entry(`m-${String(n)}`)).flatMap(
    (entry) => (entry === null ? [] : [entry.createdAt]),
  );
  expect(made.length).toBeGreaterThan(5);
  expect(made.filter((at) => !Number.isInteger(at))).toEqual([]);
});
