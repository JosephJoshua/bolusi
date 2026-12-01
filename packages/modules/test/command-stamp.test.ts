// A change made on a phone whose clock runs behind the phone that made its record. Ops fold per
// record in timestamp order, so without core's `commandTimestamp` the change folded before its
// record, found nothing, and was lost on every device and the server. Each `b` here has a clock
// behind `a`'s, has pulled `a`'s record, and acts on it.
import { afterEach, expect, test } from 'vitest';

import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** Two devices of one store; `b`'s clock behind `a`'s, holding everything `a` made. */
async function behind(seed: number): Promise<{ a: RepairHarness; b: RepairHarness }> {
  const a = await openRepairHarness(seed + 1);
  const b = await openRepairHarness(seed, {
    tenantId: a.tenantId,
    storeId: a.storeId,
    users: [a.cashierId, a.technicianId, a.technician2Id, a.zeroUserId, a.ownerId, a.storeOwnerId],
  });
  open.push(a, b);
  return { a, b };
}

async function pullAll(from: RepairHarness, to: RepairHarness, start: number): Promise<void> {
  let n = start;
  for (const op of await from.ownOps()) await to.deliverPulled(op, n++);
}

test('an approval answered on a phone with a slow clock stays approved', async () => {
  const { a, b } = await behind(7400);
  const { ticketId } = (await a.run('openTicket', intake(a), a.cashierId)) as { ticketId: string };
  await a.run('startWork', { ticketId, beforePhotos: [a.photo(20)] }, a.technicianId);
  await a.run('markRepaired', { ticketId, afterPhotos: [a.photo(21)] }, a.technicianId);
  const { requestId } = (await a.approvals(
    'requestApproval',
    { kind: 'repair.payLater', input: { ticketId }, reason: 'Bayar Jumat' },
    a.cashierId,
  )) as { requestId: string };
  expect(b.now()).toBeLessThan(a.now());
  await pullAll(a, b, 1);
  await b.approvals('approveRequest', { requestId, note: 'Oke' }, b.storeOwnerId);
  const approved = (await b.ownOps()).find((op) => op.type === 'approvals.request_approved')!;
  await a.deliverPulled(approved, 5000);
  for (const h of [a, b]) {
    const row = (await h.approvalsQuery('approvalRequest', { requestId }, h.storeOwnerId))
      .rows[0] as { status: string };
    expect(row.status).toBe('approved');
  }
});

test('an order cancelled on a phone with a slow clock stays cancelled', async () => {
  const { a, b } = await behind(7300);
  const { supplierId } = (await a.purchasing(
    'addSupplier',
    { name: 'S', phone: null, note: null },
    a.storeOwnerId,
  )) as { supplierId: string };
  const { itemId } = (await a.runInventory(
    'addItem',
    { name: 'LCD', code: null, fits: [] },
    a.storeOwnerId,
  )) as { itemId: string };
  const { orderId } = (await a.purchasing(
    'draftOrder',
    { supplierId, note: null, lines: [{ itemId, qty: 3 }], place: true },
    a.storeOwnerId,
  )) as { orderId: string };
  await pullAll(a, b, 1);
  await b.purchasing('cancelOrder', { orderId, reason: 'salah' }, b.storeOwnerId);
  const cancel = (await b.ownOps()).find((op) => op.type === 'purchasing.order_cancelled')!;
  expect(cancel.timestamp).toBeGreaterThan(
    (await a.ownOps()).find((op) => op.entityId === orderId)!.timestamp,
  );
  await a.deliverPulled(cancel, 1000);
  for (const h of [a, b]) {
    const row = (await h.purchasingQuery('getOrder', { orderId }, h.storeOwnerId)).rows[0] as {
      stage: string;
    };
    expect(row.stage).toBe('cancelled');
  }
});

test('a supplier payment voided on a phone with a slow clock stays voided', async () => {
  const { a, b } = await behind(7500);
  const { supplierId } = (await a.purchasing(
    'addSupplier',
    { name: 'S', phone: null, note: null },
    a.ownerId,
  )) as { supplierId: string };
  const { paymentId } = (await a.purchasing(
    'paySupplier',
    { supplierId, amount: 250_000, source: 'owner' },
    a.ownerId,
  )) as { paymentId: string };
  await pullAll(a, b, 1);
  await b.purchasing('voidSupplierPayment', { paymentId, reason: 'Salah' }, b.ownerId);
  let n = 5000;
  for (const op of (await b.ownOps()).filter((o) => o.type.includes('voided'))) {
    await a.deliverPulled(op, n++);
  }
  const credit = (await a.purchasingQuery('supplierCredit', { supplierId }, a.ownerId)).rows[0] as {
    credit: number;
  };
  expect(credit.credit).toBe(0);
});
