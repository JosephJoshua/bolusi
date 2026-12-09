// "Pesan dari Hampir habis" through the real runtime: for each part, the supplier it was last ordered
// from (a placed order, a supplier still on the list) and how many suppliers are still sending, drafts
// included, so the drafts made from the low list never ask twice for the same need.
import { afterEach, describe, expect, test } from 'vitest';

import type { RestockPartRow } from '../src/purchasing/restock.js';
import { mergeLines } from '../src/purchasing/restock-form.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function addItem(h: RepairHarness, name: string): Promise<string> {
  return (
    (await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId)) as {
      itemId: string;
    }
  ).itemId;
}

async function addSupplier(h: RepairHarness, name: string): Promise<string> {
  return (
    (await h.purchasing('addSupplier', { name, phone: null, note: null }, h.storeOwnerId)) as {
      supplierId: string;
    }
  ).supplierId;
}

async function orderFrom(
  h: RepairHarness,
  supplierId: string,
  lines: readonly { itemId: string; qty: number }[],
  place: boolean,
): Promise<string> {
  h.advance(60_000);
  return (
    (await h.purchasing(
      'draftOrder',
      { supplierId, note: null, lines, place },
      h.storeOwnerId,
    )) as { orderId: string }
  ).orderId;
}

async function restock(h: RepairHarness, itemIds: string[]): Promise<RestockPartRow[]> {
  return (await h.purchasingQuery('restockParts', { itemIds }, h.storeOwnerId))
    .rows as RestockPartRow[];
}

describe('restockParts', () => {
  test('names the supplier last ordered from and counts what is still coming', async () => {
    const h = await openRepairHarness(7801);
    open.push(h);
    const lcd = await addItem(h, 'LCD Redmi Note 10');
    const battery = await addItem(h, 'Baterai Redmi Note 10');
    const glass = await addItem(h, 'Tempered glass Redmi Note 10');
    const first = await addSupplier(h, 'Sumber Jaya');
    const second = await addSupplier(h, 'Mega Part');
    const gone = await addSupplier(h, 'Toko Lama');

    // From the first, all of it came; from the second, later, nothing yet; a draft waits as well.
    const done = await orderFrom(h, first, [{ itemId: lcd, qty: 3 }], true);
    await h.purchasing(
      'receiveOrder',
      { orderId: done, lines: [{ itemId: lcd, qty: 3 }] },
      h.storeOwnerId,
    );
    await orderFrom(h, second, [{ itemId: lcd, qty: 2 }], true);
    await orderFrom(h, first, [{ itemId: lcd, qty: 1 }], false);
    // A cancelled order neither counts as coming nor names its supplier.
    const cancelled = await orderFrom(h, first, [{ itemId: glass, qty: 5 }], true);
    await h.purchasing('cancelOrder', { orderId: cancelled, reason: null }, h.storeOwnerId);
    // A supplier taken off the list is not offered again.
    await orderFrom(h, gone, [{ itemId: battery, qty: 4 }], true);
    await h.purchasing(
      'editSupplier',
      { supplierId: gone, name: 'Toko Lama', phone: null, note: null, archived: true },
      h.storeOwnerId,
    );

    const rows = await restock(h, [lcd, battery, glass]);
    expect(rows).toEqual([
      { itemId: lcd, supplierId: second, supplierName: 'Mega Part', coming: 3 },
      { itemId: battery, supplierId: null, supplierName: null, coming: 4 },
      { itemId: glass, supplierId: null, supplierName: null, coming: 0 },
    ]);
  });

  test('needs Belanja sparepart', async () => {
    const h = await openRepairHarness(7802);
    open.push(h);
    await expect(h.purchasingQuery('restockParts', { itemIds: [] }, h.cashierId)).rejects.toThrow();
  });
});

describe('adding to a draft already started', () => {
  test('a part it has gets more; the others go after it', () => {
    expect(
      mergeLines(
        [
          { itemId: 'a', qty: 2 },
          { itemId: 'b', qty: 1 },
        ],
        [
          { itemId: 'b', qty: 3 },
          { itemId: 'c', qty: 5 },
        ],
      ),
    ).toEqual([
      { itemId: 'a', qty: 2 },
      { itemId: 'b', qty: 4 },
      { itemId: 'c', qty: 5 },
    ]);
  });
});
