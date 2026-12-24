// "Biaya bank" over the real app and PostgreSQL (money/bank-fees.ts): a night's run records what the
// bank and Xendit kept into the owners' book, once; only changed days are written again.
import { MONEY_OP } from '@bolusi/modules/money';
import { storeDayBounds } from '@bolusi/schemas';
import { afterEach, expect, test } from 'vitest';

import { uuidv7 } from '../../src/uuidv7.js';
import { FakeXendit, makeQrisWorld, qrisCalls, type World } from '../helpers/qris-world.js';

const DAY = 86_400_000;
let world: World | undefined;
const { call, connect, chargeBody, callback } = qrisCalls(() => world!);

afterEach(async () => {
  await world?.h.close();
  world = undefined;
});

const feesOf = async (w: World) =>
  (
    await w.h.idb.db
      .selectFrom('moneyOwnerEntries')
      .select(['kind', 'account', 'amount', 'createdAt'])
      .execute()
  ).map((row) => ({ ...row, amount: Number(row.amount), createdAt: Number(row.createdAt) }));
const linesOf = async (w: World) =>
  (
    await w.h.idb.db
      .selectFrom('moneyOwnerLines')
      .select(['account', 'debit', 'credit'])
      .orderBy('account')
      .execute()
  ).map((row) => [row.account, Number(row.debit), Number(row.credit)]);
const written = async (w: World) =>
  (
    await w.h.idb.db
      .selectFrom('operations')
      .select('deviceId')
      .where('type', '=', MONEY_OP.bankFeeRecorded)
      .execute()
  ).map((op) => op.deviceId);

async function setRate(w: World): Promise<void> {
  await w.h.idb.db
    .insertInto('moneyFeeRates')
    .values({
      id: uuidv7(w.h.clock.now()),
      tenantId: w.tenantId,
      storeId: w.storeId,
      accountId: w.accountId,
      percent: 70,
      freeUpTo: '100000',
      fromDay: '2020-01-01',
      setBy: w.ownerId,
      setAt: String(w.h.clock.now()),
    })
    .execute();
}

async function paid(w: World, amount: number): Promise<string> {
  const id = uuidv7(w.h.clock.now() + amount);
  await w.h.idb.db
    .insertInto('moneyEntries')
    .values({
      id,
      tenantId: w.tenantId,
      storeId: w.storeId,
      kind: 'payment_received',
      account: `account:${w.accountId}`,
      amount: String(amount),
      createdBy: w.cashierId,
      createdAt: String(w.h.clock.now()),
    })
    .execute();
  return id;
}

test('a night records each day’s fee once, as the system, and only a changed day again', async () => {
  const w = (world = await makeQrisWorld({ xendit: new FakeXendit() }));
  await setRate(w);
  await paid(w, 200_000);
  const day = storeDayBounds(w.h.clock.now());
  // Its own day is not over yet.
  await w.h.recordBankFees(w.tenantId);
  expect(await feesOf(w)).toStrictEqual([]);

  w.h.clock.advance(DAY);
  await w.h.recordBankFees(w.tenantId);
  await w.h.recordBankFees(w.tenantId);
  const account = `account:${w.accountId}`;
  expect(await feesOf(w)).toStrictEqual([
    { kind: 'bank_fee', account, amount: 1_400, createdAt: day.end - 1 },
  ]);
  expect(await linesOf(w)).toStrictEqual([
    [account, 0, 1_400],
    ['bank_fees', 1_400, 0],
  ]);
  expect(await written(w)).toStrictEqual([w.systemDeviceId]);

  await w.h.idb.db
    .updateTable('moneyEntries')
    .set({ voidedAt: String(w.h.clock.now()), voidedBy: w.ownerId })
    .execute();
  w.h.clock.advance(DAY);
  await w.h.recordBankFees(w.tenantId);
  expect((await feesOf(w)).map((fee) => fee.amount)).toStrictEqual([0]);
  expect(await linesOf(w)).toStrictEqual([]);
  expect(await written(w)).toHaveLength(2);
});

test('a Xendit payment takes the fee Xendit kept, once it says so', async () => {
  const w = (world = await makeQrisWorld({ xendit: new FakeXendit() }));
  expect((await connect()).status).toBe(200);
  const body = chargeBody();
  expect((await call('POST', '/v1/money/qris/charges', { body })).status).toBe(200);
  w.xendit.pay('qr_1', undefined, w.h.clock.now());
  expect((await callback(body.id, 'qr_1')).status).toBe(200);
  w.h.clock.advance(DAY);
  // Not said yet, and no percentage set: nothing to record.
  await w.h.recordBankFees(w.tenantId);
  expect(await feesOf(w)).toStrictEqual([]);
  // The key may not read them: passed over, not failed.
  w.xendit.feesRefused = true;
  await w.h.recordBankFees(w.tenantId);
  w.xendit.feesRefused = false;
  w.xendit.fees.set('qrpy_qr_1', 1_166);
  await w.h.recordBankFees(w.tenantId);
  expect((await feesOf(w)).map((fee) => fee.amount)).toStrictEqual([1_166]);
});
