// A server restored from a backup (sync/restored.ts): its log ends before changes this device sent
// and before changes it pulled. `RestoredServer` below keeps chains as the real server does (the
// next position or a gap) and answers a cursor from the lost stretch with what to put right.
import type { PullRequest, PushRequest, SignedOperation } from '@bolusi/schemas';
import { HELD_FOR_OWNER_REASON } from '@bolusi/schemas';
import { noblePort, opRowOf } from '@bolusi/test-support';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { insertOpLogRow, readSyncState, runPullPhase, runPushPhase } from '../../src/index.js';
import {
  countRows,
  deviceInfoOf,
  makeDevice,
  makeSignedNoteOp,
  openSyncHarness,
  prngFor,
  seedDeviceRegistry,
  uuidV4,
  uuidV7,
  type SyncHarness,
  type TestDevice,
} from './_fixtures.js';

const NOW = 1_726_000_000_000;
const RESUMED = 1_000_000;

let harness: SyncHarness;
let mine: TestDevice;
let other: TestDevice;
let scope: { tenantId: string; storeId: string; userId: string };
let halted: number;

beforeEach(async () => {
  harness = await openSyncHarness();
  const prng = prngFor(4711);
  mine = makeDevice(prng, 5);
  other = makeDevice(prng, 6);
  scope = { tenantId: uuidV4(prng), storeId: uuidV4(prng), userId: uuidV4(prng) };
  halted = 0;
  await seedDeviceRegistry(harness.db, [
    deviceInfoOf(mine, scope.storeId),
    deviceInfoOf(other, scope.storeId),
  ]);
});
afterEach(() => harness.close());

function opOf(device: TestDevice, seq: number): SignedOperation {
  const prng = prngFor(device === mine ? 100 + seq : 900 + seq);
  return makeSignedNoteOp({
    device,
    seq,
    timestamp: NOW + seq * 1000,
    ...scope,
    entityId: uuidV7(prng, NOW + seq),
    prng,
  });
}

type Status = 'local' | 'synced' | 'refused' | 'held' | 'cleared';

async function own(seq: number, status: Status): Promise<SignedOperation> {
  const op = opOf(mine, seq);
  const sent = status === 'synced' || status === 'cleared';
  await insertOpLogRow(harness.db, opRowOf(op), {
    syncStatus: sent ? 'synced' : 'local',
    syncedAt: sent ? NOW : null,
    arrivalSeq: null,
  });
  await harness.engine.applyAppendedOp(op);
  if (status === 'refused' || status === 'held') {
    const reason = status === 'held' ? HELD_FOR_OWNER_REASON : 'not allowed';
    await sql`
      UPDATE operations SET sync_status = 'rejected', rejection_code = 'PERMISSION_DENIED',
        rejection_reason = ${reason}, rejection_handled_at = 1 WHERE id = ${op.id}
    `.execute(harness.db);
    await harness.engine.refoldRefused(op);
  }
  if (status === 'cleared') {
    await sql`UPDATE operations SET signed_core_jcs = '' WHERE id = ${op.id}`.execute(harness.db);
  }
  return op;
}

/** Counts how the server is asked, and holds this device's chain up to `head`. */
class RestoredServer {
  readonly taken: number[] = [];
  readonly refusals: string[] = [];
  constructor(public head: number) {}

  push = async (request: PushRequest) => {
    const refused = new Set(request.refused?.map((refusal) => refusal.id));
    return {
      serverTime: NOW,
      results: request.ops.map((op) => {
        if (op.seq > this.head + 1) {
          return {
            id: op.id,
            status: 'rejected' as const,
            code: 'CHAIN_GAP',
            reason: 'gap',
            lastSeq: this.head,
          };
        }
        expect(op.seq).toBe(this.head + 1);
        this.head = op.seq;
        if (refused.has(op.id)) {
          this.refusals.push(op.id);
          return {
            id: op.id,
            status: 'rejected' as const,
            code: 'PERMISSION_DENIED',
            reason: 'not allowed',
          };
        }
        this.taken.push(op.seq);
        return { id: op.id, status: 'accepted' as const, serverSeq: RESUMED + op.seq };
      }),
    };
  };
}

const push = (server: RestoredServer, batchSize?: number) =>
  runPushPhase({
    db: harness.db,
    transport: { push: server.push, pull: () => Promise.reject(new Error('no pull')) },
    surface: harness.surface,
    clock: harness.clock,
    deviceId: mine.id,
    transaction: harness.transaction,
    refoldRefused: (op) => harness.engine.refoldRefused(op),
    refoldReinstated: (op) => harness.engine.refoldEntityOf(op),
    unitOf: () => undefined,
    onChainBroken: async () => {
      halted += 1;
    },
    ...(batchSize === undefined ? {} : { batchSize }),
  });

const pull = (reply: (request: PullRequest) => object) =>
  runPullPhase({
    db: harness.db,
    transaction: harness.transaction,
    transport: {
      push: () => Promise.reject(new Error('no push')),
      pull: async (request) =>
        ({
          ops: [],
          nextCursor: request.cursor,
          hasMore: false,
          serverTime: NOW,
          ...reply(request),
        }) as never,
    },
    surface: harness.surface,
    crypto: noblePort,
    clock: harness.clock,
    applyPulledOp: (op) => harness.engine.applyPulledOp(op),
    own: {
      deviceId: mine.id,
      onUnsendable: async () => {
        halted += 1;
      },
    },
    readScope: {
      registry: { types: () => [], readPermissionFor: () => null } as never,
      refold: (record) => harness.engine.refoldEntityOf(record),
      catchUpWatermarks: () => harness.engine.catchUpPulledWatermarks(),
    },
  });

async function statuses(): Promise<Record<number, string>> {
  const rows = await sql<{ seq: number; status: string }>`
    SELECT seq, sync_status AS status FROM operations WHERE device_id = ${mine.id} ORDER BY seq
  `.execute(harness.db);
  return Object.fromEntries(rows.rows.map((row) => [row.seq, row.status]));
}

describe('a push meets a server whose copy of the chain ends earlier', () => {
  it('sends everything after it again, in order, and then the new change', async () => {
    for (let seq = 1; seq <= 6; seq += 1) await own(seq, seq === 6 ? 'local' : 'synced');
    const server = new RestoredServer(2);

    const result = await push(server, 2);

    expect(server.taken).toEqual([3, 4, 5, 6]);
    expect(result).toMatchObject({ synced: 4, gapped: false, halted: false });
    expect(new Set(Object.values(await statuses()))).toEqual(new Set(['synced']));
  });

  it('a change refused before the backup only fills its place, and stays refused and handled', async () => {
    await own(1, 'synced');
    await own(2, 'synced');
    const refused = await own(3, 'refused');
    await own(4, 'refused');
    await own(5, 'synced');
    await own(6, 'local');
    const server = new RestoredServer(1);

    await push(server, 2);

    expect(server.taken).toEqual([2, 5, 6]);
    expect(server.refusals).toContain(refused.id);
    expect(server.head).toBe(6);
    expect(await statuses()).toMatchObject({ 3: 'rejected', 4: 'rejected', 6: 'synced' });
    const row = await sql<{ handled: number }>`
      SELECT rejection_handled_at AS handled FROM operations WHERE id = ${refused.id}
    `.execute(harness.db);
    expect(row.rows[0]?.handled).toBe(1);
    expect((await readSyncState(harness.db)).resendRefusedAfter).toBeNull();
  });

  it('refused changes at the end of the chain are filled in before the next new one', async () => {
    await own(1, 'synced');
    await own(2, 'refused');
    await own(3, 'refused');
    await own(4, 'local');
    const server = new RestoredServer(1);

    await push(server);

    expect(server.taken).toEqual([4]);
    expect(server.head).toBe(4);
  });

  it('a change that waited for the owner is judged again, and counts here again until then', async () => {
    await own(1, 'synced');
    const held = await own(2, 'held');
    await own(3, 'local');
    expect(await countRows(harness.db, 'notes')).toBe(2);
    const server = new RestoredServer(1);

    await push(server);

    expect(server.taken).toEqual([2, 3]);
    expect(server.refusals).not.toContain(held.id);
    expect(await countRows(harness.db, 'notes')).toBe(3);
  });

  it('a change whose text is gone cannot be sent: push stops and the rest waits to be carried over', async () => {
    await own(1, 'synced');
    await own(2, 'cleared');
    await own(3, 'synced');
    await own(4, 'local');
    const server = new RestoredServer(1);

    const result = await push(server);

    expect(result.halted).toBe(true);
    expect(halted).toBe(1);
    expect(server.taken).toEqual([]);
    expect(await statuses()).toEqual({ 1: 'synced', 2: 'synced', 3: 'local', 4: 'local' });
  });

  it('files of the changes sent again go up again, those cleaned off the device excepted', async () => {
    const op = await own(1, 'synced');
    const kept = await own(2, 'synced');
    await own(3, 'local');
    const media = (id: string, attached: string, path: string | null) =>
      sql`
      INSERT INTO media_items (id, tenant_id, store_id, captured_by_user_id, device_id, type,
        mime_type, byte_size, sha256, captured_at, local_path, attached_to_operation_id,
        upload_status, uploaded_at)
      VALUES (${id}, 't', 's', 'u', ${mine.id}, 'image', 'image/jpeg', 10, 'x', ${NOW}, ${path},
        ${attached}, 'uploaded', ${NOW})
    `.execute(harness.db);
    await media('on-server', op.id, 'a');
    await media('lost', kept.id, 'b');
    await media('cleaned', kept.id, null);

    const seen: string[] = [];
    const server = new RestoredServer(1);
    const first = server.push;
    server.push = async (request) => {
      const rows = await sql<{ id: string }>`
        SELECT id FROM media_items WHERE upload_status = 'pending'
      `.execute(harness.db);
      seen.push(rows.rows.map((row) => row.id).join());
      return first(request);
    };
    await push(server);

    expect(seen).toEqual(['', 'lost']);
  });

  it('a gap that names no lost change ends the phase as before', async () => {
    await own(1, 'synced');
    await own(2, 'local');
    const server = new RestoredServer(1);
    const calls: number[] = [];
    server.push = async (request) => {
      calls.push(request.ops.length);
      return {
        serverTime: NOW,
        results: request.ops.map((op) => ({
          id: op.id,
          status: 'rejected' as const,
          code: 'CHAIN_GAP',
          reason: 'waits',
        })),
      } as never;
    };

    expect(await push(server)).toMatchObject({ gapped: true, halted: false });
    expect(calls).toEqual([1]);
    expect(await statuses()).toMatchObject({ 2: 'local' });
  });
});

describe('a pull meets a server whose log ends before its cursor', () => {
  const seedPulled = async (count: number): Promise<SignedOperation[]> => {
    const ops = Array.from({ length: count }, (_, i) => opOf(other, i + 1));
    await pull(() => ({ ops, nextCursor: 40 }));
    expect(await countRows(harness.db, 'notes')).toBe(count);
    return ops;
  };
  const restored = { lastSeq: 1, kept: {} as Record<string, number>, lastOpAt: NOW };

  it('drops what the server lost, starts from where the backup ends, and queues its own again', async () => {
    const [, second, third] = await seedPulled(3);
    await own(1, 'synced');
    await own(2, 'synced');
    const cursors: number[] = [];

    const result = await pull((request) => {
      cursors.push(request.cursor);
      if (request.cursor === 40) {
        return {
          nextCursor: 20,
          hasMore: true,
          restored: { ...restored, kept: { [other.id]: 1 } },
        };
      }
      // The other device has sent its second change again; the third is still on its way.
      return { ops: [second], nextCursor: RESUMED + 1 };
    });

    expect(cursors).toEqual([40, 20]);
    expect(result.requeued).toBe(true);
    expect(await statuses()).toEqual({ 1: 'synced', 2: 'local' });
    const held = await sql<{ id: string }>`
      SELECT id FROM operations WHERE device_id = ${other.id}
    `.execute(harness.db);
    expect(held.rows.map((row) => row.id)).not.toContain(third!.id);
    expect(held.rows).toHaveLength(2);
    // The other device's two and this one's two.
    expect(await countRows(harness.db, 'notes')).toBe(4);
    expect((await readSyncState(harness.db)).cursor).toBe(RESUMED + 1);

    await pull(() => ({ ops: [third], nextCursor: RESUMED + 2 }));
    expect(await countRows(harness.db, 'notes')).toBe(5);
  });

  it("a device the backup does not know keeps none of its changes, and the server's new ones take their chain positions", async () => {
    await seedPulled(2);
    // Same device, same position, another change: what a restored server's own chain looks like.
    const again = { ...opOf(other, 1) };
    const prng = prngFor(31);
    const fresh = makeSignedNoteOp({
      device: other,
      seq: 1,
      timestamp: again.timestamp,
      ...scope,
      entityId: uuidV7(prng, NOW),
      prng,
    });

    await pull((request) =>
      request.cursor === 40
        ? { nextCursor: 0, hasMore: true, restored }
        : { ops: [fresh], nextCursor: RESUMED },
    );

    expect(await countRows(harness.db, 'notes')).toBe(1);
  });

  it('the loop pushes what went back on the queue right after the pull', async () => {
    await own(1, 'synced');
    await own(2, 'synced');
    await sql`UPDATE sync_state SET pull_cursor = 40`.execute(harness.db);
    harness.transport.scriptPull({
      ops: [],
      nextCursor: 20,
      hasMore: true,
      serverTime: NOW,
      restored,
    });
    harness.transport.scriptPush(() => ({
      serverTime: NOW,
      results: [{ id: opOf(mine, 2).id, status: 'accepted', serverSeq: RESUMED }],
    }));
    const loop = await harness.makeLoop({ deviceId: mine.id });

    loop.requestSync('periodic');
    await loop.settle();

    expect(harness.transport.pushes.map((request) => request.ops.map((op) => op.seq))).toEqual([
      [2],
    ]);
    expect(await statuses()).toEqual({ 1: 'synced', 2: 'synced' });
  });
});
