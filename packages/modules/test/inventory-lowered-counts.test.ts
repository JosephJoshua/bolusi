// Perlu dicek reads the counts the server flagged as lowering stock by their movement ids: each with
// its part's name, what was counted against what was recorded, who counted and why.
import { afterEach, expect, test } from 'vitest';

import type { NamedMovementRow } from '../src/inventory/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

test('a flagged count reads back with its part, the numbers, who counted and why', async () => {
  const h = await openRepairHarness(7451);
  open.push(h);
  const { itemId } = (await h.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10', code: null, fits: [] },
    h.storeOwnerId,
  )) as { itemId: string };
  await h.runInventory('countStock', { counts: [{ itemId, counted: 5 }] }, h.storeOwnerId);
  await h.runInventory(
    'countStock',
    { counts: [{ itemId, counted: 3 }], note: 'Pecah 2' },
    h.storeOwnerId,
  );
  const detail = (await h.queryInventory('getItem', { itemId }, h.storeOwnerId)).rows[0] as {
    movements: readonly { id: string }[];
  };
  const lowered = detail.movements[0]!.id;

  const rows = (
    await h.queryInventory(
      'movementsById',
      { ids: [lowered, '01920000-0000-7000-8000-00000000ffff'] },
      h.storeOwnerId,
    )
  ).rows as NamedMovementRow[];
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    id: lowered,
    itemName: 'LCD Redmi Note 10',
    kind: 'counted',
    counted: 3,
    qty: -2,
    note: 'Pecah 2',
    userId: h.storeOwnerId,
  });
});
