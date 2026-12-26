// `inventory:stock_lowered` (01 §8.2 Rule 2): a single count that lowers a part's stock writes
// parts off, so the server flags it for the business owner, whoever counted. A count that matches
// or finds more flags nothing. Real Postgres, the production modules.
import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { INVENTORY_CONFLICT_KEY } from '@bolusi/modules/inventory';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import type { SignedOperation } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { SystemSigner } from '../../../src/oplog/system-op.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import { buildConflictDetection } from '../../../src/sync/conflict-wiring.js';
import {
  INVENTORY_ODD_COST,
  INVENTORY_TRANSFER_ARRIVAL_VOIDED,
  INVENTORY_TRANSFER_LOST,
} from '../../../src/sync/inventory-conflicts.js';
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
  // A Manajer who counts stock and may mark flags checked, on their own phone; not the main owner.
  const managerWorld = makeWorld(seed + 200, serverCryptoPort);
  const manager: ChainWorld = {
    ...managerWorld,
    tenantId: pc.tenantId,
    storeId: pc.storeId,
    userId: managerWorld.userId,
  };
  const managerChain = new ChainBuilder(manager, serverCryptoPort, T0);
  await seedUser(db, pc.tenantId, manager.userId);
  await grantRole(db, {
    tenantId: pc.tenantId,
    userId: manager.userId,
    roleId: id(2),
    roleName: 'manager',
    permissionIds: [
      'inventory.read',
      'inventory.count',
      'platform.conflict_view',
      'platform.conflict_acknowledge',
    ],
  });
  await seedDevice(db, manager, { lastSeq: 1, lastHash: managerChain.genesis().hash });
  await db
    .updateTable('devices')
    .set({ personalUserId: manager.userId })
    .where('id', '=', manager.deviceId)
    .execute();
  // The system device signs as its own system user, so the owner stays a person who can sign in.
  const systemWorld = makeWorld(seed + 500, serverCryptoPort);
  const system: ChainWorld = { ...systemWorld, tenantId: pc.tenantId, storeId: pc.storeId };
  await seedUser(db, pc.tenantId, system.userId);
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: pc.tenantId, deviceId: system.deviceId })
    .execute();
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', system.userId).execute();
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
  let lastPhone: ReturnType<ChainBuilder['append']>[] = [];
  const send = async (world: ChainWorld, chain: ChainBuilder, specs: OpSpec[], proven = true) => {
    const ops = specs.map((spec) => chain.append(spec));
    const identity = await provenIdentity(db, world);
    const result = await processPushBatch(
      deps,
      proven ? identity : { ...identity, personSessions: [] },
      ops,
    );
    return { ops, results: result.results };
  };
  const push = async (world: ChainWorld, chain: ChainBuilder, specs: OpSpec[]) => {
    const { ops, results } = await send(world, chain, specs);
    expect(results).toEqual(ops.map(() => expect.objectContaining({ status: 'accepted' })));
    return ops;
  };
  return {
    pushPc: (specs: OpSpec[]) => push(pc, pcChain, specs),
    /** The owner's PC's push, whatever its results. */
    sendPc: async (specs: OpSpec[]) => (await send(pc, pcChain, specs)).results,
    pushManager: (specs: OpSpec[]) => push(manager, managerChain, specs),
    /** The result of marking a flag checked, by the Manajer or the owner. */
    check: async (
      who: 'manager' | 'owner',
      conflictId: string,
      n: number,
      /** False: the owner on the shared PC without an approval PIN the server checked. */
      proven = true,
    ) => {
      const ack: OpSpec = {
        type: 'platform.conflict_acknowledged',
        entityType: 'conflict',
        entityId: conflictId,
        timestamp: T0 + 10_000 + n,
        payload: { note: null },
      };
      const { results } =
        who === 'manager'
          ? await send(manager, managerChain, [ack])
          : await send(pc, pcChain, [ack], proven);
      return results[0];
    },
    managerId: manager.userId,
    ownerId: pc.userId,
    pushPhone: async (specs: OpSpec[]) => {
      lastPhone = await push(phone, phoneChain, specs);
    },
    /** The phone's last push again, as after a lost reply: every op a duplicate. */
    repushPhone: async () => {
      const result = await processPushBatch(deps, await provenIdentity(db, phone), lastPhone);
      expect(result.results).toEqual(
        lastPhone.map(() => expect.objectContaining({ status: 'duplicate' })),
      );
    },
  };
}

function same(world: ChainWorld) {
  return { tenantId: world.tenantId, storeId: world.storeId, userId: world.userId };
}

const PART = id(0x100);

const part: OpSpec = {
  type: 'inventory.item_added',
  entityType: 'inventory_item',
  entityId: PART,
  storeId: null,
  timestamp: T0,
  payload: {
    name: 'LCD Samsung Galaxy A14',
    nameAuto: false,
    code: null,
    barcode: null,
    categoryId: null,
    values: {},
    tags: [],
    fits: [],
  },
};

const counted = (n: number, at: number, payload: object): OpSpec => ({
  type: 'inventory.stock_counted',
  entityType: 'inventory_movement',
  entityId: id(n),
  timestamp: at,
  payload: { itemId: PART, note: null, ...payload } as Record<string, unknown>,
});

async function flagged(): Promise<string[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['entityId', 'severity', 'entityType'])
    .where('conflictKey', '=', INVENTORY_CONFLICT_KEY.stockLowered)
    .execute();
  expect(rows.every((row) => row.severity === 'significant')).toBe(true);
  expect(rows.every((row) => row.entityType === 'inventory_movement')).toBe(true);
  return rows.map((row) => row.entityId);
}

test('a count that lowers stock is flagged for the owner, whoever counted', async () => {
  const s = await store(7201);
  await s.pushPc([part, counted(0x10, T0 + 1_000, { counted: 5, expected: 0 })]);
  await s.pushPhone([counted(0x11, T0 + 2_000, { counted: 3, expected: 5, note: 'Pecah 2' })]);
  // The owner's own count too: nobody's write-off goes unseen.
  await s.pushPc([counted(0x12, T0 + 3_000, { counted: 2, expected: 3, note: 'Hilang' })]);
  expect((await flagged()).sort()).toEqual([id(0x11), id(0x12)]);
});

test('a count below what the store held is flagged, though the phone sent it as matching', async () => {
  const s = await store(7204);
  await s.pushPc([part, counted(0x40, T0 + 1_000, { counted: 10, expected: 0 })]);
  // A phone that never pulled the 10 (or a modified one) counts 4 and says it showed 4.
  await s.pushPhone([counted(0x41, T0 + 2_000, { counted: 4, expected: 4 })]);
  expect(await flagged()).toEqual([id(0x41)]);
});

test('a count that matches or finds more is not', async () => {
  const s = await store(7202);
  await s.pushPc([part, counted(0x20, T0 + 1_000, { counted: 4, expected: 0 })]);
  await s.pushPhone([
    counted(0x21, T0 + 2_000, { counted: 4, expected: 4 }),
    counted(0x22, T0 + 3_000, { counted: 6, expected: 4 }),
  ]);
  expect(await flagged()).toEqual([]);
});

test('pushing the same count again flags it once', async () => {
  const s = await store(7203);
  await s.pushPc([part, counted(0x30, T0 + 1_000, { counted: 5, expected: 0 })]);
  const low = counted(0x31, T0 + 2_000, { counted: 1, expected: 5, note: 'Retur' });
  await s.pushPhone([low]);
  await s.repushPhone();
  expect(await flagged()).toEqual([id(0x31)]);
});

async function conflictOf(entityId: string): Promise<{ id: string; authorsJson: string | null }> {
  return db
    .selectFrom('conflicts')
    .select(['id', 'authorsJson'])
    .where('entityId', '=', entityId)
    .executeTakeFirstOrThrow();
}

test('nobody marks a flag on their own count checked, but the main owner', async () => {
  const s = await store(7204);
  await s.pushPc([part, counted(0x40, T0 + 1_000, { counted: 5, expected: 0 })]);
  await s.pushManager([counted(0x41, T0 + 2_000, { counted: 3, expected: 5, note: 'Pecah 2' })]);
  const managers = await conflictOf(id(0x41));
  expect(JSON.parse(managers.authorsJson!)).toEqual([s.managerId]);

  // The Manajer who counted cannot clear their own write-off from the owner's view.
  expect(await s.check('manager', managers.id, 1)).toMatchObject({
    status: 'rejected',
    reason: 'platform.refusal.ownConflict',
  });
  expect(await s.check('owner', managers.id, 2)).toMatchObject({ status: 'accepted' });

  // The main owner's own count: nobody is above them, so they check it themselves.
  await s.pushPc([counted(0x42, T0 + 3_000, { counted: 1, expected: 3, note: 'Hilang' })]);
  const owners = await conflictOf(id(0x42));
  expect(JSON.parse(owners.authorsJson!)).toEqual([s.ownerId]);
  expect(await s.check('owner', owners.id, 3)).toMatchObject({ status: 'accepted' });
});

test('on the shared counter PC, marking a flag checked needs the owner`s approval PIN', async () => {
  const s = await store(7206);
  await s.pushPc([part, counted(0x60, T0 + 1_000, { counted: 5, expected: 0 })]);
  await s.pushManager([counted(0x61, T0 + 2_000, { counted: 3, expected: 5, note: 'Pecah 2' })]);
  const flag = await conflictOf(id(0x61));

  // Whoever sits at the PC could otherwise tick it off in the owner's name.
  expect(await s.check('owner', flag.id, 1, false)).toMatchObject({
    status: 'rejected',
    code: 'PERMISSION_DENIED',
  });
  expect(await s.check('owner', flag.id, 2)).toMatchObject({ status: 'accepted' });
});

// `inventory:into_rusak` (owner decision 2026-12-09): every part put into Rusak by hand is flagged
// for the owner ("Masuk Rusak"), who marks it checked. A part put back damaged says what was wrong.

const damaged = (n: number, at: number, qty: number): OpSpec => ({
  type: 'inventory.stock_damaged',
  entityType: 'inventory_movement',
  entityId: id(n),
  timestamp: at,
  schemaVersion: 2,
  payload: { itemId: PART, qty, note: 'Layar bergaris', cause: 'store' },
});

async function intoRusak(): Promise<string[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select(['entityId', 'severity', 'entityType'])
    .where('conflictKey', '=', INVENTORY_CONFLICT_KEY.intoRusak)
    .execute();
  expect(rows.every((row) => row.severity === 'significant')).toBe(true);
  expect(rows.every((row) => row.entityType === 'inventory_movement')).toBe(true);
  return rows.map((row) => row.entityId);
}

test('parts set aside into Rusak are flagged for the owner, who marks them checked', async () => {
  const s = await store(7301);
  await s.pushPc([part, counted(0x70, T0 + 1_000, { counted: 5, expected: 0 })]);
  await s.pushManager([damaged(0x71, T0 + 2_000, 1)]);
  // Brought back out of Rusak by the owner: not a move into it.
  await s.pushPc([
    {
      type: 'inventory.rusak_restored',
      entityType: 'inventory_movement',
      entityId: id(0x72),
      timestamp: T0 + 3_000,
      payload: { itemId: PART, qty: 1, note: 'Masih bisa dipakai' },
    },
  ]);
  expect(await intoRusak()).toEqual([id(0x71)]);
  const flag = await conflictOf(id(0x71));
  // Whoever set it aside does not clear it from the owner's view.
  expect(await s.check('manager', flag.id, 1)).toMatchObject({
    status: 'rejected',
    reason: 'platform.refusal.ownConflict',
  });
  expect(await s.check('owner', flag.id, 2)).toMatchObject({ status: 'accepted' });
});

test('a part put back damaged without a note or photo is refused, and an old app’s put-back too', async () => {
  const s = await store(7302);
  await s.pushPc([part]);
  const putBack = (n: number, payload: object, schemaVersion?: number): OpSpec => ({
    type: 'inventory.item_put_back',
    entityType: 'inventory_movement',
    entityId: id(n),
    timestamp: T0 + 2_000 + n,
    ...(schemaVersion === undefined ? {} : { schemaVersion }),
    payload: {
      itemId: PART,
      qty: 1,
      use: { kind: 'repair_ticket', id: id(0x7ff), label: 'K7Q-0001' },
      ...payload,
    } as Record<string, unknown>,
  });
  const pc = await s.sendPc([putBack(0x80, { rusak: true, cause: 'store' }, 3)]);
  expect(pc[0]).toMatchObject({ status: 'rejected', reason: 'inventory.refusal.rusakNeedsProof' });
  const old = await s.sendPc([putBack(0x81, { rusak: true })]);
  expect(old[0]).toMatchObject({ status: 'rejected', code: 'SCHEMA_INVALID' });
  expect(await intoRusak()).toEqual([]);
});

// Kiriman (review choices 3 and 5): parts written off as lost on the way, and an arrival voided at
// the receiving store, each move stock on one owner's word, so every one is flagged.
test('a Kiriman settled with parts lost, and every voided arrival, are flagged', async () => {
  const settled = (outcome: string) =>
    ({
      type: 'inventory.transfer_settled',
      payload: { lines: [{ itemId: id(0x90), outcome, qty: 1 }] },
    }) as unknown as SignedOperation;
  const tdb = db as unknown as TenantDb;
  expect(INVENTORY_TRANSFER_LOST.appliesTo).toEqual(['inventory.transfer_settled']);
  expect(await INVENTORY_TRANSFER_LOST.fires(tdb, settled('lost'))).toBe(true);
  for (const outcome of ['back', 'arrived', 'found']) {
    expect(await INVENTORY_TRANSFER_LOST.fires(tdb, settled(outcome))).toBe(false);
  }
  expect(INVENTORY_TRANSFER_ARRIVAL_VOIDED.appliesTo).toEqual([
    'inventory.transfer_arrival_voided',
  ]);
  expect(
    await INVENTORY_TRANSFER_ARRIVAL_VOIDED.fires(tdb, {
      type: 'inventory.transfer_arrival_voided',
      payload: { fromStoreId: id(0x91), reason: null },
    } as unknown as SignedOperation),
  ).toBe(true);
});

async function flaggedAs(conflictKey: string): Promise<string[]> {
  const rows = await db
    .selectFrom('conflicts')
    .select('entityId')
    .where('conflictKey', '=', conflictKey)
    .execute();
  return rows.map((row) => row.entityId);
}

test('a count far above what the store held is flagged; a first count is how stock comes in', async () => {
  const s = await store(7210);
  await s.pushPc([part, counted(0xa0, T0 + 1_000, { counted: 300, expected: 0 })]);
  expect(await flaggedAs(INVENTORY_CONFLICT_KEY.oddCount)).toEqual([]);
  await s.pushPhone([
    counted(0xa1, T0 + 2_000, { counted: 12, expected: 300, note: 'Hitung ulang' }),
    counted(0xa2, T0 + 3_000, { counted: 20, expected: 12 }),
    counted(0xa3, T0 + 4_000, { counted: 200, expected: 20 }),
  ]);
  expect(await flaggedAs(INVENTORY_CONFLICT_KEY.oddCount)).toEqual([id(0xa3)]);
});

test('a buy price twice or half the last one is flagged once; one near it is not', async () => {
  const s = await store(7211);
  await s.pushPc([part]);
  const tdb = db as unknown as TenantDb;
  const home = await db.selectFrom('stores').select(['id', 'tenantId']).executeTakeFirstOrThrow();
  const delivered = async (n: number, unitCost: number, undone = false): Promise<boolean> => {
    const row = {
      tenantId: home.tenantId,
      storeId: home.id,
      itemId: PART,
      userId: s.ownerId,
      at: String(T0 + n),
    };
    const move = { ...row, place: 'stock', useKind: 'purchase_receipt', useId: id(n + 0x100) };
    await db
      .insertInto('inventoryMovements')
      .values([
        { ...move, id: id(n), kind: 'received', qty: 2 },
        ...(undone ? [{ ...move, id: id(n + 0x200), kind: 'reversed', qty: -2 }] : []),
      ])
      .execute();
    await db
      .insertInto('inventoryCosts')
      .values({ ...row, movementId: id(n), unitCost })
      .execute();
    return INVENTORY_ODD_COST.fires(tdb, {
      type: 'inventory.stock_costed',
      tenantId: home.tenantId,
      storeId: home.id,
      entityId: id(n),
      payload: { itemId: PART, unitCost },
    } as unknown as SignedOperation);
  };
  // Nothing to compare the first with.
  expect(await delivered(0xb0, 45_000)).toBe(false);
  expect(await delivered(0xb1, 60_000)).toBe(false);
  // A delivery taken back is no last price, whatever was typed.
  await delivered(0xb2, 600_000, true);
  expect(await delivered(0xb3, 119_999)).toBe(false);
  expect(await delivered(0xb4, 1_199_990)).toBe(true);
  expect(await delivered(0xb5, 599_995)).toBe(true);
});
