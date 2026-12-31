// `money:changed_after_count` (01 §8.2 Rule 2): a change to a drawer that reaches the server after a
// count it predates moves what that count showed, so the server flags it for the owner. A change
// dated after the count, or to a bank account, flags nothing. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_CONFLICT_KEY } from '@bolusi/modules/money';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { MAX_PUSH_OPS, type SignedOperation } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import {
  processPushBatch,
  UNIT_INCOMPLETE_REASON,
  UNIT_REFUSED_REASON,
} from '../../../src/oplog/pipeline.js';
import type { SystemSigner } from '../../../src/oplog/system-op.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { buildConflictDetection } from '../../../src/sync/conflict-wiring.js';
import { grantRole, provenIdentity, seedDevice, seedUser, seedWorld } from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;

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

const T0 = 1_726_000_100_000;
const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000d${n.toString(16).padStart(4, '0')}`;

/** A counter PC and a phone of one store, and the tenant's system device that records conflicts. */
async function store(seed: number) {
  const pc = makeWorld(seed, serverCryptoPort);
  const pcChain = new ChainBuilder(pc, serverCryptoPort, T0);
  await seedWorld(db, pc, { lastSeq: 1, lastHash: pcChain.genesis().hash });
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: pc.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  const phone: ChainWorld = { ...makeWorld(seed + 100, serverCryptoPort), ...same(pc) };
  const phoneChain = new ChainBuilder(phone, serverCryptoPort, T0);
  await seedDevice(db, phone, { lastSeq: 1, lastHash: phoneChain.genesis().hash });
  // The owner's own phone: their voids there need no approval PIN.
  await db
    .updateTable('devices')
    .set({ personalUserId: pc.userId })
    .where('id', '=', phone.deviceId)
    .execute();
  const system: ChainWorld = { ...makeWorld(seed + 500, serverCryptoPort), ...same(pc) };
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: pc.tenantId, deviceId: system.deviceId })
    .execute();
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', pc.userId).execute();
  const sign: SystemSigner = (hash) => serverCryptoPort.sign(hash, system.secretKey);
  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => T0 + 3_600_000 });
  const deps: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
    detectConflicts: buildConflictDetection({
      modules: SERVER_MODULES,
      keyStore: { getSystemSigner: () => sign },
      crypto: serverCryptoPort,
      now: base.now,
      newId: base.newOpLogId,
    }),
  };
  const answer = async (world: ChainWorld, chain: ChainBuilder, specs: OpSpec[]) => {
    const ops = specs.map((spec) => chain.append(spec));
    return (await processPushBatch(deps, await provenIdentity(db, world), ops)).results;
  };
  const push = async (world: ChainWorld, chain: ChainBuilder, specs: OpSpec[]) => {
    const results = await answer(world, chain, specs);
    expect(results).toEqual(specs.map(() => expect.objectContaining({ status: 'accepted' })));
  };
  return {
    /** Who photographs a nota on the PC, and on the phone. */
    pcUser: { userId: pc.userId, deviceId: pc.deviceId },
    phoneUser: { userId: phone.userId, deviceId: phone.deviceId },
    /** A second cash drawer, as an owner set it up (a decision, so seeded here). */
    drawer: (accountId: string) =>
      db
        .insertInto('moneyAccounts')
        .values({
          id: accountId,
          tenantId: pc.tenantId,
          storeId: pc.storeId,
          kind: 'drawer',
          name: 'Laci belakang',
          active: 1,
          storeIdsJson: null,
          roleIdsJson: '[]',
          createdAt: BigInt(T0),
          updatedBy: pc.userId,
          updatedAt: BigInt(T0),
        })
        .execute(),
    /** Someone who works at the store, so may be given a kasbon, or do what `permissionIds` allow. */
    staff: async (userId: string, permissionIds: string[] = ['pay.own']) => {
      await seedUser(db, pc.tenantId, userId);
      await grantRole(db, {
        tenantId: pc.tenantId,
        userId,
        roleId: id(2),
        roleName: 'technician',
        permissionIds,
      });
    },
    /** A card machine's settlement, its slip photographed on the PC. */
    settled: (
      n: number,
      at: number,
      { receipt, ...slip }: { receipt: object; account: string; amount: number },
    ) =>
      money('money.card_settled', n, at, {
        ...slip,
        receipt: { ...receipt, userId: pc.userId, deviceId: pc.deviceId },
      }),
    pushPc: (specs: OpSpec[]) => push(pc, pcChain, specs),
    pushPhone: (specs: OpSpec[]) => push(phone, phoneChain, specs),
    /** The phone has pulled everything the server holds. */
    phonePulls: () =>
      db
        .updateTable('devices')
        .set((eb) => ({
          lastPullCursor: eb.selectFrom('operations').select(sql<bigint>`MAX(server_seq)`.as('at')),
        }))
        .where('id', '=', phone.deviceId)
        .execute(),
    /** The phone's push, answered op by op, whatever the server said. */
    answerPhone: (specs: OpSpec[]) => answer(phone, phoneChain, specs),
    /** Signs the phone's next ops without pushing them, to push in batches of the test's own. */
    signPhone: (specs: OpSpec[]) => specs.map((spec) => phoneChain.append(spec)),
    /** A store cost from the phone, paying an outside repair the server has no record of. */
    unmatchedCost: (n: number, at: number): OpSpec => ({
      ...money('money.cash_moved', n, at, {
        kind: 'expense',
        amount: 40_000,
        reason: 'Servis luar',
        account: null,
        category: null,
        receipt: {
          mediaId: id(n + 1),
          sha256: n.toString(16).padStart(64, 'c'),
          mime: 'image/jpeg',
          type: 'image',
          sizeBytes: 7,
          capturedAt: at,
          location: null,
          userId: phone.userId,
          deviceId: phone.deviceId,
        },
        shippingOfReturn: null,
        outsideJob: id(n + 2),
      }),
      schemaVersion: 5,
    }),
    pushSigned: async (ops: SignedOperation[]) =>
      (await processPushBatch(deps, await provenIdentity(db, phone), ops)).results,
  };
}

function same(world: ChainWorld) {
  return { tenantId: world.tenantId, storeId: world.storeId, userId: world.userId };
}

const money = (type: string, n: number, timestamp: number, payload: object): OpSpec => ({
  type,
  entityType: 'money_entry',
  entityId: id(n),
  timestamp,
  payload: payload as Record<string, unknown>,
});

/** A count as an app of today signs it (v3): with a note, so it is never a check left open. */
const counted = (n: number, at: number, payload: object): OpSpec => ({
  ...money('money.cash_counted', n, at, {
    note: 'Dihitung',
    firstCounted: null,
    checkedCount: null,
    ...payload,
  }),
  schemaVersion: 3,
});
const count = (n: number, at: number) => counted(n, at, { counted: 100_000 });
const cashOut = (n: number, at: number): OpSpec => ({
  ...money('money.cash_moved', n, at, {
    kind: 'withdrawal',
    amount: 40_000,
    reason: 'Beli galon',
    account: null,
    category: null,
    receipt: null,
  }),
  schemaVersion: 3,
});

/** A store cost, its nota photographed on the counter PC by who records it. */
const cost =
  (s: Awaited<ReturnType<typeof store>>, userId: string) =>
  (n: number, at: number, amount: number): OpSpec => ({
    ...cashOut(n, at),
    payload: {
      ...cashOut(n, at).payload,
      kind: 'expense',
      amount,
      receipt: {
        mediaId: id(n + 0x1000),
        sha256: n.toString(16).padStart(64, 'c'),
        mime: 'image/jpeg',
        type: 'image',
        sizeBytes: 100,
        capturedAt: at,
        location: null,
        userId,
        deviceId: s.pcUser.deviceId,
      },
    },
    userId,
  });

async function flagged(): Promise<string[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['entityId', 'conflictKey', 'severity'])
    .where('conflictKey', '=', MONEY_CONFLICT_KEY.beforeCount)
    .execute();
  expect(rows.every((row) => row.severity === 'significant')).toBe(true);
  return rows.map((row) => row.entityId);
}

test('a cash out dated before a count it reached the server after is flagged for the owner', async () => {
  const s = await store(7101);
  await s.pushPc([count(0x10, T0 + 600_000)]);
  // The phone's clock says it happened ten minutes before the count; it arrives after it.
  await s.pushPhone([cashOut(0x11, T0 + 1_000)]);
  expect(await flagged()).toEqual([id(0x11)]);
});

test('the count it changed is what its flag says, though it also pays an unknown outside repair', async () => {
  const s = await store(7105);
  await s.pushPc([count(0x50, T0 + 600_000)]);
  await s.pushPhone([s.unmatchedCost(0x51, T0 + 1_000), s.unmatchedCost(0x61, T0 + 700_000)]);
  const rows = await db.selectFrom('conflicts').select(['entityId', 'conflictKey']).execute();
  expect(new Map(rows.map((row) => [row.entityId, row.conflictKey]))).toEqual(
    new Map([
      [id(0x51), MONEY_CONFLICT_KEY.beforeCount],
      [id(0x61), MONEY_CONFLICT_KEY.outsideJobMissing],
    ]),
  );
});

test('one made after the count, or one that came in before it, is not', async () => {
  const s = await store(7102);
  await s.pushPhone([cashOut(0x20, T0 + 1_000)]);
  await s.pushPc([count(0x21, T0 + 600_000)]);
  await s.pushPhone([cashOut(0x22, T0 + 700_000)]);
  expect(await flagged()).toEqual([]);
});

test('a cash move voided before it synced moves no count, so it is not flagged', async () => {
  const s = await store(7104);
  await s.pushPc([count(0x40, T0 + 600_000)]);
  await s.pushPhone([
    cashOut(0x41, T0 + 1_000),
    money('money.cash_move_voided', 0x41, T0 + 2_000, { reason: 'Salah ketik' }),
  ]);
  expect(await flagged()).toEqual([]);
});

test('a count of one drawer is moved only by late changes to that drawer', async () => {
  const s = await store(7103);
  const back = `account:${id(0x30)}`;
  await s.drawer(id(0x30));
  await s.pushPc([counted(0x31, T0 + 600_000, { counted: 0, drawer: back })]);
  // Both dated before that count and arriving after it: only the one from that drawer moved it.
  await s.pushPhone([
    cashOut(0x32, T0 + 1_000),
    { ...cashOut(0x33, T0 + 2_000), payload: { ...cashOut(0, 0).payload, drawer: back } },
  ]);
  expect(await flagged()).toEqual([id(0x33)]);
});

test('a kasbon given from the drawer, dated before a count it reached the server after, is flagged', async () => {
  const s = await store(7105);
  const staff = id(0x50);
  await s.staff(staff);
  await s.pushPc([count(0x51, T0 + 600_000)]);
  await s.pushPhone([
    {
      ...money('money.kasbon_granted', 0x52, T0 + 1_000, { amount: 40_000, account: 'cash' }),
      schemaVersion: 2,
    },
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      entityId: id(0x52),
      timestamp: T0 + 1_000,
      schemaVersion: 2,
      payload: {
        userId: staff,
        amount: 40_000,
        account: 'cash',
        reason: 'Sekolah',
        installment: 10_000,
      },
    },
  ]);
  expect(await flagged()).toEqual([id(0x52)]);
});

// Units (core module/op-units.ts): the money a kasbon or a supplier payment moves stands only with
// its record, so the server takes the two whole or refuses both, never one of them.
async function entries(): Promise<string[]> {
  const rows = await db.selectFrom('moneyEntries').select('id').orderBy('id').execute();
  return rows.map((row) => row.id);
}

const statuses = (results: readonly { readonly status: string }[]) =>
  results.map((result) => result.status);

test('kasbon money with its kasbon is taken; money pushed alone is refused, and so is its cancel', async () => {
  const s = await store(7106);
  const staff = id(0x60);
  await s.staff(staff);
  const grant = (n: number): OpSpec => ({
    type: 'pay.advance_granted',
    entityType: 'pay_advance',
    entityId: id(n),
    timestamp: T0 + 1_000,
    schemaVersion: 2,
    payload: {
      userId: staff,
      amount: 40_000,
      account: 'cash',
      reason: 'Sekolah',
      installment: 10_000,
    },
  });
  const kasbon = (n: number): OpSpec => ({
    ...money('money.kasbon_granted', n, T0 + 1_000, { amount: 40_000, account: 'cash' }),
    schemaVersion: 2,
  });
  const cancel = (n: number): OpSpec => ({
    ...money('money.kasbon_granted_voided', n, T0 + 2_000, { reason: 'Salah catat' }),
    schemaVersion: 2,
  });
  const answers = await s.answerPhone([
    kasbon(0x61),
    grant(0x61),
    kasbon(0x62),
    cashOut(0x63, T0 + 1_500),
    kasbon(0x64),
    grant(0x64),
  ]);
  expect(statuses(answers)).toEqual([
    'accepted',
    'accepted',
    'rejected',
    'accepted',
    'accepted',
    'accepted',
  ]);
  expect(answers[2]).toMatchObject({ code: 'RULE_VIOLATED', reason: UNIT_INCOMPLETE_REASON });
  expect(await entries()).toEqual([id(0x61), id(0x63), id(0x64)]);
  const cancels = await s.answerPhone([
    cancel(0x61),
    {
      type: 'pay.advance_voided',
      entityType: 'pay_advance',
      entityId: id(0x61),
      timestamp: T0 + 2_000,
      schemaVersion: 2,
      payload: { reason: 'Salah catat' },
    },
    cashOut(0x65, T0 + 2_500),
    cancel(0x64),
  ]);
  // The second kasbon's cancel came without its record: refused, while the first went in with its.
  expect(statuses(cancels)).toEqual(['accepted', 'accepted', 'accepted', 'rejected']);
  expect(cancels[3]).toMatchObject({ reason: UNIT_INCOMPLETE_REASON });
});

test('a kasbon and its cancel pushed together are two units: a refused cancel leaves the kasbon', async () => {
  const s = await store(7110);
  const staff = id(0xa0);
  await s.staff(staff);
  const answers = await s.answerPhone([
    {
      ...money('money.kasbon_granted', 0xa1, T0 + 1_000, { amount: 40_000, account: 'cash' }),
      schemaVersion: 2,
    },
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      entityId: id(0xa1),
      timestamp: T0 + 1_000,
      schemaVersion: 2,
      payload: {
        userId: staff,
        amount: 40_000,
        account: 'cash',
        reason: 'Sekolah',
        installment: 10_000,
      },
    },
    // A later command (its own stamp), with no reason: its schema refuses both of its ops.
    {
      ...money('money.kasbon_granted_voided', 0xa1, T0 + 2_000, { reason: '' }),
      schemaVersion: 2,
    },
    {
      type: 'pay.advance_voided',
      entityType: 'pay_advance',
      entityId: id(0xa1),
      timestamp: T0 + 2_000,
      schemaVersion: 2,
      payload: { reason: '' },
    },
  ]);
  expect(statuses(answers)).toEqual(['accepted', 'accepted', 'rejected', 'rejected']);
  expect(await entries()).toEqual([id(0xa1)]);
});

test('supplier money pushed without its supplier payment is refused, and moves nothing', async () => {
  const s = await store(7107);
  const answers = await s.answerPhone([
    {
      ...money('money.supplier_paid', 0x70, T0 + 1_000, { amount: 250_000, account: 'cash' }),
      schemaVersion: 2,
    },
  ]);
  expect(answers).toEqual([
    expect.objectContaining({ status: 'rejected', reason: UNIT_INCOMPLETE_REASON }),
  ]);
  expect(await entries()).toEqual([]);
});

test('kasbon money whose kasbon is refused is refused with it, and the drawer is untouched', async () => {
  const s = await store(7108);
  // Nobody works here under this id, so the kasbon's rule refuses it after its money was judged.
  const stranger = id(0x80);
  const answers = await s.answerPhone([
    {
      ...money('money.kasbon_granted', 0x81, T0 + 1_000, { amount: 40_000, account: 'cash' }),
      schemaVersion: 2,
    },
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      entityId: id(0x81),
      timestamp: T0 + 1_000,
      schemaVersion: 2,
      payload: {
        userId: stranger,
        amount: 40_000,
        account: 'cash',
        reason: 'Sekolah',
        installment: 10_000,
      },
    },
    // A cash out after the unit, in the same push, still goes in on its own.
    cashOut(0x82, T0 + 3_000),
  ]);
  expect(statuses(answers)).toEqual(['rejected', 'rejected', 'accepted']);
  expect(answers[0]).toMatchObject({ code: 'RULE_VIOLATED' });
  expect((answers[0] as { reason: string }).reason).toContain(UNIT_REFUSED_REASON);
  expect(await entries()).toEqual([id(0x82)]);
  // Both refusals spent their chain positions: the phone's next op links on and is taken.
  expect(statuses(await s.answerPhone([cashOut(0x83, T0 + 4_000)]))).toEqual(['accepted']);
});

test('a full push that ends inside a unit sends it again whole in the next push', async () => {
  const s = await store(7109);
  const staff = id(0x90);
  await s.staff(staff);
  const counts = Array.from({ length: MAX_PUSH_OPS - 1 }, (_, n) =>
    counted(0x1000 + n, T0 + 1_000 + n, { counted: 0 }),
  );
  const ops = s.signPhone([
    ...counts,
    {
      ...money('money.kasbon_granted', 0x91, T0 + 5_000, { amount: 40_000, account: 'cash' }),
      schemaVersion: 2,
    },
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      entityId: id(0x91),
      timestamp: T0 + 5_000,
      schemaVersion: 2,
      payload: {
        userId: staff,
        amount: 40_000,
        account: 'cash',
        reason: 'Sekolah',
        installment: 10_000,
      },
    },
  ]);
  const first = await s.pushSigned(ops.slice(0, MAX_PUSH_OPS));
  expect(statuses(first.slice(0, -1)).every((status) => status === 'accepted')).toBe(true);
  expect(first.at(-1)).toMatchObject({ status: 'rejected', code: 'CHAIN_GAP' });
  const second = await s.pushSigned(ops.slice(MAX_PUSH_OPS - 1));
  expect(statuses(second)).toEqual(['accepted', 'accepted']);
}, 120_000);

// Review 2026-12-09: the cut was judged at the unit's last part, so a full push ending on an op
// its command carries after that part (a receipt's price) was refused for good as incomplete.
test('a full push that ends on an op its unit command carries sends the command again whole', async () => {
  const s = await store(7110);
  const staff = id(0x92);
  await s.staff(staff);
  const counts = Array.from({ length: MAX_PUSH_OPS - 2 }, (_, n) =>
    counted(0x2000 + n, T0 + 1_000 + n, { counted: 0 }),
  );
  const ops = s.signPhone([
    ...counts,
    {
      ...money('money.kasbon_granted', 0x93, T0 + 5_000, { amount: 40_000, account: 'cash' }),
      schemaVersion: 2,
    },
    // Carried by the same command, between its money and its record.
    cashOut(0x94, T0 + 5_000),
    {
      type: 'pay.advance_granted',
      entityType: 'pay_advance',
      entityId: id(0x93),
      timestamp: T0 + 5_000,
      schemaVersion: 2,
      payload: {
        userId: staff,
        amount: 40_000,
        account: 'cash',
        reason: 'Sekolah',
        installment: 10_000,
      },
    },
  ]);
  const first = await s.pushSigned(ops.slice(0, MAX_PUSH_OPS));
  expect(statuses(first.slice(0, -2)).every((status) => status === 'accepted')).toBe(true);
  expect(first.slice(-2)).toEqual([
    expect.objectContaining({ status: 'rejected', code: 'CHAIN_GAP' }),
    expect.objectContaining({ status: 'rejected', code: 'CHAIN_GAP' }),
  ]);
  const second = await s.pushSigned(ops.slice(MAX_PUSH_OPS - 2));
  expect(statuses(second)).toEqual(['accepted', 'accepted', 'accepted']);
}, 120_000);

test('a count showing less of a difference than an unsettled one before it is flagged', async () => {
  const s = await store(7111);
  const redone = async (): Promise<string[]> =>
    (
      await db
        .selectFrom('conflicts')
        .select(['entityId', 'severity'])
        .where('conflictKey', '=', MONEY_CONFLICT_KEY.countRedone)
        .orderBy('entityId')
        .execute()
    ).map((row) => row.entityId);
  const check = (n: number, at: number, amount: number) =>
    counted(n, at, { counted: amount, note: '' });
  // The drawer holds nothing by the book. A check that is over by 50.000 flags nothing itself.
  await s.pushPc([check(0x10, T0 + 600_000, 50_000)]);
  expect(await redone()).toEqual([]);
  // Counted again in the form to exactly what the check had just shown.
  await s.pushPc([
    counted(0x11, T0 + 660_000, {
      counted: 0,
      note: '',
      firstCounted: 50_000,
      checkedCount: id(0x10),
    }),
  ]);
  expect(await redone()).toEqual([id(0x11)]);
  // A count saved off with its reason, and found again as it was: an honest later count.
  await s.pushPc([counted(0x12, T0 + 700_000, { counted: 30_000, note: 'Belum tahu' })]);
  await s.pushPc([counted(0x13, T0 + 760_000, { counted: 30_000, note: 'Masih sama' })]);
  expect(await redone()).toEqual([id(0x11)]);
  // Counted away later, in part and then to nothing, with no owner settling it in between.
  await s.pushPc([counted(0x14, T0 + 820_000, { counted: 5_000, note: 'Ketemu' })]);
  await s.pushPc([counted(0x15, T0 + 880_000, { counted: 0 })]);
  expect(await redone()).toEqual([id(0x11), id(0x14), id(0x15)]);
  // Further off than before is a difference of its own, which already waits for the owner.
  await s.pushPc([counted(0x16, T0 + 900_000, { counted: 20_000, note: 'Lebih' })]);
  await s.pushPc([counted(0x17, T0 + 960_000, { counted: 40_000, note: 'Lebih lagi' })]);
  expect(await redone()).toEqual([id(0x11), id(0x14), id(0x15)]);
});

test('a card payment that arrives after its settlement was matched is flagged for the owner', async () => {
  const s = await store(7120);
  const edc = id(0x700);
  const account = `account:${edc}`;
  const slip = {
    mediaId: id(0x701),
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 50_000,
    capturedAt: T0,
    location: null,
  };
  const paid = (n: number, at: number, amount: number) =>
    money('money.payment_received', n, at, {
      document: { kind: 'customer_deposit', id: id(0x702), label: 'Budi' },
      account,
      amount,
      reference: '004512',
      tendered: null,
    });
  const late = async () =>
    (
      await db
        .selectFrom('conflicts')
        .select('entityId')
        .where('conflictKey', '=', MONEY_CONFLICT_KEY.cardAfterMatch)
        .orderBy('entityId')
        .execute()
    ).map((row) => row.entityId);
  // An owner's decisions come from their own phone, which needs no approval PIN.
  await s.pushPhone([
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: id(0x702),
      timestamp: T0 + 500,
      payload: { name: 'Budi', phone: '+6281234567890' },
    },
    {
      type: 'money.account_saved',
      entityType: 'money_account',
      entityId: edc,
      timestamp: T0 + 600,
      payload: { kind: 'edc', name: 'EDC BCA', active: true },
    },
  ]);
  await s.pushPc([
    paid(0x710, T0 + 1_000, 50_000),
    s.settled(0x711, T0 + 600_000, { account, amount: 50_000, receipt: slip }),
  ]);
  // Not matched yet: a late one only moves the difference the owner still has to look at.
  await s.pushPhone([paid(0x712, T0 + 2_000, 10_000)]);
  expect(await late()).toEqual([]);
  await s.phonePulls();
  await s.pushPhone([money('money.payment_checked', 0x711, T0 + 700_000, { outcome: 'matched' })]);
  await s.pushPhone([paid(0x713, T0 + 3_000, 20_000)]);
  // One taken after the settlement waits for the next.
  await s.pushPhone([paid(0x714, T0 + 800_000, 30_000)]);
  expect(await late()).toEqual([id(0x713)]);

  // A "Cocok" from a phone that had not heard of a payment, or of a corrected total, is one too.
  await s.pushPc([
    s.settled(0x715, T0 + 900_000, {
      account,
      amount: 30_000,
      receipt: { ...slip, mediaId: id(0x716), sha256: 'b'.repeat(64) },
    }),
  ]);
  await s.phonePulls();
  await s.pushPc([paid(0x717, T0 + 850_000, 5_000)]);
  await s.pushPhone([money('money.payment_checked', 0x715, T0 + 950_000, { outcome: 'matched' })]);
  expect(await late()).toEqual([id(0x713), id(0x717)]);
});

/** The records flagged with this key, oldest first, with who may not mark them checked. */
async function flaggedAs(key: string): Promise<{ entityId: string; authors: unknown }[]> {
  return db
    .selectFrom('conflicts')
    .select(['entityId', 'authorsJson as authors'])
    .where('conflictKey', '=', key)
    .orderBy('detectedAt')
    .orderBy('entityId')
    .execute();
}

const flaggedIds = async (key: string) => (await flaggedAs(key)).map((row) => row.entityId);

test('a count off made offline, arriving after a later exact one, flags the later one', async () => {
  const s = await store(7130);
  const cashier = id(0x800);
  await s.staff(cashier, ['money.read', 'money.count_cash']);
  await s.pushPhone([counted(0x801, T0 + 900_000, { counted: 0 })]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.countRedone)).toEqual([]);
  await s.pushPc([
    { ...counted(0x802, T0 + 300_000, { counted: 50_000, note: 'Lebih' }), userId: cashier },
  ]);
  const flags = await flaggedAs(MONEY_CONFLICT_KEY.countRedone);
  expect(flags.map((row) => row.entityId)).toEqual([id(0x801)]);
  // The later count is the owner's: they may not check it off themselves, the cashier's is not it.
  expect(JSON.stringify(flags[0]!.authors)).not.toContain(cashier);
  // Another late one in between does not flag the same count again.
  await s.pushPhone([counted(0x803, T0 + 400_000, { counted: 50_000, note: 'Masih' })]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.countRedone)).toEqual([id(0x801)]);
});

test('a late count the next one agrees with flags nothing', async () => {
  const s = await store(7131);
  await s.pushPc([counted(0x811, T0 + 900_000, { counted: 50_000, note: 'Lebih' })]);
  await s.pushPhone([counted(0x812, T0 + 300_000, { counted: 50_000, note: 'Lebih' })]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.countRedone)).toEqual([]);
});

const DAY = 24 * 60 * 60 * 1000;

test('costs recorded day by day with the clock set back is flagged once over a day’s limit', async () => {
  const s = await store(7132);
  const cashier = id(0x820);
  await s.staff(cashier, ['money.read', 'money.move_cash']);
  const out = cost(s, cashier);
  // The device has reached today, then its clock goes back three days.
  await s.pushPc([
    out(0x820, T0 + 1_000, 10_000),
    out(0x821, T0 - 3 * DAY, 400_000),
    out(0x822, T0 - 2 * DAY, 400_000),
    out(0x823, T0 - DAY, 400_000),
  ]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([id(0x823)]);
});

test('changes a phone carries over after it is registered again are not taken for a clock set back', async () => {
  const s = await store(7135);
  const cashier = id(0x840);
  await s.staff(cashier, ['money.read', 'money.move_cash']);
  const out = cost(s, cashier);
  const transferred: OpSpec = {
    type: 'auth.device_changes_transferred',
    entityType: 'device',
    entityId: s.pcUser.deviceId,
    timestamp: T0 + 1_000,
    payload: { fromDeviceIds: [id(0x841)], opCount: 2 },
    source: 'system',
  };
  // Offline for days, registered again today, and only then sent, as they were made.
  await s.pushPc([transferred, out(0x842, T0 - 2 * DAY, 400_000), out(0x843, T0 - DAY, 400_000)]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([]);
  // The clock set back afterwards still shows.
  await s.pushPc([out(0x844, T0 + 2_000, 10_000), out(0x845, T0 - DAY, 80_000)]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([id(0x845)]);
});

test('days worked offline in order are not flagged, however much they come to', async () => {
  const s = await store(7133);
  const cashier = id(0x830);
  await s.staff(cashier, ['money.read', 'money.move_cash']);
  const out = cost(s, cashier);
  // Offline since four days ago: well over one day's limit together, each on its own day in order.
  await s.pushPc([
    out(0x830, T0 - 4 * DAY, 400_000),
    out(0x831, T0 - 3 * DAY, 400_000),
    out(0x832, T0 - 2 * DAY, 400_000),
    out(0x833, T0 - DAY, 400_000),
  ]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([]);
});

test('costs under a clock set back, within one day’s limit together, is not flagged', async () => {
  const s = await store(7134);
  const cashier = id(0x83f);
  await s.staff(cashier, ['money.read', 'money.move_cash']);
  const out = cost(s, cashier);
  await s.pushPc([
    out(0x834, T0 + 1_000, 40_000),
    out(0x835, T0 - 2 * DAY, 40_000),
    out(0x836, T0 - DAY, 40_000),
    // Cash for the owner is confirmed by them whatever its date, so no limit holds it.
    ...[0x837, 0x838].map((n): OpSpec => ({
      ...cashOut(n, T0 - DAY),
      payload: { ...cashOut(n, T0 - DAY).payload, amount: 900_000 },
      userId: cashier,
    })),
  ]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([]);
});

/** The electricity's month paid from the drawer, as one command signs it. */
const paidMonth = (
  n: number,
  at: number,
  recurringId: string,
  by: { readonly userId: string; readonly deviceId: string },
): OpSpec[] => [
  {
    ...cashOut(n, at),
    payload: {
      kind: 'expense',
      amount: 45_000,
      reason: 'Listrik',
      account: null,
      category: 'utilities',
      receipt: {
        mediaId: id(n + 0x1000),
        sha256: n.toString(16).padStart(64, '0'),
        mime: 'image/jpeg',
        type: 'image',
        sizeBytes: 50_000,
        capturedAt: at,
        location: null,
        ...by,
      },
    },
    userId: by.userId,
  },
  {
    type: 'money.recurring_cost_settled',
    entityType: 'money_recurring_cost',
    entityId: recurringId,
    timestamp: at,
    payload: { month: '2024-09', entryId: id(n) },
    userId: by.userId,
  },
];

test('a monthly cost paid at two counters, or after someone else skipped it, flags the second', async () => {
  const s = await store(7135);
  const cashier = id(0x840);
  await s.staff(cashier, ['money.read', 'money.move_cash']);
  const listed = (n: number, name: string): OpSpec => ({
    type: 'money.recurring_cost_saved',
    entityType: 'money_recurring_cost',
    entityId: id(n),
    timestamp: T0 + 1_000,
    payload: { name, category: 'utilities', amount: 45_000, dueDay: 11, active: true },
  });
  await s.pushPhone([listed(0x841, 'Listrik'), listed(0x842, 'Wifi'), listed(0x843, 'Air')]);
  const atPc = { ...s.pcUser, userId: cashier };
  await s.pushPc(paidMonth(0x844, T0 + 10_000, id(0x841), atPc));
  expect(await flaggedIds(MONEY_CONFLICT_KEY.recurringTwice)).toEqual([]);
  // The phone had not heard of it: its cost stands too, and is the one flagged.
  await s.pushPhone(paidMonth(0x845, T0 + 5_000, id(0x841), s.phoneUser));
  expect(await flaggedIds(MONEY_CONFLICT_KEY.recurringTwice)).toEqual([id(0x845)]);

  // Skipped by the owner, then paid at the counter that had not heard.
  await s.pushPhone([
    {
      type: 'money.recurring_cost_settled',
      entityType: 'money_recurring_cost',
      entityId: id(0x842),
      timestamp: T0 + 20_000,
      payload: { month: '2024-09', entryId: null },
    },
  ]);
  await s.pushPc(paidMonth(0x846, T0 + 21_000, id(0x842), atPc));
  expect(await flaggedIds(MONEY_CONFLICT_KEY.recurringTwice)).toEqual([id(0x845), id(0x846)]);

  // Paid, cancelled, and paid again: only one stands.
  await s.pushPc(paidMonth(0x847, T0 + 30_000, id(0x843), atPc));
  await s.pushPhone([
    money('money.cash_move_voided', 0x847, T0 + 31_000, { reason: 'Salah laci' }),
  ]);
  await s.pushPc(paidMonth(0x848, T0 + 32_000, id(0x843), atPc));
  expect(await flaggedIds(MONEY_CONFLICT_KEY.recurringTwice)).toEqual([id(0x845), id(0x846)]);
});

test('a payment cancelled after it was matched is flagged, by the statement or its settlement', async () => {
  const s = await store(7136);
  const [edc, bank] = [id(0x850), id(0x851)];
  const customer = id(0x852);
  const paid = (n: number, at: number, account: string): OpSpec =>
    money('money.payment_received', n, at, {
      document: { kind: 'customer_deposit', id: customer, label: 'Budi' },
      account: `account:${account}`,
      amount: 50_000,
      reference: '004512',
      tendered: null,
    });
  const voided = (n: number, at: number) =>
    money('money.payment_voided', n, at, { reason: 'Dicatat dua kali' });
  const matched = (n: number, at: number) =>
    money('money.payment_checked', n, at, { outcome: 'matched' });
  await s.pushPhone([
    {
      type: 'repair.customer_registered',
      entityType: 'repair_customer',
      entityId: customer,
      timestamp: T0 + 500,
      payload: { name: 'Budi', phone: '+6281234567890' },
    },
    ...[
      { accountId: edc, kind: 'edc', name: 'EDC BCA' },
      { accountId: bank, kind: 'transfer', name: 'BCA' },
    ].map(({ accountId, kind, name }): OpSpec => ({
      type: 'money.account_saved',
      entityType: 'money_account',
      entityId: accountId,
      timestamp: T0 + 600,
      payload: { kind, name, active: true },
    })),
  ]);
  await s.pushPc([
    paid(0x860, T0 + 1_000, bank),
    paid(0x861, T0 + 2_000, bank),
    paid(0x862, T0 + 3_000, edc),
    s.settled(0x863, T0 + 600_000, {
      account: `account:${edc}`,
      amount: 50_000,
      receipt: {
        mediaId: id(0x864),
        sha256: 'a'.repeat(64),
        mime: 'image/jpeg',
        type: 'image',
        sizeBytes: 50_000,
        capturedAt: T0,
        location: null,
      },
    }),
    paid(0x865, T0 + 700_000, edc),
  ]);
  await s.phonePulls();
  await s.pushPhone([matched(0x860, T0 + 710_000), matched(0x863, T0 + 720_000)]);
  // Never matched, or in no settlement yet: an ordinary cancel.
  await s.pushPhone([voided(0x861, T0 + 730_000), voided(0x865, T0 + 740_000)]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.voidedAfterMatch)).toEqual([]);
  await s.pushPhone([voided(0x860, T0 + 750_000), voided(0x862, T0 + 760_000)]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.voidedAfterMatch)).toEqual([id(0x860), id(0x862)]);

  // Taking the "Cocok" back first hides nothing, the payment's own or its settlement's.
  const unmatched = (n: number, at: number) =>
    money('money.payment_checked', n, at, { outcome: null });
  await s.pushPc([paid(0x866, T0 + 1_500, bank), paid(0x867, T0 + 4_000, edc)]);
  await s.phonePulls();
  await s.pushPhone([
    matched(0x866, T0 + 770_000),
    unmatched(0x866, T0 + 780_000),
    unmatched(0x863, T0 + 790_000),
    voided(0x866, T0 + 800_000),
    voided(0x867, T0 + 810_000),
  ]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.voidedAfterMatch)).toEqual([
    id(0x860),
    id(0x862),
    id(0x866),
    id(0x867),
  ]);
});

test('a drawer counted under an earlier time than cash its own device had taken is flagged', async () => {
  const s = await store(7391);
  const MIN = 60_000;
  const float = (n: number, at: number): OpSpec => ({
    ...cashOut(n, at),
    payload: {
      kind: 'float',
      amount: 100_000,
      reason: 'Modal',
      account: null,
      category: null,
      receipt: null,
    },
  });
  await s.pushPc([float(0x51, T0 + 2 * MIN), count(0x52, T0 + 5 * MIN)]);
  // Another device's cash after the count is no sign of a clock set back.
  await s.pushPhone([float(0x53, T0 + 20 * MIN)]);
  await s.pushPc([count(0x54, T0 + 10 * MIN)]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([]);
  await s.pushPc([float(0x55, T0 + 30 * MIN), count(0x56, T0 + 15 * MIN)]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([id(0x56)]);
});

test('a drawer counted under an earlier time than cash its device had heard of is flagged', async () => {
  const s = await store(7392);
  const MIN = 60_000;
  const float = (n: number, at: number): OpSpec => ({
    ...cashOut(n, at),
    payload: {
      kind: 'float',
      amount: 100_000,
      reason: 'Modal',
      account: null,
      category: null,
      receipt: null,
    },
  });
  await s.pushPhone([float(0x61, T0 + 60 * MIN)]);
  const { serverSeq } = await db
    .selectFrom('operations')
    .select((eb) => eb.fn.max('serverSeq').as('serverSeq'))
    .executeTakeFirstOrThrow();
  await db
    .updateTable('devices')
    .set({ lastPullCursor: Number(serverSeq) })
    .where('id', '=', s.pcUser.deviceId)
    .execute();
  // The phone's clock a little ahead of the PC's is no sign of anything.
  await s.pushPc([count(0x62, T0 + 55 * MIN)]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([]);
  await s.pushPc([count(0x63, T0 + 30 * MIN)]);
  expect(await flaggedIds(MONEY_CONFLICT_KEY.cashOutBackdated)).toEqual([id(0x63)]);
});
