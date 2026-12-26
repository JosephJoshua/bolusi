// The server's check of every store cost's nota (docs/ai.md, "Checking every Biaya toko nota"):
// once a cost and its photo have both reached the server, the photo is read once and a cost larger
// than the nota's total, or a nota dated well before it, is flagged for the owner in Perlu dicek.
// Real Postgres, the production modules, the real push pipeline; only the model is faked.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { MONEY_CONFLICT_KEY } from '@bolusi/modules/money';
import type { MediaRef, ReceiptReading } from '@bolusi/schemas';
import { ChainBuilder, makeWorld, type ChainWorld } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { AiBudgetError, type AiCaller } from '../../../src/ai/budget.js';
import { checkCostNotas, notaFlag, notaMismatch } from '../../../src/ai/cost-nota-check.js';
import { AiUnavailableError, type AiGateway } from '../../../src/ai/gateway.js';
import { resolveDeps, SERVER_MODULES } from '../../../src/deps.js';
import { LocalDiskBlobStore, mediaStorageKey } from '../../../src/media/blob-store.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { processPushBatch } from '../../../src/oplog/pipeline.js';
import type { SystemSigner } from '../../../src/oplog/system-op.js';
import type { OplogPipelineDeps } from '../../../src/oplog/types.js';
import type { SurfacedConflict } from '../../../src/sync/conflict-detection.js';
import { grantRole, provenIdentity, seedDevice, seedWorld } from '../oplog/helpers.js';

let db: Kysely<DB>;
let closeDb: (() => Promise<void>) | undefined;
let dir: string;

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
  dir = await mkdtemp(path.join(os.tmpdir(), 'bolusi-nota-check-'));
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
  await rm(dir, { recursive: true, force: true });
});

// 2024-09-12 09:13 in the store (WIT).
const NOW = 1_726_100_000_000;
const TODAY = '2024-09-12';
const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000e${n.toString(16).padStart(4, '0')}`;

const NOTA: ReceiptReading = {
  shop: 'Toko Air Galon',
  date: TODAY,
  what: 'Air galon 2',
  totalRp: 40_000,
  sure: true,
  categoryId: null,
};

/** A store whose counter records costs, its system device, and a model that answers `reading`. */
async function store(seed: number) {
  const world = makeWorld(seed, serverCryptoPort);
  const chain = new ChainBuilder(world, serverCryptoPort, NOW - 60_000);
  await seedWorld(db, world, { lastSeq: 1, lastHash: chain.genesis().hash });
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
  // The owner's own phone: a cost an owner records is their decision (money rules.ts
  // `requireCashOutAllowed`), which a shared device proves by PIN, and this author is also the
  // system's user, which never holds a PIN session.
  await db
    .updateTable('devices')
    .set({ personalUserId: world.userId })
    .where('id', '=', world.deviceId)
    .execute();
  const system: ChainWorld = {
    ...makeWorld(seed + 500, serverCryptoPort),
    tenantId: world.tenantId,
    storeId: world.storeId,
    userId: world.userId,
  };
  await seedDevice(db, system, { deviceKind: 'system' });
  await db
    .insertInto('systemDeviceChainState')
    .values({ tenantId: world.tenantId, deviceId: system.deviceId })
    .execute();
  await db.updateTable('users').set({ isSystem: true }).where('id', '=', world.userId).execute();
  const sign: SystemSigner = (hash) => serverCryptoPort.sign(hash, system.secretKey);

  const calls: AiCaller[] = [];
  const model = { answer: (): Promise<ReceiptReading> => Promise.resolve(NOTA) };
  const ai: AiGateway = {
    async run(caller) {
      calls.push(caller);
      return { value: (await model.answer()) as never, model: 'scan-model', costMilliRp: 50_000 };
    },
  };
  const clock = { now: NOW };
  const base = resolveDeps({ forTenant: forTenantOn(db), now: () => clock.now });
  const surfaced: SurfacedConflict[] = [];
  const deps = {
    ...base,
    ai,
    onConflictSurfaced: (conflict: SurfacedConflict) => {
      surfaced.push(conflict);
      return Promise.resolve();
    },
    systemKeyStore: { getSystemSigner: () => sign },
    blobStore: new LocalDiskBlobStore(dir),
  };
  const pipeline: OplogPipelineDeps = {
    forTenant: base.forTenant,
    crypto: base.serverCrypto,
    now: base.now,
    newId: base.newOpLogId,
    registry: base.opRegistry,
    projections: base.projections,
  };

  /** A store cost pushed from the counter, its nota photo uploaded whole unless told otherwise. */
  const cost = async (n: number, amount: number, photo: 'uploaded' | 'pending' = 'uploaded') => {
    const receipt: MediaRef = {
      mediaId: id(0x500 + n),
      // Each nota its own photo: one photo on two costs is refused (money rules.ts).
      sha256: n.toString(16).padStart(64, 'e'),
      mime: 'image/jpeg',
      type: 'image',
      sizeBytes: 7,
      capturedAt: NOW - 90_000,
      location: null,
      userId: world.userId,
      deviceId: world.deviceId,
    };
    const op = chain.append({
      type: 'money.cash_moved',
      entityType: 'money_entry',
      entityId: id(n),
      schemaVersion: 3,
      payload: {
        kind: 'expense',
        amount,
        reason: 'Beli galon',
        account: null,
        category: null,
        receipt,
      },
    });
    const result = await processPushBatch(pipeline, await provenIdentity(db, world), [op]);
    expect(result.results).toEqual([expect.objectContaining({ status: 'accepted' })]);
    const key = mediaStorageKey(world.tenantId, receipt.mediaId);
    await new LocalDiskBlobStore(dir).put(key, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    await db
      .insertInto('media')
      .values({
        id: receipt.mediaId,
        tenantId: world.tenantId,
        storeId: world.storeId,
        deviceId: world.deviceId,
        type: 'image',
        mimeType: 'image/jpeg',
        byteSize: 7n,
        sha256: receipt.sha256,
        chunkSize: 262_144,
        chunksTotal: 1,
        capturedAt: BigInt(receipt.capturedAt),
        capturedByUserId: world.userId,
        createdAt: BigInt(NOW),
        completedAt: photo === 'uploaded' ? BigInt(NOW) : null,
        status: photo === 'uploaded' ? 'complete' : 'receiving',
        storageKey: key,
      })
      .execute();
    return receipt.mediaId;
  };

  const flags = () =>
    db
      .selectFrom('conflicts')
      .select(['entityId', 'severity', 'notaJson', 'authorsJson'])
      .where('conflictKey', '=', MONEY_CONFLICT_KEY.notaMismatch)
      .orderBy('entityId')
      .execute();
  const outcomes = async () =>
    Object.fromEntries(
      (await db.selectFrom('costNotaChecks').select(['entryId', 'outcome']).execute()).map(
        (row) => [row.entryId, row.outcome],
      ),
    );

  return {
    world,
    calls,
    clock,
    surfaced,
    model,
    cost,
    flags,
    outcomes,
    run: () => checkCostNotas(deps, world.tenantId),
  };
}

test('a cost above its nota’s total is flagged with what the nota says; one it backs is not', async () => {
  const s = await store(8101);
  await s.cost(0x10, 40_000);
  await s.cost(0x11, 55_000);
  await s.run();

  expect(await s.flags()).toEqual([
    {
      entityId: id(0x11),
      severity: 'significant',
      notaJson: JSON.stringify({ totalRp: 40_000, date: TODAY }),
      authorsJson: JSON.stringify([s.world.userId]),
    },
  ]);
  expect(await s.outcomes()).toEqual({ [id(0x10)]: 'matches', [id(0x11)]: 'flagged' });
  // The owner is told, as for any other conflict.
  expect(s.surfaced).toEqual([
    expect.objectContaining({ storeId: s.world.storeId, category: 'conflict' }),
  ]);
  // Charged to the store and the business, never to a person's limit.
  expect(s.calls).toEqual([
    { tenantId: s.world.tenantId, storeId: s.world.storeId, userId: null },
    { tenantId: s.world.tenantId, storeId: s.world.storeId, userId: null },
  ]);

  // Checked once: another run reads and flags nothing again.
  await s.run();
  expect(s.calls).toHaveLength(2);
  expect(await s.flags()).toHaveLength(1);
});

test('a nota the Kas form already read is not paid for again', async () => {
  const s = await store(8102);
  const mediaId = await s.cost(0x20, 60_000);
  await db
    .insertInto('aiReads')
    .values({
      tenantId: s.world.tenantId,
      mediaId,
      kind: 'receipt',
      result: JSON.stringify({ reading: { ...NOTA, totalRp: 60_000 } }),
      model: 'scan-model',
      costMrp: '50000',
      readBy: s.world.userId,
      createdAt: String(NOW),
    })
    .execute();
  await s.run();
  expect(s.calls).toHaveLength(0);
  expect(await s.outcomes()).toEqual({ [id(0x20)]: 'matches' });
});

test('a nota dated days before the cost is flagged even when the amounts agree', async () => {
  const s = await store(8103);
  s.model.answer = () => Promise.resolve({ ...NOTA, date: '2024-09-09' });
  await s.cost(0x30, 40_000);
  await s.run();
  expect((await s.flags()).map((row) => row.notaJson)).toEqual([
    JSON.stringify({ totalRp: 40_000, date: '2024-09-09' }),
  ]);
});

test('a total the model was unsure of, or could not read, is flagged as unread with no total', async () => {
  const s = await store(8104);
  s.model.answer = () => Promise.resolve({ ...NOTA, sure: false });
  await s.cost(0x40, 90_000);
  await s.run();
  s.model.answer = () => Promise.resolve({ ...NOTA, totalRp: null });
  await s.cost(0x41, 90_000);
  await s.run();
  // The date it did read still goes with it; the unsure total never does.
  expect((await s.flags()).map((row) => [row.entityId, row.notaJson])).toEqual([
    [id(0x40), JSON.stringify({ totalRp: null, date: TODAY })],
    [id(0x41), JSON.stringify({ totalRp: null, date: TODAY })],
  ]);
  expect(await s.outcomes()).toEqual({ [id(0x40)]: 'flagged', [id(0x41)]: 'flagged' });
});

test('a nota whose kept reading cannot be read is flagged unread without asking the model', async () => {
  const s = await store(8107);
  const mediaId = await s.cost(0x70, 60_000);
  await db
    .insertInto('aiReads')
    .values({
      tenantId: s.world.tenantId,
      mediaId,
      kind: 'receipt',
      result: JSON.stringify({ reading: 'not a reading' }),
      model: 'scan-model',
      costMrp: '50000',
      readBy: s.world.userId,
      createdAt: String(NOW),
    })
    .execute();
  await s.run();
  expect(s.calls).toHaveLength(0);
  expect((await s.flags()).map((row) => row.notaJson)).toEqual([
    JSON.stringify({ totalRp: null, date: null }),
  ]);
});

test('a cost whose photo is still uploading waits, and a spent budget leaves it for later', async () => {
  const s = await store(8105);
  await s.cost(0x50, 90_000, 'pending');
  await s.run();
  expect(s.calls).toHaveLength(0);
  expect(await s.outcomes()).toEqual({});

  await s.cost(0x51, 90_000);
  s.model.answer = () => Promise.reject(new AiBudgetError('business', s.world.tenantId));
  await s.run();
  expect(await s.outcomes()).toEqual({ [id(0x51)]: 'again' });
  expect(await s.flags()).toEqual([]);

  // The next month's budget: read and flagged.
  s.model.answer = () => Promise.resolve(NOTA);
  await s.run();
  expect((await s.flags()).map((row) => row.entityId)).toEqual([id(0x51)]);
});

test('a photo no model can read is asked about three times, never before the others, then flagged', async () => {
  const s = await store(8108);
  await s.cost(0x80, 40_000);
  s.model.answer = () => Promise.reject(new AiUnavailableError('no reading', true));
  await s.run();
  // Not again at once, and not counted while no model can be asked at all.
  await s.run();
  expect(s.calls).toHaveLength(1);
  s.clock.now += 11 * 60_000;
  s.model.answer = () => Promise.reject(new AiUnavailableError('outage', false));
  await s.run();
  s.model.answer = () => Promise.reject(new AiUnavailableError('no reading', true));
  await s.run();
  expect(await s.outcomes()).toEqual({ [id(0x80)]: 'again' });
  expect(await s.flags()).toEqual([]);

  // Ten newer costs: all of them are read in one run, before the one that failed.
  for (let n = 0; n < 10; n += 1) await s.cost(0x90 + n, 40_000);
  s.clock.now += 11 * 60_000;
  s.model.answer = () => Promise.resolve(NOTA);
  await s.run();
  const outcomes = await s.outcomes();
  expect(outcomes[id(0x80)]).toBe('again');
  expect(Object.values(outcomes).filter((one) => one === 'matches')).toHaveLength(10);

  s.model.answer = () => Promise.reject(new AiUnavailableError('no reading', true));
  await s.run();
  expect((await s.flags()).map((row) => [row.entityId, row.notaJson])).toEqual([
    [id(0x80), JSON.stringify({ totalRp: null, date: null })],
  ]);
  const asked = s.calls.length;
  s.clock.now += 11 * 60_000;
  await s.run();
  expect(s.calls).toHaveLength(asked);
});

test('a voided cost is not read', async () => {
  const s = await store(8106);
  await s.cost(0x60, 90_000);
  await db
    .updateTable('moneyEntries')
    .set({ voidedAt: BigInt(NOW) })
    .where('id', '=', id(0x60))
    .execute();
  await s.run();
  expect(s.calls).toHaveLength(0);
  expect(await s.flags()).toEqual([]);
});

test('notaMismatch compares the amount with a sure total and the store day with the nota date', () => {
  const at = NOW;
  expect(notaMismatch(NOTA, { amount: 40_000, createdAt: at })).toBeNull();
  expect(notaMismatch(NOTA, { amount: 40_001, createdAt: at })).toEqual({
    totalRp: 40_000,
    date: TODAY,
  });
  // Two days back is still fine (a nota kept overnight); three is not.
  expect(notaMismatch({ ...NOTA, date: '2024-09-10' }, { amount: 1, createdAt: at })).toBeNull();
  expect(
    notaMismatch({ ...NOTA, date: '2024-09-09' }, { amount: 1, createdAt: at }),
  ).not.toBeNull();
  // A smaller cost than the nota (part of a shared nota) is not flagged.
  expect(notaMismatch(NOTA, { amount: 10_000, createdAt: at })).toBeNull();
  expect(
    notaMismatch({ ...NOTA, date: null, totalRp: null }, { amount: 1, createdAt: at }),
  ).toBeNull();
  // An old nota whose total was unsure: flagged for its date, without that total.
  expect(
    notaMismatch({ ...NOTA, sure: false, date: '2024-09-09' }, { amount: 1, createdAt: at }),
  ).toEqual({ totalRp: null, date: '2024-09-09' });
});

test('notaFlag also flags a nota it could not read for sure, and passes one read clearly that backs the cost', () => {
  const cost = { amount: 40_000, createdAt: NOW };
  expect(notaFlag(NOTA, cost)).toBeNull();
  expect(notaFlag(null, cost)).toEqual({ totalRp: null, date: null });
  expect(notaFlag({ ...NOTA, sure: false }, cost)).toEqual({ totalRp: null, date: TODAY });
  expect(notaFlag({ ...NOTA, totalRp: null }, cost)).toEqual({ totalRp: null, date: TODAY });
});
