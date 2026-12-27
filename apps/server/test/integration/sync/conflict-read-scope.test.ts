// A conflict is read with the changes it names (owner decision 2026-12-11): a device whose people
// may not read a change gets neither the conflict about it nor its acknowledgement, nor a push
// about it; a catch-up for a newly readable permission brings them; an owner signed in on the
// store's shared device reads them online with the rest of what only they read.
// Real Postgres, real routes, the production op registry's read permissions.
import { PLATFORM_ENTITY, PLATFORM_OP, PLATFORM_PERMISSION } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { MONEY_CONFLICT_KEY, MONEY_PERMISSION } from '@bolusi/modules/money';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import type { PullResponse, SignedOperation } from '@bolusi/schemas';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { resolveDeps } from '../../../src/deps.js';
import { serverCryptoPort } from '../../../src/oplog/crypto.js';
import { appendSystemOp } from '../../../src/oplog/system-op.js';
import { sendConflictSurfaced } from '../../../src/push/fanout.js';
import { ChatPacer } from '../../../src/push/chat-pace.js';
import { runPull } from '../../../src/sync/pull.js';
import { uuidv7 } from '../../../src/uuidv7.js';
import { makeSyncHarness, type SeededDevice, type SyncHarness } from './helpers.js';

let h: SyncHarness;
beforeEach(async () => {
  h = await makeSyncHarness();
});
afterEach(async () => {
  await h.close();
});

const NOTES_READ = 'notes.read';
const READ_SCOPE = resolveDeps({ forTenant: () => Promise.reject(new Error('unused')) }).readScope;

async function pullJson(res: Response): Promise<PullResponse> {
  expect(res.status).toBe(200);
  return (await res.json()) as PullResponse;
}

/** Take `permission` away from every staff role of the tenant (an owner editing roles). */
async function revokeFromStaff(tenantId: string, permission: string): Promise<void> {
  await h.db
    .deleteFrom('rolePermissions')
    .where('tenantId', '=', tenantId)
    .where('permissionId', '=', permission)
    .where('roleId', 'in', (eb) =>
      eb
        .selectFrom('roles')
        .select('id')
        .where('tenantId', '=', tenantId)
        .where('scopeType', '=', 'store'),
    )
    .execute();
}

/** The store's owner PC pushes its sign-in and a note; a second shared device reads the store. */
async function store(seed: number) {
  const writer = await h.seedDevice(seed);
  const reader = await h.seedDeviceIn(writer.world.tenantId, writer.world.storeId, seed + 1);
  const system = await h.seedDeviceIn(writer.world.tenantId, null, seed + 2, { kind: 'system' });
  const genesis = writer.builder.genesis();
  const note = writer.builder.append({
    type: 'notes.note_created',
    entityType: 'note',
    payload: { title: 't', body: 'b' },
  });
  const res = await h.push(writer.auth, writer.world.deviceId, [genesis, note]);
  expect(res.status).toBe(200);
  return { writer, reader, system, genesis, note };
}

/** Append a system op, as the server's conflict detection does. */
async function systemOp(
  system: SeededDevice,
  storeId: string,
  type: string,
  entityId: string,
  schemaVersion: number,
  payload: Record<string, unknown>,
): Promise<SignedOperation> {
  return h.forTenant(system.world.tenantId, async (db: TenantDb) => {
    const { op } = await appendSystemOp(
      db,
      { crypto: serverCryptoPort, now: () => h.clock.now(), newId: uuidv7 },
      {
        tenantId: system.world.tenantId,
        systemDeviceId: system.world.deviceId,
        systemUserId: system.world.userId,
        systemDevicePublicKey: system.world.publicKey,
        sign: (hash) => serverCryptoPort.sign(hash, system.world.secretKey),
        storeId,
        otherStoreId: null,
        type,
        entityType: PLATFORM_ENTITY.conflict,
        entityId,
        schemaVersion,
        payload,
        timestamp: h.clock.now(),
      },
    );
    return op;
  });
}

/** A conflict about `subject`, and its acknowledgement. Returns the conflict id. */
async function flag(system: SeededDevice, subject: SignedOperation): Promise<string> {
  const conflictId = uuidv7();
  await systemOp(system, subject.storeId as string, PLATFORM_OP.conflictDetected, conflictId, 4, {
    entityType: subject.entityType,
    entityId: subject.entityId,
    conflictKey: MONEY_CONFLICT_KEY.beforeCount,
    severity: 'significant',
    opAId: subject.id,
    opBId: subject.id,
    authors: [subject.userId],
    nota: null,
    deviceSyncedAt: null,
  });
  await systemOp(
    system,
    subject.storeId as string,
    PLATFORM_OP.conflictAcknowledged,
    conflictId,
    1,
    {
      note: null,
    },
  );
  return conflictId;
}

/** The conflict ids a pull carries, detections and acknowledgements apart. */
function conflictsIn(body: Pick<PullResponse, 'ops'>) {
  const of = (type: string) =>
    body.ops
      .filter((op) => op.type === type)
      .map((op) => op.entityId)
      .sort();
  return {
    detected: of(PLATFORM_OP.conflictDetected),
    acknowledged: of(PLATFORM_OP.conflictAcknowledged),
  };
}

describe('a conflict goes only where the changes it names may be read', () => {
  test('a device that reads the change gets the conflict and its acknowledgement', async () => {
    const s = await store(9301);
    const aboutNote = await flag(s.system, s.note);
    const aboutSignIn = await flag(s.system, s.genesis);

    const body = await pullJson(
      await h.pull(s.reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    const both = [aboutNote, aboutSignIn].sort();
    expect(conflictsIn(body)).toEqual({ detected: both, acknowledged: both });
  });

  test('a device that may not read the change gets neither; one about what it reads still comes', async () => {
    const s = await store(9311);
    await flag(s.system, s.note);
    const aboutSignIn = await flag(s.system, s.genesis);
    await revokeFromStaff(s.writer.world.tenantId, NOTES_READ);

    const body = await pullJson(
      await h.pull(s.reader.auth, { cursor: 0, devicesDirectoryVersion: 0 }),
    );
    expect(body.readSet).not.toContain(NOTES_READ);
    expect(conflictsIn(body)).toEqual({ detected: [aboutSignIn], acknowledged: [aboutSignIn] });
  });

  test('a catch-up for a newly readable permission brings the conflicts about its changes', async () => {
    const s = await store(9321);
    const aboutNote = await flag(s.system, s.note);
    await flag(s.system, s.genesis);

    const catchUp = await pullJson(
      await h.pull(s.reader.auth, {
        cursor: 0,
        devicesDirectoryVersion: 0,
        backfill: { reads: [NOTES_READ], through: 1_000 },
      }),
    );
    expect(catchUp.ops.map((op) => op.id)).toContain(s.note.id);
    expect(conflictsIn(catchUp)).toEqual({ detected: [aboutNote], acknowledged: [aboutNote] });
  });

  test('an owner signed in on the shared device reads every conflict of the store online', async () => {
    const s = await store(9331);
    const aboutNote = await flag(s.system, s.note);
    const aboutSignIn = await flag(s.system, s.genesis);
    await revokeFromStaff(s.writer.world.tenantId, NOTES_READ);

    const owner = await runPull(
      { forTenant: h.forTenant, now: () => h.clock.now(), readScope: READ_SCOPE },
      {
        deviceId: s.reader.world.deviceId,
        tenantId: s.reader.world.tenantId,
        storeId: s.reader.world.storeId,
        personUserId: s.writer.world.userId,
      },
      { cursor: 0, devicesDirectoryVersion: 0, limit: 500 },
    );
    expect(owner.readSet).toContain(NOTES_READ);
    // Their person store holds the conflicts whole, in place of the device's.
    const both = [aboutNote, aboutSignIn].sort();
    expect(conflictsIn(owner)).toEqual({ detected: both, acknowledged: both });
  });

  test('the conflict push reaches only people who may read the change', async () => {
    const s = await store(9341);
    const { tenantId, storeId } = s.writer.world;
    // Signed in on the shared reader: they may check every flag, but not read notes.
    const manager = uuidv7();
    const roleId = uuidv7();
    await h.db
      .insertInto('users')
      .values({ id: manager, tenantId, name: 'Rina', status: 'active', createdAt: 1 })
      .execute();
    await h.db
      .insertInto('roles')
      .values({ id: roleId, tenantId, name: 'Pemeriksa', scopeType: 'store', createdAt: 1 })
      .execute();
    await h.db
      .insertInto('rolePermissions')
      .values(
        [
          PLATFORM_PERMISSION.conflictView,
          PLATFORM_PERMISSION.conflictAcknowledge,
          MONEY_PERMISSION.read,
          MONEY_PERMISSION.refund,
          REPAIR_PERMISSION.read,
        ].map((permissionId) => ({ tenantId, roleId, permissionId })),
      )
      .execute();
    await h.db.insertInto('userStores').values({ tenantId, userId: manager, storeId }).execute();
    await h.db
      .insertInto('userRoles')
      .values({ tenantId, userId: manager, storeId, roleId })
      .execute();
    await h.db
      .insertInto('personSessions')
      .values({
        id: uuidv7(),
        tenantId,
        deviceId: s.reader.world.deviceId,
        userId: manager,
        tokenHash: 'reader-session',
        createdAt: BigInt(h.clock.now() - 1),
        expiresAt: BigInt(h.clock.now() + 3_600_000),
        revokedAt: null,
      })
      .execute();
    const aboutNote = await flag(s.system, s.note);
    await revokeFromStaff(s.writer.world.tenantId, NOTES_READ);
    // The writer is the owner's own phone (personal): it reads notes; the shared reader does not.
    await h.db
      .updateTable('devices')
      .set({ personalUserId: s.writer.world.userId })
      .where('id', '=', s.writer.world.deviceId)
      .execute();
    for (const device of [s.writer, s.reader]) {
      await h.db
        .insertInto('pushTokens')
        .values({
          id: uuidv7(),
          tenantId: device.world.tenantId,
          deviceId: device.world.deviceId,
          userId: null,
          expoPushToken: `ExponentPushToken[${device.world.deviceId}]`,
          updatedAt: 1,
        })
        .execute();
    }

    // The server's own projection of the flag, which the push pipeline writes with it.
    await h.db
      .insertInto('conflicts')
      .values({
        id: aboutNote,
        tenantId,
        storeId,
        entityType: s.note.entityType,
        entityId: s.note.entityId,
        conflictKey: MONEY_CONFLICT_KEY.beforeCount,
        severity: 'significant',
        status: 'surfaced',
        opAId: s.note.id,
        opBId: s.note.id,
        detectedAt: 1,
      })
      .execute();
    const tell = () =>
      sendConflictSurfaced(
        {
          forTenant: h.forTenant,
          pushPort: h.pushPort,
          liveConnections: { isConnected: () => false } as never,
          coalescer: { claim: () => true } as never,
          chatPacer: new ChatPacer(),
          receiptScheduler: { schedule: () => undefined },
          now: () => h.clock.now(),
        },
        { conflictId: aboutNote, tenantId, storeId, category: 'conflict' },
        READ_SCOPE,
      );
    await tell();
    expect(h.pushPort.allSent.map((m) => m.deviceId)).toEqual([s.writer.world.deviceId]);

    // Given the notes to read, they are told too.
    await h.db
      .insertInto('rolePermissions')
      .values({ tenantId, roleId, permissionId: NOTES_READ })
      .execute();
    h.pushPort.sends.length = 0;
    await tell();
    expect(h.pushPort.allSent.map((m) => m.deviceId).sort()).toEqual(
      [s.writer.world.deviceId, s.reader.world.deviceId].sort(),
    );
  });
});
