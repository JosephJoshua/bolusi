// The server's look at every handover photo (docs/ai.md, "Handover photo check"): once a handover
// and its photo have reached the server, the photo is held against the servisan's intake photo
// once, and another phone or new damage is flagged for the owner in Perlu dicek.
// Real Postgres, the production modules, the real push pipeline; only the model is faked.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { type DB, type ForTenant, type TenantDb } from '@bolusi/db-server';
import { createTestDatabase } from '@bolusi/db-server/testing';
import { formatTicketNumber, REPAIR_CONFLICT_KEY } from '@bolusi/modules/repair';
import type { HandoverPhotoLook, MediaRef } from '@bolusi/schemas';
import { ChainBuilder, makeWorld, type ChainWorld, type OpSpec } from '@bolusi/test-support';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, expect, inject, test } from 'vitest';

import { AiBudgetError, type AiCaller } from '../../../src/ai/budget.js';
import { AiUnavailableError, type AiGateway } from '../../../src/ai/gateway.js';
import { checkHandoverPhotos } from '../../../src/ai/handover-photo-check.js';
import { handoverPhotoVerdict } from '../../../src/ai/handover-photo.js';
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
  dir = await mkdtemp(path.join(os.tmpdir(), 'bolusi-handover-check-'));
}, 120_000);

afterEach(async () => {
  await closeDb?.();
  closeDb = undefined;
  await rm(dir, { recursive: true, force: true });
});

const NOW = 1_726_100_000_000;
const id = (n: number): string =>
  `01920000-0000-7000-8000-0000000f${n.toString(16).padStart(4, '0')}`;
const SAME: HandoverPhotoLook = { samePhone: 'yes', newDamage: 'no' };

/** A store with its system device, and a model that answers `model.answer()`. */
async function store(seed: number) {
  const world = makeWorld(seed, serverCryptoPort);
  const chain = new ChainBuilder(world, serverCryptoPort, NOW - 600_000);
  await seedWorld(db, world, { lastSeq: 1, lastHash: chain.genesis().hash });
  await grantRole(db, {
    tenantId: world.tenantId,
    userId: world.userId,
    roleId: id(1),
    roleName: 'store_owner',
    permissionIds: SERVER_MODULES.flatMap((module) => Object.keys(module.permissions ?? {})),
  });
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
  const model = { answer: (): Promise<HandoverPhotoLook> => Promise.resolve(SAME) };
  const ai: AiGateway = {
    async run(caller, _feature, request) {
      calls.push(caller);
      // Two photos go to the model: the intake's, then the handover's.
      expect(request.messages[0]!.parts.filter((part) => part.kind === 'image')).toHaveLength(2);
      return { value: (await model.answer()) as never, model: 'scan-model', costMilliRp: 6_000 };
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
  const push = async (specs: readonly OpSpec[]): Promise<void> => {
    const ops = specs.map((spec) => chain.append(spec));
    const result = await processPushBatch(pipeline, await provenIdentity(db, world), ops);
    expect(result.results.filter((r) => r.status !== 'accepted')).toEqual([]);
  };

  const ref = (n: number): MediaRef => ({
    mediaId: id(0x500 + n),
    sha256: n.toString(16).padStart(64, 'e'),
    mime: 'image/jpeg',
    type: 'image',
    sizeBytes: 7,
    capturedAt: NOW - 700_000,
    location: null,
    userId: world.userId,
    deviceId: world.deviceId,
  });
  /** The photo's bytes on the server, whole unless told otherwise. */
  const upload = async (photo: MediaRef, state: 'uploaded' | 'pending' = 'uploaded') => {
    const key = mediaStorageKey(world.tenantId, photo.mediaId);
    await new LocalDiskBlobStore(dir).put(key, new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
    await db
      .insertInto('media')
      .values({
        id: photo.mediaId,
        tenantId: world.tenantId,
        storeId: world.storeId,
        deviceId: world.deviceId,
        type: 'image',
        mimeType: 'image/jpeg',
        byteSize: 7n,
        sha256: photo.sha256,
        chunkSize: 262_144,
        chunksTotal: 1,
        capturedAt: BigInt(photo.capturedAt),
        capturedByUserId: world.userId,
        createdAt: BigInt(NOW),
        completedAt: state === 'uploaded' ? BigInt(NOW) : null,
        status: state === 'uploaded' ? 'complete' : 'receiving',
        storageKey: key,
      })
      .execute();
  };
  const finish = (photo: MediaRef) =>
    db
      .updateTable('media')
      .set({ status: 'complete', completedAt: BigInt(NOW) })
      .where('id', '=', photo.mediaId)
      .execute();

  /** Servisan `n` taken in, repaired, paid and handed back with its photos. */
  const servisan = async (
    n: number,
    photos: { intake?: 'uploaded' | 'pending'; handover?: 'uploaded' | 'pending' } = {},
  ) => {
    const ticketId = id(n * 0x10);
    const ticketNumber = formatTicketNumber(world.deviceId, n);
    const document = { kind: 'repair.ticket', id: ticketId, label: ticketNumber };
    const onTicket = (
      type: string,
      payload: Record<string, unknown>,
      schemaVersion?: number,
    ): OpSpec => ({
      type,
      entityType: 'repair_ticket',
      entityId: ticketId,
      payload,
      ...(schemaVersion === undefined ? {} : { schemaVersion }),
    });
    const intake = (['front', 'back', 'left', 'right', 'top', 'bottom'] as const).map(
      (slot, i) => ({ slot, label: null, ref: ref(n * 0x10 + i) }),
    );
    const handover = ref(n * 0x10 + 8);
    await push([
      {
        type: 'repair.customer_registered',
        entityType: 'repair_customer',
        entityId: id(n * 0x10 + 1),
        payload: { name: `Pelanggan ${String(n)}`, phone: null },
      },
      onTicket(
        'repair.ticket_opened',
        {
          ticketNumber,
          customerId: id(n * 0x10 + 1),
          device: { brand: 'Samsung', model: 'A14', color: 'Hitam', imei: null, passcode: null },
          complaint: 'Layar retak',
          intakeNotes: '',
          checklist: [{ item: 'screen', label: null, state: 'issue', note: '' }],
          peripherals: [],
          estimatedReadyAt: NOW + 86_400_000,
          quoteLines: [
            { lineId: id(n * 0x10 + 2), kind: 'part', description: 'LCD', amount: 600_000 },
          ],
          photos: intake,
          repairTypes: [],
          claimOf: null,
          ownershipVideo: null,
        },
        4,
      ),
      onTicket('repair.ticket_claimed', { from: null }, 2),
      onTicket('repair.work_photos_added', { stage: 'before', photos: [ref(n * 0x10 + 9)] }),
      onTicket('repair.work_started', {}, 2),
      onTicket('repair.work_photos_added', { stage: 'after', photos: [ref(n * 0x10 + 10)] }),
      onTicket('repair.marked_repaired', { note: '' }, 2),
      {
        type: 'money.charge_recorded',
        entityType: 'money_entry',
        entityId: id(n * 0x10 + 3),
        payload: { document, amount: 600_000, account: 'service_revenue' },
      },
      {
        type: 'money.payment_received',
        entityType: 'money_entry',
        entityId: id(n * 0x10 + 4),
        payload: { document, account: 'cash', amount: 600_000, reference: null, tendered: null },
      },
      onTicket(
        'repair.device_returned',
        {
          handoverPhoto: handover,
          signature: ref(n * 0x10 + 11),
          note: '',
          unpaidReason: null,
          checklist: [],
        },
        3,
      ),
    ]);
    await upload(intake[0]!.ref, photos.intake ?? 'uploaded');
    await upload(handover, photos.handover ?? 'uploaded');
    return { ticketId, handover, front: intake[0]!.ref, onTicket };
  };

  const flags = () =>
    db
      .selectFrom('conflicts')
      .select(['entityId', 'conflictKey', 'severity', 'authorsJson'])
      .where('conflictKey', 'in', [
        REPAIR_CONFLICT_KEY.handoverOtherPhone,
        REPAIR_CONFLICT_KEY.handoverNewDamage,
      ])
      .orderBy('entityId')
      .execute();
  const outcomes = async () =>
    Object.fromEntries(
      (await db.selectFrom('handoverPhotoChecks').select(['ticketId', 'outcome']).execute()).map(
        (row) => [row.ticketId, row.outcome],
      ),
    );

  return {
    world,
    clock,
    calls,
    surfaced,
    model,
    servisan,
    finish,
    push,
    flags,
    outcomes,
    run: () => checkHandoverPhotos(deps, world.tenantId),
  };
}

test('another phone and new damage are flagged on the servisan; the same phone is not', async () => {
  const s = await store(5101);
  const fine = await s.servisan(1);
  const other = await s.servisan(2);
  const damaged = await s.servisan(3);
  const looks: HandoverPhotoLook[] = [
    SAME,
    { samePhone: 'no', newDamage: 'unsure' },
    { samePhone: 'yes', newDamage: 'yes' },
  ];
  s.model.answer = () => Promise.resolve(looks.shift()!);

  await s.run();

  expect(await s.outcomes()).toEqual({
    [fine.ticketId]: 'fine',
    [other.ticketId]: 'flagged',
    [damaged.ticketId]: 'flagged',
  });
  expect(await s.flags()).toEqual([
    {
      entityId: other.ticketId,
      conflictKey: REPAIR_CONFLICT_KEY.handoverOtherPhone,
      severity: 'significant',
      authorsJson: JSON.stringify([s.world.userId]),
    },
    {
      entityId: damaged.ticketId,
      conflictKey: REPAIR_CONFLICT_KEY.handoverNewDamage,
      severity: 'significant',
      authorsJson: JSON.stringify([s.world.userId]),
    },
  ]);
  expect(s.surfaced).toHaveLength(2);
  // The store and the business pay, never a person.
  expect(s.calls).toEqual(
    [1, 2, 3].map(() => ({
      tenantId: s.world.tenantId,
      storeId: s.world.storeId,
      userId: null,
    })),
  );

  // Looked at once: a later run asks nothing and flags nothing more.
  await s.run();
  expect(s.calls).toHaveLength(3);
  expect(await s.flags()).toHaveLength(2);
});

test('a handover whose photo is still uploading waits', async () => {
  const s = await store(5102);
  const waiting = await s.servisan(1, { handover: 'pending' });

  await s.run();
  expect(s.calls).toHaveLength(0);
  expect(await s.outcomes()).toEqual({});

  await s.finish(waiting.handover);
  await s.run();
  expect(s.calls).toHaveLength(1);
  expect(await s.outcomes()).toEqual({ [waiting.ticketId]: 'fine' });
});

test('a handover whose intake photo is still on its way from another device waits for it', async () => {
  const s = await store(5108);
  const one = await s.servisan(1, { intake: 'pending' });
  await s.run();
  expect(await s.outcomes()).toEqual({});
  await s.finish(one.front);
  await s.run();
  expect(s.calls).toHaveLength(1);
  expect(await s.outcomes()).toEqual({ [one.ticketId]: 'fine' });
});

test('a spent budget leaves the handover for a later run', async () => {
  const s = await store(5103);
  const one = await s.servisan(1);
  s.model.answer = () => Promise.reject(new AiBudgetError('store', s.world.storeId));
  await s.run();
  expect(await s.outcomes()).toEqual({ [one.ticketId]: 'again' });

  s.model.answer = () => Promise.resolve({ samePhone: 'no', newDamage: 'no' });
  await s.run();
  expect(await s.outcomes()).toEqual({ [one.ticketId]: 'flagged' });
});

test('a pair no model can judge is asked about three times, then left', async () => {
  const s = await store(5104);
  const one = await s.servisan(1);
  s.model.answer = () => Promise.reject(new AiUnavailableError('no look', true));
  for (let n = 0; n < 5; n += 1) {
    await s.run();
    s.clock.now += 11 * 60_000;
  }
  expect(s.calls).toHaveLength(3);
  expect(await s.outcomes()).toEqual({ [one.ticketId]: 'unread' });
  expect(await s.flags()).toEqual([]);
});

test('only a clear answer raises anything, and another phone outranks damage', () => {
  expect(handoverPhotoVerdict({ samePhone: 'yes', newDamage: 'no' })).toBe('fine');
  expect(handoverPhotoVerdict({ samePhone: 'unsure', newDamage: 'unsure' })).toBe('fine');
  expect(handoverPhotoVerdict({ samePhone: 'unsure', newDamage: 'yes' })).toBe('newDamage');
  expect(handoverPhotoVerdict({ samePhone: 'no', newDamage: 'yes' })).toBe('otherPhone');
});
