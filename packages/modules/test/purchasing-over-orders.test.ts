/**
 * Perlu dicek's "Belanja datang lebih" read asks the platform for its flags within the page the
 * real query allows: an owner's Perlu dicek failed whole when it asked for more.
 */
import { expect, test } from 'vitest';

import { PLATFORM_PERMISSION } from '@bolusi/core';

import { demoCountConflicts } from '../src/money/demo.js';
import { PURCHASING_PERMISSION } from '../src/purchasing/constants.js';
import { readOverDeliveries } from '../src/purchasing/over-orders.js';

test('reads the over-delivery flags within the real query limit', async () => {
  const conflicts = demoCountConflicts({
    flagged: [],
    practised: [],
    now: () => 0,
    actor: () => 'u-owner',
    hasPermission: (id) => id === PLATFORM_PERMISSION.conflictAcknowledge,
    notify: () => undefined,
  });
  const purchasing = {
    hasPermission: (id: string) => id === PURCHASING_PERMISSION.buy,
    query: async () => ({ rows: [] }),
  } as unknown as Parameters<typeof readOverDeliveries>[0];
  await expect(readOverDeliveries(purchasing, conflicts)).resolves.toEqual([]);
});
