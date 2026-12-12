// Bayar ke Gudang (owner decision 2026-12-09): a store owes its Gudang what came in from it at harga
// kirim, less what it paid. Nothing is stored: the figure is read from the arrivals' costs (priced by
// the server) and the payments, so a voided arrival or payment changes it on the next read.
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { initI18n } from '@bolusi/i18n';
import type { SignedOperation } from '@bolusi/schemas';

import { inventoryModule } from '../src/index.js';
import type { GudangAccountDetailRow } from '../src/purchasing/gudang/queries.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

beforeAll(() => {
  initI18n({ locale: 'id' });
});

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** A Gudang (a) sends 4 LCDs to a store (b), which counts them in. */
async function arrived(seed: number) {
  const a = await openRepairHarness(seed);
  open.push(a);
  const b = await openRepairHarness(seed + 1, {
    tenantId: a.tenantId,
    storeId: '01920000-0000-7000-8000-00000000b0b0',
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  });
  open.push(b);
  const { itemId: lcd } = (await a.runInventory(
    'addItem',
    { name: 'LCD Redmi Note 10 + frame', code: null, fits: [] },
    a.storeOwnerId,
  )) as { itemId: string };
  await a.runInventory('countStock', { counts: [{ itemId: lcd, counted: 10 }] }, a.storeOwnerId);
  const { transferId } = (await a.runInventory(
    'sendTransfer',
    { toStoreId: b.storeId, note: null, lines: [{ itemId: lcd, qty: 4 }] },
    a.storeOwnerId,
  )) as { transferId: string };
  let seq = 1;
  let gudangSeq = 1;
  const seen = new Set<string>();
  /** Brings `from`'s ops that reach `to` down to it, each once. */
  const sync = async (from: RepairHarness, to: RepairHarness) => {
    for (const op of await from.ownOps()) {
      const declared = inventoryModule.operations[op.type];
      const reaches = op.storeId === null || declared?.otherStore?.(op.payload) === to.storeId;
      if (!reaches || seen.has(`${to.storeId}:${op.id}`)) continue;
      seen.add(`${to.storeId}:${op.id}`);
      await to.deliverPulled(op, to === b ? seq++ : gudangSeq++);
    }
  };
  await sync(a, b);
  await b.runInventory(
    'receiveTransfer',
    { transferId, lines: [{ itemId: lcd, qty: 4 }], note: null },
    b.storeOwnerId,
  );
  const received = (await b.ownOps()).filter((op) => op.type === 'inventory.stock_received')[0]!;
  /** The server's price for the arrival, at harga kirim, as it comes down to the store. */
  const priced = (unitCost: number) =>
    b.deliverPulled(
      {
        ...received,
        id: '01920000-0000-7000-8000-0000000c0571',
        deviceId: '01920000-0000-7000-8000-00000000d5e5',
        seq: 1,
        type: 'inventory.stock_costed',
        entityType: 'inventory_cost',
        userId: '01920000-0000-7000-8000-00000000c0de',
        payload: { itemId: lcd, unitCost },
      } as SignedOperation,
      seq++,
    );
  const account = async () =>
    (await b.purchasingQuery('gudangAccount', { gudangId: a.storeId }, b.ownerId))
      .rows[0] as GudangAccountDetailRow;
  return { a, b, lcd, transferId, priced, account, sync };
}

describe('what a store owes its Gudang', () => {
  test('what came in at harga kirim, less what was paid; a cancelled payment counts again', async () => {
    const { a, b, priced, account } = await arrived(7601);
    // Until the server prices the arrival, its parts are said to wait for a price.
    expect(await account()).toMatchObject({ received: 0, paid: 0, owed: 0, unpriced: 4 });
    await priced(138_000);
    expect(await account()).toMatchObject({
      received: 552_000,
      paid: 0,
      owed: 552_000,
      unpriced: 0,
      arrivals: [expect.objectContaining({ amount: 552_000, unpriced: 0 })],
    });

    const { paymentId } = (await b.purchasing(
      'payGudang',
      { gudangId: a.storeId, amount: 300_000, source: 'owner', reference: null, note: null },
      b.ownerId,
    )) as { paymentId: string };
    expect(await account()).toMatchObject({ paid: 300_000, owed: 252_000 });
    const listed = await b.purchasingQuery('gudangAccounts', { gudangIds: [a.storeId] }, b.ownerId);
    expect(listed.rows).toEqual([
      {
        gudangId: a.storeId,
        received: 552_000,
        returned: 0,
        paid: 300_000,
        owed: 252_000,
        unpriced: 0,
      },
    ]);
    // The owners' book reads it as money out to the Gudang, from the owner's own money; Kas on the
    // store's devices never holds it.
    expect(
      await b.db.selectFrom('moneyEntries').select('id').where('id', '=', paymentId).execute(),
    ).toEqual([]);
    const entry = await b.db
      .selectFrom('moneyOwnerEntries')
      .select(['kind', 'amount', 'account'])
      .where('id', '=', paymentId)
      .executeTakeFirst();
    expect(entry).toEqual({ kind: 'gudang_paid', amount: 300_000, account: 'owner_capital' });

    await b.purchasing('voidGudangPayment', { paymentId, reason: 'Salah ketik' }, b.ownerId);
    const after = await account();
    expect(after).toMatchObject({ paid: 0, owed: 552_000 });
    expect(after.payments[0]).toMatchObject({ voidReason: 'Salah ketik' });
  });

  test('parts sent back to the Gudang lower what is owed as the Gudang takes them in, at the cost frozen as they left', async () => {
    const { a, b, lcd, priced, account, sync } = await arrived(7604);
    await priced(138_000);
    const { transferId: back } = (await b.runInventory(
      'sendTransfer',
      { toStoreId: a.storeId, note: 'Salah tipe', lines: [{ itemId: lcd, qty: 2 }] },
      b.storeOwnerId,
    )) as { transferId: string };
    const sent = (await b.ownOps()).find((op) => op.type === 'inventory.stock_sent')!;
    await b.deliverPulled(
      {
        ...sent,
        id: '01920000-0000-7000-8000-0000000c0572',
        deviceId: '01920000-0000-7000-8000-00000000d5e5',
        seq: 2,
        type: 'inventory.stock_costed',
        entityType: 'inventory_cost',
        userId: '01920000-0000-7000-8000-00000000c0de',
        payload: { itemId: lcd, unitCost: 138_000 },
      } as SignedOperation,
      100,
    );
    // Parts on their way lower nothing: they may yet come back, or be lost.
    expect(await account()).toMatchObject({ received: 552_000, returned: 0, owed: 552_000 });

    // The Gudang counts one in: only that one is credited.
    await sync(b, a);
    await a.runInventory(
      'receiveTransfer',
      { transferId: back, lines: [{ itemId: lcd, qty: 1 }], note: null },
      a.storeOwnerId,
    );
    await sync(a, b);
    const now = await account();
    expect(now).toMatchObject({ received: 552_000, returned: 138_000, owed: 414_000 });
    expect(now.arrivals).toContainEqual(
      expect.objectContaining({ transferId: back, amount: -138_000, sentBack: true }),
    );

    // The other one settled back onto the store's shelf lowers nothing.
    await b.runInventory(
      'settleTransfer',
      { transferId: back, reason: null, lines: [{ itemId: lcd, outcome: 'back', qty: 1 }] },
      b.storeOwnerId,
    );
    expect(await account()).toMatchObject({ returned: 138_000, owed: 414_000 });

    // A voided arrival at the Gudang takes its credit away again.
    const arrivalId = (
      await b.db
        .selectFrom('inventoryTransferArrivals')
        .select('id')
        .where('transferId', '=', back)
        .executeTakeFirstOrThrow()
    ).id;
    await a.runInventory(
      'voidTransferArrival',
      { transferId: back, arrivalId, reason: 'Salah hitung' },
      a.storeOwnerId,
    );
    await sync(a, b);
    expect(await account()).toMatchObject({ returned: 0, owed: 552_000 });
  });

  test('parts lost on the way back to the Gudang lower nothing', async () => {
    const { a, b, lcd, priced, account } = await arrived(7606);
    await priced(138_000);
    const { transferId: back } = (await b.runInventory(
      'sendTransfer',
      { toStoreId: a.storeId, note: null, lines: [{ itemId: lcd, qty: 1 }] },
      b.storeOwnerId,
    )) as { transferId: string };
    await b.runInventory(
      'settleTransfer',
      {
        transferId: back,
        reason: 'Hilang di kapal',
        lines: [{ itemId: lcd, outcome: 'lost', qty: 1 }],
      },
      b.storeOwnerId,
    );
    expect(await account()).toMatchObject({ returned: 0, owed: 552_000 });
  });

  test('a store the device knows as a shop is no Gudang to pay', async () => {
    const { a, b } = await arrived(7602);
    await b.db
      .insertInto('metaKv')
      .values({
        key: 'auth.stores',
        value: JSON.stringify([{ id: a.storeId, name: 'Toko A', kind: 'store' }]),
      })
      .execute();
    await expect(
      b.purchasing(
        'payGudang',
        { gudangId: a.storeId, amount: 100_000, source: 'owner', reference: null, note: null },
        b.ownerId,
      ),
    ).rejects.toMatchObject({ refusal: 'purchasing.refusal.notAGudang' });
  });

  test('only who pays suppliers pays the Gudang', async () => {
    const { a, b } = await arrived(7603);
    await expect(
      b.purchasing(
        'payGudang',
        { gudangId: a.storeId, amount: 100_000, source: 'cash', reference: null, note: null },
        b.cashierId,
      ),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});
