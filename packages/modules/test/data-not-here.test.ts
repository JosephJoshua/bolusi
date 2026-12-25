// Least-privilege sync: a device holds only what its people may read. No query declares what it
// reads: the query runtime checks each table a handler touches (core query/reads-here.ts), so a
// query reading data that is not here says "Perlu internet" instead of answering from the empty
// copy. These are the shop cases that went wrong before: Kas said "Seharusnya di laci Rp 0" on a
// store phone, and a servisan number could repeat one.
import { describe, expect, test } from 'vitest';

import { intake, openRepairHarness } from './support/repair-harness.js';

describe('a query touching data the device does not hold says so', () => {
  test('Kas on a store phone without the money records needs internet, never Rp 0', async () => {
    const h = await openRepairHarness(4501, undefined, {
      readHere: (read) => read !== 'money.read',
    });
    try {
      await expect(h.moneyQuery('cashDrawer', {}, h.cashierId)).rejects.toMatchObject({
        code: 'NOT_ON_DEVICE',
        details: { permission: 'money.read' },
      });
    } finally {
      await h.close();
    }
  });

  test('a new servisan number is not counted from servisan that are not here', async () => {
    const h = await openRepairHarness(4502, undefined, {
      readHere: (read) => read !== 'repair.read',
    });
    try {
      await expect(
        h.query('nextTicketCounter', { deviceId: 'device-1' }, h.cashierId),
      ).rejects.toMatchObject({ code: 'NOT_ON_DEVICE' });
    } finally {
      await h.close();
    }
  });

  test('a technician opens a servisan on a device holding no money records', async () => {
    let moneyHere = true;
    const h = await openRepairHarness(4503, undefined, {
      readHere: (read) => read !== 'money.read' || moneyHere,
    });
    try {
      const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as {
        ticketId: string;
      };
      moneyHere = false;
      const page = await h.query('getTicket', { ticketId }, h.technicianId);
      expect(page.rows[0]).toMatchObject({ id: ticketId, refunds: [], downPayment: null });
      // The board too, sorted by what the customer owes.
      const board = await h.query(
        'listTickets',
        { sort: 'total.desc', limit: 20, offset: 0 },
        h.technicianId,
      );
      expect(board.rows.map((row: { id: string }) => row.id)).toEqual([ticketId]);
      // Whoever may read the money records needs them here to see what goes back.
      await expect(h.query('getTicket', { ticketId }, h.cashierId)).rejects.toMatchObject({
        code: 'NOT_ON_DEVICE',
      });
    } finally {
      await h.close();
    }
  });

  test('whoever receives without buying opens an order and takes its delivery', async () => {
    let buysHere = true;
    const h = await openRepairHarness(4505, undefined, {
      readHere: (read) => read !== 'purchasing.buy' || buysHere,
    });
    try {
      const { supplierId } = (await h.purchasing(
        'addSupplier',
        { name: 'Toko LCD', phone: null, note: null },
        h.ownerId,
      )) as { supplierId: string };
      const { itemId } = (await h.runInventory(
        'addItem',
        { name: 'LCD', code: null, fits: [] },
        h.ownerId,
      )) as { itemId: string };
      const { orderId } = (await h.purchasing(
        'draftOrder',
        { supplierId, note: null, lines: [{ itemId, qty: 5 }], place: true },
        h.storeOwnerId,
      )) as { orderId: string };
      buysHere = false;
      const listed = await h.purchasingQuery('listOrders', {}, h.cashierId);
      expect(listed.rows.map((row) => row['id'])).toEqual([orderId]);
      expect((await h.purchasingQuery('getOrder', { orderId }, h.cashierId)).rows).toHaveLength(1);
      const received = { orderId, lines: [{ itemId, qty: 1 }] };
      await h.purchasing('receiveOrder', received, h.cashierId);
      const item = await h.queryInventory('getItem', { itemId }, h.cashierId);
      expect(item.rows[0]).toMatchObject({ onHand: 1 });
    } finally {
      await h.close();
    }
  });

  test('Perlu dibeli is planned without servisan on a device that holds none', async () => {
    let repairsHere = true;
    const h = await openRepairHarness(4506, undefined, {
      readHere: (read) => read !== 'repair.read' || repairsHere,
    });
    try {
      const { itemId } = (await h.runInventory(
        'addItem',
        { name: 'LCD', code: null, fits: [] },
        h.ownerId,
      )) as { itemId: string };
      repairsHere = false;
      const plan = await h.queryInventory(
        'itemReorders',
        { now: h.now(), itemIds: [itemId] },
        h.ownerId,
      );
      expect(plan.rows).toHaveLength(1);
    } finally {
      await h.close();
    }
  });

  test('an owner cancels an ordinary cash record without the owners’ book, a bank’s only with it', async () => {
    let bookHere = true;
    const h = await openRepairHarness(4504, undefined, {
      readHere: (read) => read !== 'money.record_account_money' || bookHere,
    });
    try {
      const { accountId } = (await h.money(
        'saveAccount',
        { kind: 'transfer', name: 'BCA' },
        h.ownerId,
      )) as { accountId: string };
      const float = (await h.money(
        'moveCash',
        { kind: 'float', amount: 50_000, reason: 'Kembalian' },
        h.ownerId,
      )) as { entryId: string };
      const taken = (await h.money(
        'moveBankMoney',
        { from: `account:${accountId}`, to: 'cash', amount: 100_000, fee: 2_500 },
        h.ownerId,
      )) as { entryId: string };
      bookHere = false;
      await h.money('voidCashMove', { entryId: float.entryId, reason: 'Salah' }, h.ownerId);
      // Its charge is not here to cancel with it: said, never left standing on its own.
      await expect(
        h.money('voidCashMove', { entryId: taken.entryId, reason: 'Salah' }, h.ownerId),
      ).rejects.toMatchObject({ code: 'NOT_ON_DEVICE' });
    } finally {
      await h.close();
    }
  });
});
