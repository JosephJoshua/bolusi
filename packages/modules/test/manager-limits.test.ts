// A manager's limits through the real runtime (product-scope.md, "Fewer approvals and
// limits"): the owners' money decisions, each as far as the store's limit for the role goes, per
// servisan. Every refusal has its control: the same step within the limit, or by an owner.
import { randomBytes } from 'node:crypto';

import { afterEach, describe, expect, test } from 'vitest';

import {
  createUuidV7Generator,
  DomainError,
  refusalKeyOf,
  limitUsesOfOps,
  markSyncResult,
  readLimitUses,
  replaceHeardLimitUses,
} from '@bolusi/core';
import { storeDayOf } from '@bolusi/schemas';

import type { DocumentMoney } from '../src/money/queries.js';
import { withinRefundLimit } from '../src/money/refund.js';
import {
  accessoriesBack,
  intake,
  MANAGER_LIMITS,
  openRepairHarness,
  type RepairHarness,
} from './support/repair-harness.js';

/** What the store set for its Manajer where a test counts money given back. */
const REFUNDS = { perRecord: 30_000, perDay: 1_000_000 };

let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

async function expectOverLimit(p: Promise<unknown>, module: 'repair' | 'money'): Promise<void> {
  const err = await p.then(
    () => new Error('expected the limit to refuse it, but the call resolved'),
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(DomainError);
  expect((err as DomainError).code).toBe('PERMISSION_DENIED');
  expect(refusalKeyOf(err)).toBe(`${module}.refusal.overLimit`);
}

/** A manager's `limit` per servisan as a judging side applies it, noting each amount judged. */
const managerLimit =
  (limit: number, judged: number[] = []) =>
  (_user: string, _permission: string, amount: number) => {
    judged.push(amount);
    return Promise.resolve(amount <= limit);
  };

const discount = (amount: number) => ({
  kind: 'discount',
  description: 'Diskon langganan',
  amount: -amount,
});

async function openTicket(harness: RepairHarness, overrides: Record<string, unknown> = {}) {
  const { ticketId } = (await harness.run(
    'openTicket',
    intake(harness, overrides),
    harness.cashierId,
  )) as { ticketId: string };
  return ticketId;
}

function changePrice(harness: RepairHarness, ticketId: string, amount: number, userId: string) {
  return harness.run(
    'changeQuote',
    { ticketId, ...discount(amount), reason: 'Pelanggan langganan', customerAgreed: true },
    userId,
  );
}

async function repaired(harness: RepairHarness, overrides: Record<string, unknown>) {
  const ticketId = await openTicket(harness, overrides);
  await harness.run(
    'startWork',
    { ticketId, beforePhotos: [harness.photo(20)] },
    harness.technicianId,
  );
  await harness.run(
    'markRepaired',
    { ticketId, afterPhotos: [harness.photo(21)] },
    harness.technicianId,
  );
  return ticketId;
}
async function payments(
  harness: RepairHarness,
  document: { kind: string; id: string; label: string },
  amounts: number[],
): Promise<string[]> {
  const { entryIds } = (await harness.money(
    'receivePayments',
    { document, payments: amounts.map((amount) => ({ account: 'cash', amount })) },
    harness.cashierId,
  )) as { entryIds: string[] };
  return entryIds;
}

/** A Rp 750.000 servisan handed back paid in cash as `cash`; `small` is the last payment. */
async function paidInFull(harness: RepairHarness, cash: number[]) {
  const ticketId = await repaired(harness, {});
  await harness.run(
    'returnDevice',
    {
      ticketId,
      handoverPhoto: harness.photo(7),
      signature: harness.photo(8),
      checklist: accessoriesBack(),
      payments: cash.map((amount) => ({ account: 'cash', amount })),
    },
    harness.cashierId,
  );
  const small = await harness.db
    .selectFrom('moneyEntries')
    .select('id')
    .where('documentId', '=', ticketId)
    .where('kind', '=', 'payment_received')
    .where('amount', '=', cash.at(-1)!)
    .executeTakeFirstOrThrow();
  return { ticketId, small: small.id! };
}

const unpaid = (harness: RepairHarness, ticketId: string, cash: number) => ({
  ticketId,
  handoverPhoto: harness.photo(7),
  signature: harness.photo(8),
  checklist: accessoriesBack(),
  payments: cash > 0 ? [{ account: 'cash', amount: cash }] : [],
  unpaidReason: 'Bayar Jumat',
});

describe('discounts', () => {
  test('a manager discounts up to the limit at intake; an owner beyond it', async () => {
    h = await openRepairHarness(9101);
    const lines = (amount: number) => ({
      quoteLines: [{ kind: 'part', description: 'LCD', amount: 650_000 }, discount(amount)],
    });
    await expectOverLimit(
      h.run('openTicket', intake(h, lines(MANAGER_LIMITS.perRecord + 1)), h.managerId),
      'repair',
    );
    await h.run('openTicket', intake(h, lines(MANAGER_LIMITS.perRecord)), h.managerId);
    await h.run('openTicket', intake(h, lines(MANAGER_LIMITS.perRecord + 1)), h.storeOwnerId);
  });

  test('the limit is per servisan: discounts already on it count', async () => {
    h = await openRepairHarness(9102);
    const ticketId = await openTicket(h);
    await changePrice(h, ticketId, 30_000, h.managerId);
    await expectOverLimit(changePrice(h, ticketId, 30_000, h.managerId), 'repair');
    await changePrice(h, ticketId, 20_000, h.managerId);
    // Another servisan starts from nothing.
    await changePrice(h, await openTicket(h), 50_000, h.managerId);
  });
});

describe('cancel fees', () => {
  test('a manager cancels at the store fee, or lower by no more than the limit', async () => {
    h = await openRepairHarness(9201);
    await h.run(
      'setCancelFees',
      { beforeWork: 100_000, afterWork: 150_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const first = await openTicket(h);
    await expectOverLimit(
      h.run('cancelTicket', { ticketId: first, reason: 'Batal', fee: 49_999 }, h.managerId),
      'repair',
    );
    await h.run('cancelTicket', { ticketId: first, reason: 'Batal', fee: 50_000 }, h.managerId);
    // The store's fee, and an owner's waiver, need no limit.
    await h.run('cancelTicket', { ticketId: await openTicket(h), reason: 'Batal' }, h.managerId);
    await h.run(
      'cancelTicket',
      { ticketId: await openTicket(h), reason: 'Batal', fee: 0 },
      h.storeOwnerId,
    );
  });

  test('a smaller cancel fee counts with the discounts on the servisan', async () => {
    h = await openRepairHarness(9203);
    await h.run(
      'setCancelFees',
      { beforeWork: 100_000, afterWork: 150_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    await changePrice(h, ticketId, 30_000, h.managerId);
    const cancel = (fee: number, userId: string, id = ticketId) =>
      h!.run('cancelTicket', { ticketId: id, reason: 'Batal', fee }, userId);
    // Rp 30.000 off the price and Rp 21.000 off the fee is past the Rp 50.000 limit.
    await expectOverLimit(cancel(79_000, h.managerId), 'repair');
    await cancel(80_000, h.managerId);

    // At the store's fee the cancel drops nothing, whatever an owner took off before.
    const discounted = await openTicket(h);
    await changePrice(h, discounted, 200_000, h.storeOwnerId);
    await expectOverLimit(cancel(99_999, h.managerId, discounted), 'repair');
    await cancel(100_000, h.managerId, discounted);
  });

  test('an older phone cancelling with no fee (v1) charges nothing, so the whole fee counts', async () => {
    h = await openRepairHarness(9202);
    await h.run(
      'setCancelFees',
      { beforeWork: 100_000, afterWork: 150_000, unrepairable: 0 },
      h.storeOwnerId,
    );
    const ticketId = await openTicket(h);
    const opened = (await h.ownOps()).find(
      (op) => op.type === 'repair.ticket_opened' && op.entityId === ticketId,
    )!;
    const cancelV1 = {
      ...opened,
      type: 'repair.ticket_cancelled',
      schemaVersion: 1,
      payload: { reason: 'Batal' },
    };
    const judged: number[] = [];
    await expectOverLimit(
      h.checkRule(
        { ...cancelV1, userId: h.managerId },
        managerLimit(MANAGER_LIMITS.perRecord, judged),
      ),
      'repair',
    );
    expect(judged).toEqual([100_000]);
    // An owner has no limit.
    await h.checkRule({ ...cancelV1, userId: h.storeOwnerId }, () => Promise.resolve(true));
  });
});

describe('Bayar nanti', () => {
  test('a manager lets a phone go for a debt within the limit only', async () => {
    h = await openRepairHarness(9301, undefined, { managerLimits: { perRecord: 100_000 } });
    // The bill is 750.000: paying 650.000 leaves 100.000, the limit; 649.999 leaves one more.
    const ticketId = await repaired(h, {});
    await expectOverLimit(
      h.run('returnDevice', unpaid(h, ticketId, 649_999), h.managerId),
      'repair',
    );
    await h.run('returnDevice', unpaid(h, ticketId, 650_000), h.managerId);
    const other = await repaired(h, {});
    await h.run('returnDevice', unpaid(h, other, 0), h.ownerId);
  });
});

describe('refunds and voids', () => {
  test('a void takes the payments voided on the servisan together against the refund limit', async () => {
    h = await openRepairHarness(9401, undefined, { managerLimits: REFUNDS });
    const ticketId = await openTicket(h);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    const pay = async (amount: number) =>
      (
        (await h!.money(
          'receivePayments',
          { document, payments: [{ account: 'cash', amount }] },
          h!.cashierId,
        )) as { entryIds: string[] }
      ).entryIds[0]!;
    const big = await pay(REFUNDS.perRecord + 1);
    await expectOverLimit(
      h.money('voidPayment', { entryId: big, reason: 'Salah ketik' }, h.managerId),
      'money',
    );
    await h.money('voidPayment', { entryId: big, reason: 'Salah ketik' }, h.storeOwnerId);

    const small = await pay(20_000);
    // The owner's void above counts too: this servisan is already past the manager's limit.
    await expectOverLimit(
      h.money('voidPayment', { entryId: small, reason: 'Dobel' }, h.managerId),
      'money',
    );
    const elsewhere = await openTicket(h);
    const doc2 = { kind: 'repair.ticket', id: elsewhere, label: 'y' };
    const { entryIds } = (await h.money(
      'receivePayments',
      { document: doc2, payments: [{ account: 'cash', amount: 20_000 }] },
      h.cashierId,
    )) as { entryIds: string[] };
    await h.money('voidPayment', { entryId: entryIds[0]!, reason: 'Dobel' }, h.managerId);
  });

  test('a manager refunds beyond what the customer overpaid only within the limit', async () => {
    h = await openRepairHarness(9402, undefined, { managerLimits: REFUNDS });
    const ticketId = await openTicket(h, { downPayment: 100_000 });
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    const refund = (amount: number, userId: string) =>
      h!.money('refund', { document, account: 'cash', amount, reason: 'Batal servis' }, userId);
    await expectOverLimit(refund(REFUNDS.perRecord + 1, h.managerId), 'money');
    await refund(REFUNDS.perRecord, h.managerId);
    // Earlier refunds on the servisan count.
    await expectOverLimit(refund(1, h.managerId), 'money');
    await refund(10_000, h.storeOwnerId);
  });

  test('a customer’s Titipan is given back within the limit a day, not once and for all', async () => {
    h = await openRepairHarness(9405, undefined, { managerLimits: REFUNDS });
    const { customerId } = (await h.sales(
      'addSaleCustomer',
      { name: 'Yohanis', phone: '081234567892' },
      h.cashierId,
    )) as { customerId: string };
    const document = { kind: 'customer_deposit', id: customerId, label: 'Titipan' };
    await h.money(
      'receivePayments',
      { document, payments: [{ account: 'cash', amount: 100_000 }] },
      h.cashierId,
    );
    const giveBack = (amount: number) =>
      h!.money('refund', { document, account: 'cash', amount, reason: 'Diminta' }, h!.managerId);
    await giveBack(REFUNDS.perRecord);
    await expectOverLimit(giveBack(1), 'money');
    h.advance(24 * 60 * 60 * 1000);
    await expectOverLimit(giveBack(REFUNDS.perRecord + 1), 'money');
    await giveBack(REFUNDS.perRecord);
  });

  // What the refund step lets a manager type is what the server lets through (Android QA, #90).
  test('the most a manager is offered to give back is the most the server accepts', async () => {
    h = await openRepairHarness(9404, undefined, { managerLimits: REFUNDS });
    const ticketId = await openTicket(h, { downPayment: 100_000 });
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    const money = async () =>
      (await h!.moneyQuery('documentMoney', { kind: 'repair.ticket', id: ticketId }, h!.managerId))
        .rows[0] as unknown as DocumentMoney;
    const most = withinRefundLimit(await money(), 100_000, REFUNDS.perRecord);
    expect(most).toBe(REFUNDS.perRecord);
    const refund = (amount: number) =>
      h!.money('refund', { document, account: 'cash', amount, reason: 'Batal' }, h!.managerId);
    await expectOverLimit(refund(most + 1), 'money');
    await refund(most - 10_000);
    const rest = withinRefundLimit(await money(), 100_000 - most + 10_000, REFUNDS.perRecord);
    expect(rest).toBe(10_000);
    await expectOverLimit(refund(rest + 1), 'money');
    await refund(rest);
  });

  test('a DP correction counts only what the DP went down by', async () => {
    h = await openRepairHarness(9403, undefined, { managerLimits: REFUNDS });
    const ticketId = await openTicket(h, { downPayment: 100_000 });
    const correct = (amount: number, userId: string) =>
      h!.run('correctDownPayment', { ticketId, amount, reason: 'Salah ketik' }, userId);
    await correct(80_000, h.managerId);
    await correct(70_000, h.managerId);
    // 100.000 to 69.000 is past the manager's Rp 30.000, however it is split.
    await expectOverLimit(correct(69_000, h.managerId), 'money');
    await correct(0, h.storeOwnerId);

    const other = await openTicket(h, { downPayment: 100_000 });
    await expectOverLimit(
      h.run('correctDownPayment', { ticketId: other, amount: 60_000, reason: 'x' }, h.managerId),
      'money',
    );
  });

  test('refunds, voids and charge reductions on one servisan count together', async () => {
    h = await openRepairHarness(9405, undefined, { managerLimits: REFUNDS });
    // Refund, then void: the DP refund fills the limit, so a void on top is refused.
    const first = await openTicket(h, { downPayment: 100_000 });
    const doc1 = { kind: 'repair.ticket', id: first, label: 'x' };
    await h.money(
      'refund',
      { document: doc1, account: 'cash', amount: REFUNDS.perRecord, reason: 'Batal' },
      h.managerId,
    );
    const later = await payments(h, doc1, [20_000]);
    await expectOverLimit(
      h.money('voidPayment', { entryId: later[0]!, reason: 'Dobel' }, h.managerId),
      'money',
    );
    await h.money('voidPayment', { entryId: later[0]!, reason: 'Dobel' }, h.storeOwnerId);

    // Void, then refund, on a paid bill: a void of the whole limit leaves nothing to refund.
    const second = await paidInFull(h, [750_000 - REFUNDS.perRecord, REFUNDS.perRecord]);
    const doc2 = { kind: 'repair.ticket', id: second.ticketId, label: 'y' };
    await h.money('voidPayment', { entryId: second.small, reason: 'Salah' }, h.managerId);
    const refund = (amount: number, userId: string) =>
      h!.money('refund', { document: doc2, account: 'cash', amount, reason: 'Kembali' }, userId);
    await expectOverLimit(refund(1, h.managerId), 'money');
    await refund(50_000, h.storeOwnerId);

    // Void, then reduce: the reduction counts on top of the void.
    const third = await paidInFull(h, [730_000, 20_000]);
    const doc3 = { kind: 'repair.ticket', id: third.ticketId, label: 'z' };
    await h.money('voidPayment', { entryId: third.small, reason: 'Salah' }, h.managerId);
    const reduce = (amount: number, userId: string) =>
      h!.money('reduceCharge', { document: doc3, amount, reason: 'Diskon' }, userId);
    await expectOverLimit(reduce(10_001, h.managerId), 'money');
    await reduce(10_000, h.managerId);
    await reduce(50_000, h.storeOwnerId);
  });

  test('a refund beyond an overpayment counts once, as the lower bill; giving back an overpayment never', async () => {
    h = await openRepairHarness(9406, undefined, { managerLimits: REFUNDS });
    const { ticketId } = await paidInFull(h, [750_000]);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    const refund = (amount: number, userId: string) =>
      h!.money('refund', { document, account: 'cash', amount, reason: 'Kembali' }, userId);
    // The customer paid Rp 50.000 too much, and the counter gives it back: no limit asked.
    await payments(h, document, [50_000]);
    await refund(50_000, h.cashierId);
    // Rp 20.000 back beyond that lowers the bill first, then the refund is the customer's credit:
    // Rp 20.000 off the servisan, not Rp 40.000 (nor Rp 70.000 with the overpayment).
    await refund(20_000, h.managerId);
    await h.money('reduceCharge', { document, amount: 10_000, reason: 'Diskon' }, h.managerId);
    await expectOverLimit(
      h.money('reduceCharge', { document, amount: 1, reason: 'Diskon' }, h.managerId),
      'money',
    );
    // The Rp 10.000 the customer is now owed goes back at the counter.
    await refund(10_000, h.cashierId);

    // A refund from an older phone that did not lower the bill counts while the customer owes it.
    const last = (await h.ownOps()).filter((op) => op.type === 'money.refund_paid').at(-1)!;
    const judged: number[] = [];
    await expectOverLimit(
      h.checkRule(
        { ...last, entityId: '0191e000-0000-7000-8000-00000000f1f1', userId: h.managerId },
        managerLimit(REFUNDS.perRecord, judged),
      ),
      'money',
    );
    expect(judged).toEqual([40_000]);
  });

  test('a DP correction counts only its decrease alongside a refund', async () => {
    h = await openRepairHarness(9407, undefined, { managerLimits: REFUNDS });
    const ticketId = await openTicket(h, { downPayment: 100_000 });
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    await h.run(
      'correctDownPayment',
      { ticketId, amount: 80_000, reason: 'Salah ketik' },
      h.managerId,
    );
    const refund = (amount: number) =>
      h!.money('refund', { document, account: 'cash', amount, reason: 'Batal' }, h!.managerId);
    await expectOverLimit(refund(10_001), 'money');
    await refund(10_000);
  });

  test('an older phone’s DP correction lowers a DP only for an owner', async () => {
    h = await openRepairHarness(9408, undefined, { managerLimits: REFUNDS });
    const ticketId = await openTicket(h);
    // An older phone recorded the DP on the ticket itself (repair.down_payment_received).
    await h.db
      .updateTable('repairTickets')
      .set({ downPayment: 100_000 })
      .where('id', '=', ticketId)
      .execute();
    const opened = (await h.ownOps()).find(
      (op) => op.type === 'repair.ticket_opened' && op.entityId === ticketId,
    )!;
    const corrected = (amount: number, userId: string) => ({
      ...opened,
      type: 'repair.down_payment_corrected',
      schemaVersion: 1,
      userId,
      payload: { amount, reason: 'Salah ketik' },
    });
    // Nothing counts it with the servisan's other price drops, so even Rp 1 is past any limit.
    await expectOverLimit(
      h.checkRule(corrected(99_999, h.managerId), managerLimit(MANAGER_LIMITS.perRecord)),
      'repair',
    );
    await h.checkRule(corrected(120_000, h.managerId), managerLimit(MANAGER_LIMITS.perRecord));
    await h.checkRule(corrected(0, h.storeOwnerId), () => Promise.resolve(true));
  });

  test('a payment recorded in place of a DP lowers what its void counts, until the bill', async () => {
    h = await openRepairHarness(9404, undefined, { managerLimits: REFUNDS });
    const ticketId = await repaired(h, { downPayment: 100_000 });
    const other = await openTicket(h, { downPayment: 100_000 });
    await h.run(
      'correctDownPayment',
      { ticketId, amount: 90_000, reason: 'Salah ketik' },
      h.managerId,
    );
    const ops = await h.ownOps();
    const replacement = ops.filter((op) => op.type === 'money.payment_received').at(-1)!;
    const voided = ops.filter((op) => op.type === 'money.payment_voided').at(-1)!;
    let judged: number | null = null;
    const judge = (_user: string, _permission: string, amount: number) => {
      judged = amount;
      return Promise.resolve(true);
    };
    const voidOfReplacement = () =>
      h!.checkRule({ ...voided, entityId: replacement.entityId }, judge);
    const forgedReplacement = (replaces: string) =>
      h!.checkRule({
        ...replacement,
        entityId: '0191e000-0000-7000-8000-00000000f0f0',
        payload: { ...replacement.payload, replaces },
      });
    const refusal = (p: Promise<unknown>) =>
      p.then(
        () => null,
        (e: unknown) => refusalKeyOf(e),
      );

    // Voiding the Rp 90.000 too takes the whole Rp 100.000 DP off, no more.
    await voidOfReplacement();
    expect(judged).toBe(100_000);
    // Another servisan's payment cannot be replaced from this one.
    const otherDp = (
      await h.db
        .selectFrom('moneyEntries')
        .select('id')
        .where('documentId', '=', other)
        .where('kind', '=', 'payment_received')
        .executeTakeFirstOrThrow()
    ).id!;
    expect(await refusal(forgedReplacement(otherDp))).toBe('money.refusal.replacementNotFound');

    // Once billed, nothing is recorded in place of a payment and every void counts in full.
    await h.run(
      'returnDevice',
      { ...unpaid(h, ticketId, 660_000), unpaidReason: undefined },
      h.cashierId,
    );
    expect(await refusal(forgedReplacement(replacement.entityId))).toBe(
      'money.refusal.replacementNotFound',
    );
    await voidOfReplacement();
    expect(judged).toBe(190_000);
  });

  test('credit from a payment through one account does not come back free through another', async () => {
    h = await openRepairHarness(9409, undefined, { managerLimits: REFUNDS });
    const { ticketId } = await paidInFull(h, [750_000]);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    const qris = `account:${await saveAccount(h, 'qris')}`;
    // A made-up Rp 5.000.000 QRIS payment leaves the customer that much "credit".
    await h.money(
      'receivePayments',
      { document, payments: [{ account: qris, amount: 5_000_000, reference: '77' }] },
      h.cashierId,
    );
    const refund = (amount: number, userId: string) =>
      h!.money('refund', { document, account: 'cash', amount, reason: 'Kembali' }, userId);
    // Only Rp 750.000 came in as cash: the rest of a cash refund counts against the limit.
    await expectOverLimit(refund(5_000_000, h.managerId), 'money');
    await expectOverLimit(refund(750_000 + REFUNDS.perRecord + 1, h.managerId), 'money');
    await refund(750_000 + REFUNDS.perRecord, h.managerId);
    // That Rp 30.000 still counts for whatever comes next.
    await expectOverLimit(
      h.money('reduceCharge', { document, amount: 1, reason: 'Diskon' }, h.managerId),
      'money',
    );
    await refund(1_000_000, h.storeOwnerId);
  });

  test('a refund through the wrong account and one beyond the credit count together', async () => {
    h = await openRepairHarness(9410, undefined, { managerLimits: REFUNDS });
    const { ticketId } = await paidInFull(h, [750_000]);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    const qris = `account:${await saveAccount(h, 'qris')}`;
    const transfer = `account:${await saveAccount(h, 'transfer')}`;
    await h.money(
      'receivePayments',
      { document, payments: [{ account: qris, amount: 20_000, reference: '78' }] },
      h.cashierId,
    );
    const refund = (account: string, amount: number) =>
      h!.money(
        'refund',
        { document, account, amount, reason: 'Kembali', reference: '79' },
        h!.managerId,
      );
    // Within the credit, but nothing came in by transfer: it counts.
    await refund(transfer, 20_000);
    // Rp 10.001 beyond the credit through cash, which paid the bill, is past the Rp 30.000 too.
    await expectOverLimit(refund('cash', 10_001), 'money');
    await refund('cash', 10_000);
  });
});

describe('voids after the bill', () => {
  test('a payment taken again after a void excuses it', async () => {
    h = await openRepairHarness(9501, undefined, { managerLimits: REFUNDS });
    const { ticketId, small } = await paidInFull(h, [700_000, 50_000]);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    h.advance(1_000);
    await h.money('voidPayment', { entryId: small, reason: 'Salah akun' }, h.ownerId);
    h.advance(1_000);
    const [again] = await payments(h, document, [50_000]);
    const reduce = (amount: number) =>
      h!.money('reduceCharge', { document, amount, reason: 'Diskon' }, h!.managerId);
    await reduce(20_000);
    await expectOverLimit(reduce(10_001), 'money');
    // Voiding the payment taken again leaves both voids counted.
    await expectOverLimit(
      h.money('voidPayment', { entryId: again!, reason: 'Dobel' }, h.managerId),
      'money',
    );
  });

  test('a payment from before the void does not excuse it', async () => {
    h = await openRepairHarness(9502, undefined, { managerLimits: REFUNDS });
    const { ticketId, small } = await paidInFull(h, [720_000, 30_000]);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    h.advance(1_000);
    await payments(h, document, [50_000]);
    h.advance(1_000);
    await h.money('voidPayment', { entryId: small, reason: 'Salah' }, h.managerId);
    await expectOverLimit(
      h.money('reduceCharge', { document, amount: 1, reason: 'Diskon' }, h.managerId),
      'money',
    );
  });

  test('a later payment of the debt does not excuse a void', async () => {
    h = await openRepairHarness(9503, undefined, { managerLimits: REFUNDS });
    const ticketId = await repaired(h, {});
    await h.run('returnDevice', unpaid(h, ticketId, 600_000), h.ownerId);
    const document = { kind: 'repair.ticket', id: ticketId, label: 'x' };
    h.advance(1_000);
    const [paid] = await payments(h, document, [30_000]);
    h.advance(1_000);
    await h.money('voidPayment', { entryId: paid!, reason: 'Salah' }, h.managerId);
    h.advance(1_000);
    // The customer pays Rp 30.000 of what they owe: they still owe what the void took off.
    await payments(h, document, [30_000]);
    await expectOverLimit(
      h.money('reduceCharge', { document, amount: 1, reason: 'Diskon' }, h.managerId),
      'money',
    );
  });
});

async function saveAccount(harness: RepairHarness, kind: 'qris' | 'transfer'): Promise<string> {
  const { accountId } = (await harness.money(
    'saveAccount',
    { kind, name: kind.toUpperCase() },
    harness.storeOwnerId,
  )) as { accountId: string };
  return accountId;
}

describe('the day', () => {
  const newId = createUuidV7Generator({
    now: () => 1_700_000_000_000,
    randomBytes: (n) => randomBytes(n),
  });
  const LIMITS = { perRecord: 50_000, perDay: 80_000 };

  test('discounts, refunds and Bayar nanti on every servisan come to one amount, until midnight', async () => {
    h = await openRepairHarness(8291, undefined, { managerLimits: LIMITS });
    const first = await repaired(h, {});
    // Rp 10.000 left owing, then Rp 50.000 off another.
    await h.run('returnDevice', unpaid(h, first, 740_000), h.managerId);
    const [second, third] = [await openTicket(h), await openTicket(h)];
    await changePrice(h, second, 50_000, h.managerId);
    await expectOverLimit(changePrice(h, third, 20_001, h.managerId), 'repair');
    // More on a servisan counts by what it comes to: the day is full at Rp 80.000.
    await changePrice(h, third, 15_000, h.managerId);
    await changePrice(h, third, 5_000, h.managerId);
    await expectOverLimit(changePrice(h, third, 1, h.managerId), 'repair');
    // An owner goes on, and what they give is not the Manajer's.
    await changePrice(h, third, 60_000, h.storeOwnerId);
    h.advance(24 * 60 * 60 * 1000);
    await changePrice(h, await openTicket(h), 50_000, h.managerId);
  });

  test('what another device gave counts once the server says it, and a refused change does not', async () => {
    h = await openRepairHarness(8292, undefined, { managerLimits: LIMITS });
    const [one, two] = [await openTicket(h), await openTicket(h)];
    const elsewhere = {
      opId: newId(),
      storeId: h.storeId,
      userId: h.managerId,
      day: storeDayOf(h.now()),
      record: newId(),
      use: 'refund' as const,
      amount: 40_000,
    };
    expect(await replaceHeardLimitUses(h.db, [elsewhere], h.now())).toBe(true);
    await expectOverLimit(changePrice(h, one, 40_001, h.managerId), 'repair');
    await changePrice(h, one, 40_000, h.managerId);
    await expectOverLimit(changePrice(h, two, 1, h.managerId), 'repair');
    // The server refuses the discount: it never happened, so its amount is free again.
    const refused = (await h.ownOps()).at(-1)!;
    await markSyncResult(h.db as never, {
      id: refused.id,
      currentStatus: 'local',
      event: { kind: 'rejected', rejectionCode: 'RULE_VIOLATED', rejectionReason: 'x' },
    });
    await changePrice(h, two, 40_000, h.managerId);
    // Days later the refused one goes; the one still to be sent stays until the server names it.
    await replaceHeardLimitUses(h.db, [], h.now() + 3 * 24 * 60 * 60 * 1000);
    expect((await readLimitUses(h.db)).map((one) => one.record)).toEqual([two]);
    expect(await limitUsesOfOps(h.db, [refused.id])).toEqual([]);
  });
});
