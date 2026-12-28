// A deposit an owner found missing from the statement (Cek catatan bank) is settled by an owner only,
// once: a kasbon for whoever deposited it (its money, its record in Gaji and the note naming the
// deposit, one unit), or the store's loss. A modified app pushing either for someone else, another
// amount, or twice is refused. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch, UNIT_REFUSED_REASON } from '../../../src/oplog/pipeline.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { grantRole, provenIdentity, seedDevice, seedUser, seedWorld } from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;

const NOW = 1_726_100_000_000;

function forTenantOn(handle: Kysely<DB>): ForTenant {
  return <T>(tenantId: string, fn: (tdb: TenantDb) => Promise<T>) =>
    handle.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE bolusi_app`.execute(trx);
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      return fn(trx);
    });
}

beforeEach(async () => {
  const handle = await createTestDatabase(
    {
      maintenanceUri: inject('pgMaintenanceUri'),
      baseUri: inject('pgBaseUri'),
      owner: inject('pgOwner'),
    },
    expect.getState().testPath,
  );
  db = handle.db;
  closeDb = handle.close;
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
});

const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000e${n.toString(16).padStart(4, '0')}`;

const MANAGER_ROLE_PERMISSIONS = [
  'money.read',
  'money.check_payments',
  'money.move_cash',
  'pay.advances',
  'pay.read',
  'pay.own',
];

/** Another person's own phone at the store, with the permissions given. */
async function person(world: ChainWorld, seed: number, roleId: string, permissionIds: string[]) {
  const own = makeWorld(seed, serverCryptoPort);
  const them: ChainWorld = { ...own, tenantId: world.tenantId, storeId: world.storeId };
  const chain = new ChainBuilder(them, serverCryptoPort, NOW - 600_000);
  await seedUser(db, world.tenantId, them.userId);
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: them.userId,
    roleId,
    roleName: roleId,
    permissionIds,
  });
  await seedDevice(db, them, { lastSeq: 1, lastHash: chain.genesis().hash });
  await db
    .updateTable('devices')
    .set({ personalUserId: them.userId })
    .where('id', '=', them.deviceId)
    .execute();
  return { userId: them.userId, push: (specs: OpSpec[]) => push(them, chain, specs) };
}

/** Each push is one command's ops: one stamp for all of them (core module/op-units.ts). */
let stamp = NOW - 500_000;

async function push(world: ChainWorld, builder: ChainBuilder, specs: OpSpec[]) {
  stamp += 1_000;
  const deps = resolveDeps({ forTenant: forTenantOn(db), now: () => NOW });
  const pipeline: OplogPipelineDeps = {
    forTenant: deps.forTenant,
    crypto: deps.serverCrypto,
    now: deps.now,
    newId: deps.newOpLogId,
    registry: deps.opRegistry,
    projections: deps.projections,
  };
  const ops = specs.map((spec) => builder.append({ timestamp: stamp, ...spec }));
  return (await processPushBatch(pipeline, await provenIdentity(db, world), ops)).results;
}

const money = (type: string, n: number, payload: object, schemaVersion = 1): OpSpec => ({
  type,
  entityType: 'money_entry',
  entityId: id(n),
  schemaVersion,
  payload: payload as Record<string, unknown>,
});

const BANK = `account:${id(0x70)}`;
const DEPOSIT = 0x71;

const accepted = expect.objectContaining({ status: 'accepted' });
const rejected = (reason: string) => expect.objectContaining({ status: 'rejected', reason });
/** Refused because the rest of its unit was, for `reason` (core module/op-units.ts). */
const withIt = (reason: string) => rejected(`${UNIT_REFUSED_REASON}: ${reason}`);
/**
 * A "Jadikan kasbon" unit refused for `reason`: said on its first op; the others, judged again
 * without the money that was refused, are refused too.
 */
const kasbonRefused = (reason: string) => [
  withIt(reason),
  expect.objectContaining({ status: 'rejected' }),
  expect.objectContaining({ status: 'rejected' }),
];

/**
 * The owner's PC; a cashier who deposits 300.000 into the store's bank account on their phone; the
 * owner flags it missing. And a Manajer given Cek catatan bank and kasbon, who is no owner.
 */
async function missingDeposit(seed: number) {
  const world = makeWorld(seed, serverCryptoPort);
  const builder = new ChainBuilder(world, serverCryptoPort, NOW - 600_000);
  await seedWorld(db, world, { lastSeq: 1, lastHash: builder.genesis().hash });
  const owner = (specs: OpSpec[]) => push(world, builder, specs);
  const cashier = await person(world, seed + 100, id(0x1f0), [
    'money.read',
    'money.move_cash',
    'pay.own',
  ]);
  const manager = await person(world, seed + 200, id(0x1f1), MANAGER_ROLE_PERMISSIONS);
  expect(
    await owner([
      {
        type: 'money.account_saved',
        entityType: 'money_account',
        entityId: id(0x70),
        payload: { kind: 'transfer', name: 'BRI toko', active: true },
      },
      money(
        'money.cash_moved',
        0x6f,
        {
          kind: 'float',
          amount: 1_000_000,
          reason: 'Modal',
          account: null,
          category: null,
          receipt: null,
        },
        3,
      ),
    ]),
  ).toEqual([accepted, accepted]);
  expect(
    await cashier.push([
      money(
        'money.cash_moved',
        DEPOSIT,
        {
          kind: 'deposit',
          amount: 300_000,
          reason: 'Setor',
          account: BANK,
          category: null,
          receipt: null,
        },
        3,
      ),
    ]),
  ).toEqual([accepted]);
  expect(await owner([money('money.payment_checked', DEPOSIT, { outcome: 'missing' })])).toEqual([
    accepted,
  ]);
  return { owner, cashier, manager };
}

const loss = (n: number, amount = 300_000) =>
  money('money.deposit_loss_recorded', n, {
    deposit: id(DEPOSIT),
    amount,
    account: BANK,
    reason: 'Hilang',
  });

/** "Jadikan kasbon" as the app records it: the kasbon's money, its record, the deposit named. */
const kasbon = (n: number, userId: string, amount = 300_000): OpSpec[] => [
  money('money.kasbon_granted', n, { amount, account: BANK }, 2),
  {
    type: 'pay.advance_granted',
    entityType: 'pay_advance',
    entityId: id(n),
    schemaVersion: 2,
    payload: { userId, amount, account: BANK, reason: 'Setoran hilang', installment: amount },
  },
  money('money.deposit_kasbon_recorded', n, { deposit: id(DEPOSIT) }),
];

test('a missing deposit becomes a kasbon for whoever deposited it, whole and once', async () => {
  const { owner, cashier, manager } = await missingDeposit(7401);
  // For someone else, or another amount: the whole unit is refused, its money too.
  expect(await owner(kasbon(0x80, manager.userId))).toEqual(
    kasbonRefused('money.refusal.notDepositor'),
  );
  expect(await owner(kasbon(0x81, cashier.userId, 200_000))).toEqual(
    kasbonRefused('money.refusal.depositMismatch'),
  );
  // A Manajer given both permissions is still no owner.
  expect(await manager.push(kasbon(0x82, cashier.userId))).toEqual(
    kasbonRefused('money.refusal.depositOwnersOnly'),
  );
  expect(await owner(kasbon(0x83, cashier.userId))).toEqual([accepted, accepted, accepted]);
  // Settled: neither again, nor as a loss, nor found after all while the kasbon stands.
  expect(await owner(kasbon(0x84, cashier.userId))).toEqual(
    kasbonRefused('money.refusal.depositSettled'),
  );
  expect(await owner([loss(0x85)])).toEqual([rejected('money.refusal.depositSettled')]);
  expect(await owner([money('money.payment_checked', DEPOSIT, { outcome: 'matched' })])).toEqual([
    rejected('money.refusal.depositSettled'),
  ]);
});

test('money that never arrived is still owed by someone who no longer works here', async () => {
  const { owner, cashier, manager } = await missingDeposit(7404);
  await db.deleteFrom('userRoles').where('userId', '=', cashier.userId).execute();
  await db.deleteFrom('userRoles').where('userId', '=', manager.userId).execute();
  // Only theirs, and only what is missing: no other kasbon for someone gone.
  expect(await owner(kasbon(0xb0, manager.userId))).toEqual(kasbonRefused('pay.refusal.notStaff'));
  expect(await owner(kasbon(0xb1, cashier.userId, 200_000))).not.toContainEqual(accepted);
  expect(await owner(kasbon(0xb2, cashier.userId))).toEqual([accepted, accepted, accepted]);
});

test('a missing deposit written off as a loss, by an owner only, closes it', async () => {
  const { owner, manager } = await missingDeposit(7402);
  expect(await manager.push([loss(0x90)])).toEqual([rejected('money.refusal.depositOwnersOnly')]);
  expect(await owner([loss(0x91, 300_001)])).toEqual([rejected('money.refusal.depositMismatch')]);
  expect(await owner([loss(0x92)])).toEqual([accepted]);
  expect(await owner([loss(0x93)])).toEqual([rejected('money.refusal.depositSettled')]);
  // The bank's book is back where it was before the deposit; the loss is the store's expense.
  const lines = await db
    .selectFrom('moneyLines')
    .select(['account', 'debit', 'credit'])
    .where('entryId', '=', id(0x92))
    .orderBy('id')
    .execute();
  expect(lines.map((line) => [line.account, Number(line.debit), Number(line.credit)])).toEqual([
    ['expense', 300_000, 0],
    [BANK, 0, 300_000],
  ]);
});

test('cash handed to the owner is answered by an owner only, never their own, and settled off what they took', async () => {
  const { owner, cashier, manager } = await missingDeposit(7403);
  const HANDED = 0xa0;
  const handed = (n: number) =>
    money(
      'money.cash_moved',
      n,
      {
        kind: 'withdrawal',
        amount: 250_000,
        reason: 'Untuk pemilik',
        account: null,
        category: null,
        receipt: null,
      },
      3,
    );
  const answer = (n: number, outcome: string | null) =>
    money('money.payment_checked', n, { outcome });
  expect(await cashier.push([handed(HANDED)])).toEqual([accepted]);
  // A Manajer given Cek catatan bank received nothing, and an owner does not confirm their own.
  expect(await manager.push([answer(HANDED, 'matched')])).toEqual([
    rejected('money.refusal.depositOwnersOnly'),
  ]);
  expect(await owner([handed(0xa1)])).toEqual([accepted]);
  expect(await owner([answer(0xa1, 'matched')])).toEqual([rejected('money.refusal.ownEntry')]);

  const off = (n: number, account: string) =>
    money(
      'money.deposit_loss_recorded',
      n,
      { deposit: id(HANDED), amount: 250_000, account, reason: 'Hilang' },
      2,
    );
  expect(await owner([off(0xa2, 'owner_draw')])).toEqual([
    rejected('money.refusal.depositNotMissing'),
  ]);
  expect(await owner([answer(HANDED, 'missing')])).toEqual([accepted]);
  expect(await manager.push([off(0xa3, 'owner_draw')])).toEqual([
    rejected('money.refusal.depositOwnersOnly'),
  ]);
  // The drawer already gave it: it comes off what the owner took, whole, and once.
  expect(await owner([off(0xa4, 'cash')])).toEqual([rejected('money.refusal.depositMismatch')]);
  const kasbonOf = (n: number): OpSpec[] => [
    money('money.kasbon_granted', n, { amount: 250_000, account: 'owner_draw' }, 4),
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      entityId: id(n),
      schemaVersion: 5,
      payload: {
        userId: cashier.userId,
        amount: 250_000,
        account: 'owner_draw',
        reason: 'Uang tidak sampai',
        installment: 250_000,
      },
    },
    money('money.deposit_kasbon_recorded', n, { deposit: id(HANDED) }),
  ];
  expect(await manager.push(kasbonOf(0xa5))).not.toContainEqual(accepted);
  expect(await owner(kasbonOf(0xa6))).toEqual([accepted, accepted, accepted]);
  expect(await owner([off(0xa7, 'owner_draw')])).toEqual([
    rejected('money.refusal.depositSettled'),
  ]);
  const { net } = await db
    .selectFrom('moneyLines')
    .select(sql<string>`SUM(debit - credit)`.as('net'))
    .where('account', '=', 'owner_draw')
    .where('entryId', 'in', [id(HANDED), id(0xa6)])
    .executeTakeFirstOrThrow();
  const inOwners = await db
    .selectFrom('moneyOwnerLines')
    .select(sql<string>`COALESCE(SUM(debit - credit), 0)`.as('net'))
    .where('account', '=', 'owner_draw')
    .where('entryId', '=', id(0xa6))
    .executeTakeFirstOrThrow();
  expect(Number(net) + Number(inOwners.net)).toBe(0);
});
