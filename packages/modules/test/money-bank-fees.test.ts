// "Biaya bank" (product-scope.md): what a bank keeps of each QRIS and card payment. An owner sets a
// method's fee from a day; the server's count of each store day follows the payments that stand, the
// fee that day had and what Xendit says it kept; only the server records it.
import { afterEach, describe, expect, test } from 'vitest';

import { DomainError, refusalKeyOf } from '@bolusi/core';
import { storeDayBounds, storeDayOf } from '@bolusi/schemas';

import {
  QRIS_FEES,
  bankFeeRecordedRule,
  feeOn,
  feesToRecord,
  type FeeToRecord,
} from '../src/money/bank-fees.js';
import { openRepairHarness, type RepairHarness } from './support/repair-harness.js';

const DAY = 86_400_000;
let h: RepairHarness | null = null;
afterEach(async () => {
  await h?.close();
  h = null;
});

test('a payment up to the free amount keeps all of it; above, the whole amount pays', () => {
  expect(feeOn(QRIS_FEES.micro, 500_000)).toBe(0);
  expect(feeOn(QRIS_FEES.micro, 500_001)).toBe(1_500);
  expect(feeOn(QRIS_FEES.regular, 150_000)).toBe(1_050);
  expect(feeOn({ percent: 0, freeUpTo: 0 }, 9_000_000)).toBe(0);
});

async function world(seed: number) {
  const harness = await openRepairHarness(seed);
  h = harness;
  const now = harness.now();
  const today = storeDayBounds(now).start;
  const { accountId } = (await harness.money(
    'saveAccount',
    { kind: 'qris', name: 'QRIS BCA' },
    harness.ownerId,
  )) as { accountId: string };
  const scope = { tenantId: harness.tenantId, storeId: harness.storeId };
  let n = 0;
  const pay = async (amount: number, daysAgo: number, over: object = {}): Promise<string> => {
    const id = `pay-${String((n += 1))}`;
    await harness.db
      .insertInto('moneyEntries')
      .values({
        id,
        ...scope,
        kind: 'payment_received',
        account: `account:${accountId}`,
        amount,
        createdBy: harness.ownerId,
        createdAt: today - daysAgo * DAY + 10 * 3_600_000,
        ...over,
      } as never)
      .execute();
    return id;
  };
  const setFee = (fee: { percent: number; freeUpTo: number }, daysAgo = 0, who = harness.ownerId) =>
    harness.money(
      'setMethodFee',
      { accountId, ...fee, from: storeDayOf(now - daysAgo * DAY) },
      who,
    );
  const count = (kept: ReadonlyMap<string, number> = new Map()) =>
    feesToRecord(harness.db as never, scope, now, kept);
  /** Stands as the server's own op would leave it. */
  const stand = async (fees: readonly FeeToRecord[]) => {
    for (const { entryId, payload } of fees) {
      const row = { kind: 'bank_fee', account: payload.account, amount: payload.amount };
      if (entryId === null) {
        await harness.db
          .insertInto('moneyOwnerEntries')
          .values({
            id: `fee-${String((n += 1))}`,
            ...scope,
            ...row,
            createdBy: harness.ownerId,
            createdAt: payload.at,
          } as never)
          .execute();
      } else {
        await harness.db
          .updateTable('moneyOwnerEntries')
          .set({ amount: payload.amount })
          .where('id', '=', entryId)
          .execute();
      }
    }
  };
  return { harness, accountId, now, today, pay, setFee, count, stand };
}

describe('the server’s count', () => {
  test('one fee per day from the day it was set; today waits for its night', async () => {
    const w = await world(8301);
    await w.pay(200_000, 3);
    await w.pay(200_000, 2);
    await w.pay(50_000, 2);
    await w.pay(300_000, 1);
    await w.pay(900_000, 0);
    expect(await w.count()).toStrictEqual([]);
    await w.setFee(QRIS_FEES.regular, 2);
    const fees = await w.count();
    expect(fees.map(({ payload }) => [storeDayOf(payload.at), payload.amount])).toStrictEqual([
      [storeDayOf(w.now - 2 * DAY), 1_400],
      [storeDayOf(w.now - DAY), 2_100],
    ]);
    await w.stand(fees);
    expect(await w.count()).toStrictEqual([]);
  });

  test('a late payment, a cancelled one and a corrected fee put the day right', async () => {
    const w = await world(8302);
    await w.setFee(QRIS_FEES.regular, 5);
    const first = await w.pay(200_000, 1);
    await w.stand(await w.count());
    await w.pay(400_000, 1);
    const late = await w.count();
    expect(late.map((fee) => fee.payload.amount)).toStrictEqual([4_200]);
    expect(late[0]!.entryId).not.toBeNull();
    await w.stand(late);
    await w.harness.db
      .updateTable('moneyEntries')
      .set({ voidedAt: w.now, voidedBy: w.harness.ownerId })
      .where('kind', '=', 'payment_received')
      .where('id', '=', first)
      .execute();
    expect((await w.count()).map((fee) => fee.payload.amount)).toStrictEqual([2_800]);
    // Nothing kept any more: the day goes back to nothing rather than standing wrong.
    await w.setFee({ percent: 0, freeUpTo: 0 }, 5);
    expect((await w.count()).map((fee) => fee.payload.amount)).toStrictEqual([0]);
  });

  test('a new fee leaves the days before it as they were', async () => {
    const w = await world(8303);
    await w.setFee(QRIS_FEES.regular, 5);
    await w.pay(1_000_000, 3);
    await w.pay(1_000_000, 1);
    await w.setFee(QRIS_FEES.micro, 1);
    expect((await w.count()).map((fee) => fee.payload.amount)).toStrictEqual([7_000, 3_000]);
  });

  test('the same fee set again moves its first day, earlier or later', async () => {
    const w = await world(8307);
    await w.pay(200_000, 6);
    await w.pay(300_000, 3);
    await w.setFee(QRIS_FEES.regular, 5);
    await w.stand(await w.count());
    const start = async () => {
      const { rows } = await w.harness.moneyQuery('methodFees', {}, w.harness.ownerId);
      return rows.map((row) => [row['fromDay'], (row['rates'] as unknown[]).length]);
    };
    await w.setFee(QRIS_FEES.regular, 8);
    expect(await start()).toStrictEqual([[storeDayOf(w.now - 8 * DAY), 1]]);
    let fees = await w.count();
    expect(fees.map((fee) => fee.payload.amount)).toStrictEqual([1_400]);
    await w.stand(fees);
    // Later: the days it no longer covers go back to nothing.
    await w.setFee(QRIS_FEES.regular, 2);
    fees = await w.count();
    expect(fees.map((fee) => fee.payload.amount)).toStrictEqual([0, 0]);
    expect(await start()).toStrictEqual([[storeDayOf(w.now - 2 * DAY), 1]]);
  });

  test('a changed fee whose first day moves later leaves the one before in force until then', async () => {
    const w = await world(8308);
    await w.pay(1_000_000, 3);
    await w.setFee(QRIS_FEES.regular, 10);
    await w.setFee(QRIS_FEES.micro, 5);
    expect((await w.count()).map((fee) => fee.payload.amount)).toStrictEqual([3_000]);
    await w.setFee(QRIS_FEES.micro, 1);
    expect((await w.count()).map((fee) => fee.payload.amount)).toStrictEqual([7_000]);
  });

  test('a fee set as far back as the form offers counts from its first day', async () => {
    const w = await world(8307);
    await w.pay(1_000_000, 31);
    await w.setFee(QRIS_FEES.regular, 31);
    // Its first count is the night after.
    const tomorrow = await feesToRecord(
      w.harness.db as never,
      { tenantId: w.harness.tenantId, storeId: w.harness.storeId },
      w.now + DAY,
      new Map(),
    );
    expect(tomorrow.map(({ payload }) => [storeDayOf(payload.at), payload.amount])).toStrictEqual([
      [storeDayOf(w.now - 31 * DAY), 7_000],
    ]);
  });

  test('the same fee set again moves its first day, earlier or later', async () => {
    const w = await world(8308);
    await w.pay(1_000_000, 3);
    await w.pay(1_000_000, 1);
    const days = async () =>
      (await w.count()).map(({ payload }) => [storeDayOf(payload.at), payload.amount]);
    await w.setFee(QRIS_FEES.regular, 0);
    expect(await days()).toStrictEqual([]);
    await w.setFee(QRIS_FEES.regular, 5);
    const both = [
      [storeDayOf(w.now - 3 * DAY), 7_000],
      [storeDayOf(w.now - DAY), 7_000],
    ];
    expect(await days()).toStrictEqual(both);
    await w.stand(await w.count());
    // Later: the day before it goes back to no fee.
    await w.setFee(QRIS_FEES.regular, 2);
    expect(await days()).toStrictEqual([[storeDayOf(w.now - 3 * DAY), 0]]);
    const { rows } = await w.harness.moneyQuery('methodFees', {}, w.harness.ownerId);
    expect(rows).toStrictEqual([
      expect.objectContaining({
        accountId: w.accountId,
        ...QRIS_FEES.regular,
        fromDay: storeDayOf(w.now - 2 * DAY),
      }),
    ]);
  });

  test('what Xendit says it kept is used over the percentage, and without one', async () => {
    const w = await world(8304);
    const xendit = { provider: 'xendit', reference: 'qrpy_1' };
    await w.pay(150_000, 1, xendit);
    await w.pay(150_000, 1);
    const kept = new Map([['qrpy_1', 1_166]]);
    expect((await w.count(kept)).map((fee) => fee.payload.amount)).toStrictEqual([1_166]);
    await w.setFee(QRIS_FEES.regular, 5);
    expect((await w.count(kept)).map((fee) => fee.payload.amount)).toStrictEqual([2_216]);
    // Not said yet: the percentage stands in until it is.
    expect((await w.count()).map((fee) => fee.payload.amount)).toStrictEqual([2_100]);
  });
});

test('only owners set a fee or read it', async () => {
  const w = await world(8305);
  for (const who of [w.harness.managerId, w.harness.cashierId]) {
    await expect(w.setFee(QRIS_FEES.regular, 0, who)).rejects.toBeInstanceOf(DomainError);
    await expect(w.harness.moneyQuery('methodFees', {}, who)).rejects.toBeInstanceOf(DomainError);
  }
});

test('a device may not record a day’s fee', async () => {
  const w = await world(8306);
  const op = {
    entityId: 'x',
    tenantId: w.harness.tenantId,
    storeId: w.harness.storeId,
    payload: { account: `account:${w.accountId}`, at: w.today - 1, amount: 1_000 },
  } as never;
  const judged = (bySystem: boolean, over: object = {}) =>
    bankFeeRecordedRule(
      { ...(op as object), ...over } as never,
      {
        db: w.harness.db,
        bySystem,
      } as never,
    );
  await expect(judged(false)).rejects.toSatisfy(
    (error) => refusalKeyOf(error) === 'money.refusal.onlyByServer',
  );
  await judged(true);
  await w.stand([
    { entryId: null, payload: { account: `account:${w.accountId}`, at: w.today - 1, amount: 1 } },
  ]);
  // The day already has its one record.
  await expect(judged(true)).rejects.toSatisfy(
    (error) => refusalKeyOf(error) === 'money.refusal.alreadyRecorded',
  );
});
