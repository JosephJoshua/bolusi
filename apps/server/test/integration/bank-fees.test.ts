// "Biaya bank" over the real app and PostgreSQL (money/bank-fees.ts): a night's run records what the
// bank kept into the owners' book, once; only changed days are written again.
import { base64ToBytes } from '@bolusi/core';
import { MONEY_OP } from '@bolusi/modules/money';
import { storeDayBounds } from '@bolusi/schemas';
import { afterEach, expect, test } from 'vitest';

import { serverCryptoPort } from '../../src/oplog/crypto.js';
import { uuidv7 } from '../../src/uuidv7.js';
import {
  makeIdentityHarness,
  provision,
  seedUser,
  type IdentityHarness,
} from '../helpers/identity-app.js';

const DAY = 86_400_000;

/** A business with a store, its counter and one QRIS method, whose server can sign as the system. */
interface World {
  readonly h: IdentityHarness;
  readonly tenantId: string;
  readonly storeId: string;
  readonly ownerId: string;
  readonly cashierId: string;
  readonly systemDeviceId: string;
  readonly accountId: string;
}

async function makeWorld(): Promise<World> {
  let systemKey: Uint8Array | null = null;
  const h = await makeIdentityHarness({
    deps: () => ({
      systemKeyStore: {
        getSystemSigner: () =>
          systemKey === null ? undefined : (hash) => serverCryptoPort.sign(hash, systemKey!),
      },
    }),
  });
  const p = await provision(h, {
    tenantName: 'Bolusi',
    storeNames: ['Toko Utama'],
    ownerName: 'Owner',
    ownerLogin: 'owner@bolusi.test',
  });
  systemKey = base64ToBytes(p.systemDevicePrivateKeyB64);
  const [storeId] = p.storeIds as [string];
  const cashierId = await seedUser(h, {
    tenantId: p.tenantId,
    name: 'Kasir',
    storeIds: [storeId],
    roleKeys: ['cashier'],
  });
  const accountId = uuidv7(h.clock.now());
  const at = BigInt(h.clock.now());
  await h.idb.db
    .insertInto('moneyAccounts')
    .values({
      id: accountId,
      tenantId: p.tenantId,
      storeId,
      kind: 'qris',
      name: 'QRIS Toko',
      active: 1,
      storeIdsJson: null,
      createdAt: at,
      updatedBy: p.ownerUserId,
      updatedAt: at,
    })
    .execute();
  return {
    h,
    tenantId: p.tenantId,
    storeId,
    ownerId: p.ownerUserId,
    cashierId,
    systemDeviceId: p.systemDeviceId,
    accountId,
  };
}

let world: World | undefined;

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
  const w = (world = await makeWorld());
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
