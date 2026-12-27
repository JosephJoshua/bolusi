// "Barang masuk belum lengkap" (src/purchasing/incomplete.ts): goods in the store without a buy
// price or a bill stay on the owner's Perlu dicek until both are in, or the goods went back.
import { afterEach, describe, expect, test } from 'vitest';

import { missingOn, type IncompleteDeliveryRow } from '../src/purchasing/incomplete.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** An order for 3 LCDs and 2 batteries, placed and nothing here yet. */
async function shop(seed: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  const run = <T>(name: string, input: Record<string, unknown>) =>
    h.purchasing(name as never, input as never, h.storeOwnerId) as Promise<T>;
  const item = async (name: string) =>
    (
      (await h.runInventory('addItem', { name, code: null, fits: [] }, h.storeOwnerId)) as {
        itemId: string;
      }
    ).itemId;
  const { supplierId } = await run<{ supplierId: string }>('addSupplier', {
    name: 'Sumber Jaya',
    phone: null,
    note: null,
  });
  const lcd = await item('LCD Redmi Note 10');
  const battery = await item('Baterai Redmi Note 10');
  const { orderId } = await run<{ orderId: string }>('draftOrder', {
    supplierId,
    note: null,
    lines: [
      { itemId: lcd, qty: 3 },
      { itemId: battery, qty: 2 },
    ],
    place: true,
  });
  const receive = async (itemId: string, qty: number, unitCost?: number) =>
    (
      await run<{ receiptId: string }>('receiveOrder', {
        orderId,
        lines: [{ itemId, qty, ...(unitCost !== undefined && { unitCost }) }],
      })
    ).receiptId;
  const bill = (lines: readonly { itemId: string; qty: number; unitPrice: number }[]) =>
    run<{ billId: string }>('recordBill', {
      supplierId,
      orderId,
      supplierRef: null,
      billedOn: Date.UTC(2026, 10, 20),
      dueOn: null,
      charges: 0,
      note: null,
      lines,
    });
  const incomplete = async (who = h.storeOwnerId) =>
    (await h.purchasingQuery('incompleteDeliveries', {}, who)).rows as IncompleteDeliveryRow[];
  return { h, run, lcd, battery, orderId, receive, bill, incomplete };
}

describe('goods that came without a price or a bill', () => {
  test('an order nothing came of yet is not on the list', async () => {
    const { incomplete } = await shop(9101);
    expect(await incomplete()).toEqual([]);
  });

  test('stay on it until the bill gives both', async () => {
    const { h, lcd, battery, orderId, receive, bill, incomplete } = await shop(9102);
    await receive(lcd, 2);
    expect(await incomplete(h.ownerId)).toMatchObject([
      { id: orderId, supplierName: 'Sumber Jaya', unpriced: 1, unbilled: 1 },
    ]);
    await receive(battery, 2);
    expect(await incomplete()).toMatchObject([{ unpriced: 2, unbilled: 2 }]);
    await bill([{ itemId: lcd, qty: 2, unitPrice: 350_000 }]);
    expect(await incomplete()).toMatchObject([{ unpriced: 1, unbilled: 1 }]);
    await bill([{ itemId: battery, qty: 2, unitPrice: 120_000 }]);
    expect(await incomplete()).toEqual([]);
  });

  test('with a price typed at the door only the bill is missing, and a later delivery opens it again', async () => {
    const { lcd, receive, bill, incomplete } = await shop(9103);
    await receive(lcd, 2, 350_000);
    expect(await incomplete()).toMatchObject([{ unpriced: 0, unbilled: 1 }]);
    await bill([{ itemId: lcd, qty: 2, unitPrice: 350_000 }]);
    expect(await incomplete()).toEqual([]);
    await receive(lcd, 1, 350_000);
    expect(await incomplete()).toMatchObject([{ unpriced: 0, unbilled: 1 }]);
  });

  test('a voided bill puts its goods back on it, a voided delivery takes them off', async () => {
    const { run, lcd, orderId, receive, bill, incomplete } = await shop(9104);
    const receiptId = await receive(lcd, 2, 350_000);
    const { billId } = await bill([{ itemId: lcd, qty: 2, unitPrice: 350_000 }]);
    await run('voidBill', { billId, reason: 'Salah nota' });
    expect(await incomplete()).toMatchObject([{ unbilled: 1 }]);
    await run('voidReceipt', { orderId, receiptId, reason: 'Salah catat' });
    expect(await incomplete()).toEqual([]);
  });

  test('is not read by staff without Tagihan supplier', async () => {
    const { h, incomplete } = await shop(9105);
    await expect(incomplete(h.cashierId)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});

describe('what is missing', () => {
  const part = { received: 3, returned: 0, billed: 3, noPrice: false };
  test.each([
    ['nothing', part, [0, 0]],
    ['the price', { ...part, noPrice: true }, [1, 0]],
    ['the bill for what a short one leaves out', { ...part, billed: 2 }, [0, 1]],
    ['nothing once the unbilled piece went back', { ...part, billed: 2, returned: 1 }, [0, 0]],
    [
      'nothing on goods wholly sent back',
      { received: 3, returned: 3, billed: 0, noPrice: true },
      [0, 0],
    ],
  ])('%s', (_, one, [unpriced, unbilled]) => {
    expect(missingOn([one])).toEqual({ unpriced, unbilled });
  });
});
