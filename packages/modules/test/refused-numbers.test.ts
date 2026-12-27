// A number on paper is never given to a second record: the order, bill, return, Kiriman or opname
// the server refused leaves the lists, but what was printed or sent with its number may still be about.
import { afterEach, beforeEach, expect, test } from 'vitest';

import { openRepairHarness, refuseOwnOp, type RepairHarness } from './support/repair-harness.js';

const OTHER_STORE = '01920000-0000-7000-8000-00000000b0b0';

let h: RepairHarness;
let itemId: string;
let supplierId: string;
beforeEach(async () => {
  h = await openRepairHarness(9410);
  const item = { name: 'LCD', code: null, fits: [] };
  ({ itemId } = (await h.runInventory('addItem', item, h.ownerId)) as { itemId: string });
  await h.runInventory('countStock', { counts: [{ itemId, counted: 9 }] }, h.ownerId);
  const supplier = { name: 'Toko LCD', phone: null, note: null };
  ({ supplierId } = (await h.purchasing('addSupplier', supplier, h.ownerId)) as {
    supplierId: string;
  });
});
afterEach(() => h.close());

const line = () => ({ itemId, qty: 1 });
const RECORDS: Readonly<Record<string, () => Promise<unknown>>> = {
  orderNumber: () =>
    h.purchasing('draftOrder', { supplierId, note: null, lines: [line()] }, h.ownerId),
  billNumber: () =>
    h.purchasing(
      'recordBill',
      {
        supplierId,
        orderId: null,
        supplierRef: null,
        billedOn: Date.UTC(2026, 6, 1),
        dueOn: null,
        charges: 0,
        note: null,
        lines: [{ ...line(), unitPrice: 100_000 }],
      },
      h.ownerId,
    ),
  returnNumber: () =>
    h.purchasing(
      'sendReturn',
      { supplierId, reason: 'Rusak', lines: [{ ...line(), place: 'stock' }] },
      h.ownerId,
    ),
  transferNumber: () =>
    h.runInventory(
      'sendTransfer',
      { toStoreId: OTHER_STORE, note: null, lines: [line()] },
      h.ownerId,
    ),
  opnameNumber: () => h.runInventory('startOpname', { categoryIds: null, note: null }, h.ownerId),
};

test.each(Object.keys(RECORDS))('a refused %s is not given to the next one', async (field) => {
  const numbered = async () => {
    await RECORDS[field]!();
    const op = (await h.ownOps()).filter((one) => field in (one.payload as object)).at(-1)!;
    return { op, number: (op.payload as Record<string, unknown>)[field] };
  };
  const refused = await numbered();
  await refuseOwnOp(h, refused.op);
  const next = await numbered();
  expect(next.op.id).not.toBe(refused.op.id);
  expect(next.number).not.toBe(refused.number);
});
