// A DP the store keeps after Lepas HP counts as income: the server charges it to its own revenue
// account (system-writes.ts), so it stops standing as money paid ahead. A DP an owner gives back
// afterwards takes the charge down again. A lost phone (HP hilang) is charged nothing: its DP goes
// back through Kas.
import { afterEach, expect, test } from 'vitest';

import type { SignedOperation } from '@bolusi/schemas';
import type { Kysely } from 'kysely';

import { SYSTEM_ACCOUNT } from '../src/money/constants.js';
import { keptDepositFollowUp, type SystemWrite } from '../src/system-writes.js';
import { REPAIR_DOCUMENT_KIND } from '../src/repair/money-document.js';
import { intake, openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const DAY = 86_400_000;
const open: RepairHarness[] = [];
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

async function released(seed: number, downPayment: number) {
  const h = await openRepairHarness(seed);
  open.push(h);
  await h.run('setUncollectedDays', { days: 3 }, h.storeOwnerId);
  const { ticketId } = (await h.run('openTicket', intake(h), h.cashierId)) as { ticketId: string };
  await h.run('recordDownPayment', { ticketId, amount: downPayment }, h.cashierId);
  await h.run('startWork', { ticketId, beforePhotos: [h.photo(1)] }, h.technicianId);
  await h.run('markRepaired', { ticketId, afterPhotos: [h.photo(2)] }, h.technicianId);
  h.advance(3 * DAY + 1);
  return { h, ticketId };
}

const scope = (h: RepairHarness) => ({ tenantId: h.tenantId, storeId: h.storeId });
const db = (h: RepairHarness) => h.db as unknown as Kysely<never>;

/** The server's write as an op the system author signed, judged by its rule as the server does. */
function systemOp(h: RepairHarness, write: SystemWrite, n: number): SignedOperation {
  return {
    id: `01920000-0000-7000-8000-00000000d${n.toString(16).padStart(3, '0')}`,
    tenantId: h.tenantId,
    storeId: h.storeId,
    deviceId: h.deviceId,
    userId: '01920000-0000-7000-8000-00000000c0de',
    seq: 1,
    previousHash: '',
    hash: '',
    signature: '',
    timestamp: h.now(),
    source: 'system',
    type: write.type,
    entityType: write.entityType,
    entityId:
      write.entityId ?? `01920000-0000-7000-8000-00000000e${n.toString(16).padStart(3, '0')}`,
    schemaVersion: write.schemaVersion,
    payload: write.payload,
  } as unknown as SignedOperation;
}

const nobody = { holdsPermission: () => Promise.resolve(false), bySystem: true };

test('after Lepas HP the server charges the DP the store keeps to its own revenue account', async () => {
  const { h, ticketId } = await released(8101, 150_000);
  // Before the phone is let go of, nothing is written: the DP is money paid ahead.
  expect(await keptDepositFollowUp.write(db(h), scope(h), ticketId)).toBeNull();

  await h.run(
    'releaseDevice',
    { ticketId, reason: 'Pelanggan tidak dapat dihubungi', photo: h.photo(30) },
    h.storeOwnerId,
  );
  const write = await keptDepositFollowUp.write(db(h), scope(h), ticketId);
  expect(write).toMatchObject({
    type: 'money.charge_recorded',
    payload: {
      document: { kind: REPAIR_DOCUMENT_KIND, id: ticketId },
      amount: 150_000,
      account: SYSTEM_ACCOUNT.keptDepositRevenue,
    },
  });
  const op = systemOp(h, write!, 1);
  await expect(h.checkRule(op, undefined, nobody)).resolves.toBeUndefined();
  // Not a rand more, and not as the repair's price.
  await expect(
    h.checkRule(
      systemOp(h, { ...write!, payload: { ...write!.payload, amount: 150_001 } }, 2),
      undefined,
      nobody,
    ),
  ).rejects.toThrow();
  await expect(
    h.checkRule(
      systemOp(h, { ...write!, payload: { ...write!.payload, account: 'service_revenue' } }, 3),
      undefined,
      nobody,
    ),
  ).rejects.toThrow();

  await h.engine.applyPulledOp(op);
  const money = await h.moneyQuery(
    'documentMoney',
    { kind: REPAIR_DOCUMENT_KIND, id: ticketId },
    h.ownerId,
  );
  // Charged what was paid: nothing owed either way.
  expect(money.rows[0]).toMatchObject({ charged: 150_000, balance: 0 });
  // Once charged, nothing more is written.
  expect(await keptDepositFollowUp.write(db(h), scope(h), ticketId)).toBeNull();
});

test('a DP an owner gives back after Lepas HP leaves the charge at what is kept', async () => {
  const { h, ticketId } = await released(8102, 150_000);
  await h.run(
    'releaseDevice',
    { ticketId, reason: 'Pelanggan tidak dapat dihubungi', photo: h.photo(30) },
    h.storeOwnerId,
  );
  await h.engine.applyPulledOp(
    systemOp(h, (await keptDepositFollowUp.write(db(h), scope(h), ticketId))!, 1),
  );
  const document = { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: 'x' };
  // The owner's refund lowers the charge with it, so the server has nothing to add.
  await h.money(
    'refund',
    { document, account: 'cash', amount: 50_000, reason: 'Pelanggan datang, dikembalikan' },
    h.storeOwnerId,
  );
  expect(await keptDepositFollowUp.write(db(h), scope(h), ticketId)).toBeNull();
  const money = await h.moneyQuery(
    'documentMoney',
    { kind: REPAIR_DOCUMENT_KIND, id: ticketId },
    h.ownerId,
  );
  expect(money.rows[0]).toMatchObject({ charged: 150_000, reduced: 50_000, balance: 0 });
});

test('a DP payment an owner cancels after Lepas HP takes the kept charge down', async () => {
  const { h, ticketId } = await released(8105, 150_000);
  await h.run(
    'releaseDevice',
    { ticketId, reason: 'Pelanggan tidak dapat dihubungi', photo: h.photo(30) },
    h.storeOwnerId,
  );
  await h.engine.applyPulledOp(
    systemOp(h, (await keptDepositFollowUp.write(db(h), scope(h), ticketId))!, 1),
  );
  const money = await h.moneyQuery(
    'documentMoney',
    { kind: REPAIR_DOCUMENT_KIND, id: ticketId },
    h.ownerId,
  );
  const payment = (money.rows[0] as { entries: { id: string; kind: string }[] }).entries.find(
    (entry) => entry.kind === 'payment_received',
  )!;
  await h.money('voidPayment', { entryId: payment.id, reason: 'Salah catat' }, h.storeOwnerId);
  const write = await keptDepositFollowUp.write(db(h), scope(h), ticketId);
  expect(write).toMatchObject({ type: 'money.charge_reduced', payload: { amount: 150_000 } });
  const op = systemOp(h, write!, 2);
  await expect(h.checkRule(op, undefined, nobody)).resolves.toBeUndefined();
  await h.engine.applyPulledOp(op);
  const after = await h.moneyQuery(
    'documentMoney',
    { kind: REPAIR_DOCUMENT_KIND, id: ticketId },
    h.ownerId,
  );
  expect(after.rows[0]).toMatchObject({ charged: 150_000, reduced: 150_000, balance: 0 });
});

test('a lost phone keeps its DP owed back, so the server writes nothing for it', async () => {
  const { h, ticketId } = await released(8103, 80_000);
  await h.run('markDeviceLost', { ticketId, reason: 'Dicuri' }, h.storeOwnerId);
  expect(await keptDepositFollowUp.write(db(h), scope(h), ticketId)).toBeNull();
});

test('only the system author may reduce a kept charge past a limit', async () => {
  const { h, ticketId } = await released(8104, 150_000);
  await h.run(
    'releaseDevice',
    { ticketId, reason: 'Pelanggan tidak dapat dihubungi', photo: h.photo(30) },
    h.storeOwnerId,
  );
  const charge = systemOp(h, (await keptDepositFollowUp.write(db(h), scope(h), ticketId))!, 1);
  await h.engine.applyPulledOp(charge);
  const reduce = systemOp(
    h,
    {
      type: 'money.charge_reduced',
      entityType: 'money_entry',
      entityId: null,
      schemaVersion: 1,
      payload: {
        document: { kind: REPAIR_DOCUMENT_KIND, id: ticketId, label: 'x' },
        amount: 10_000,
        reason: 'x',
      },
    },
    2,
  );
  // A person over their limit is refused; the server's own write is not judged on one.
  await expect(h.checkRule(reduce, () => Promise.resolve(false))).rejects.toThrow();
  await expect(h.checkRule(reduce, () => Promise.resolve(false), nobody)).resolves.toBeUndefined();
});
