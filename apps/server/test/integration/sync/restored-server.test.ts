// A server restored from a backup (docs/architecture.md "A restored server"): what it answers to
// devices that had sent and pulled past the end of that backup, over the real app and database.
// The loss is made here by taking the log back to an earlier point, as the database's owner, and
// recording the restore exactly as deploy/restore.sh does.
import { DomainError, refuseUnlessHappened, RuleRefusal } from '@bolusi/core';
import type { PullResponse, PushResponse, SignedOperation } from '@bolusi/schemas';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import type { OpRegistry } from '../../../src/oplog/index.js';
import {
  RESTORED_WAIT_MAX_MS,
  RESTORED_WAIT_MS,
  RESTORED_WAIT_REASON,
} from '../../../src/oplog/pipeline.js';
import { testRegistry } from '../oplog/helpers.js';
import { makeSyncHarness, type SeededDevice, type SyncHarness } from './helpers.js';

/**
 * A note titled `after:<title>` builds on the note of that title, which must be here first; one
 * titled `without:<title>` names it, and stands even when it never comes.
 */
const registry: OpRegistry = Object.create(testRegistry, {
  checkRule: {
    value: async (op: SignedOperation, ctx: Parameters<OpRegistry['checkRule']>[1]) => {
      const title = String(op.payload['title'] ?? '');
      const [how, named] = title.split(':');
      if (named === undefined) return;
      const found = await sql`
        SELECT 1 FROM operations WHERE payload->>'title' = ${named}
      `.execute(ctx.db as never);
      if (found.rows.length > 0) return;
      if (how === 'after') throw new DomainError('INVALID_TRANSITION', { title });
      refuseUnlessHappened(ctx, new RuleRefusal('ENTITY_NOT_FOUND', 'notes.refusal.missing'));
    },
  },
}) as OpRegistry;

let h: SyncHarness;
let a: SeededDevice;
let b: SeededDevice;

beforeEach(async () => {
  h = await makeSyncHarness({ registry });
  a = await h.seedDevice(1);
  b = await h.seedDeviceIn(a.world.tenantId, a.world.storeId, 2);
});
afterEach(() => h.close());

const note = (device: SeededDevice, title: string) =>
  device.builder.append({
    type: 'notes.note_created',
    entityType: 'note',
    payload: { title, body: 'b' },
  });

async function push(
  device: SeededDevice,
  ops: readonly SignedOperation[],
  refused?: readonly { id: string; code: string; reason: string }[],
): Promise<PushResponse['results']> {
  const res = await h.app.request('http://srv.test/v1/sync/push', {
    method: 'POST',
    headers: { Authorization: device.auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: device.world.deviceId, ops, refused }),
  });
  expect(res.status).toBe(200);
  return ((await res.json()) as PushResponse).results;
}

async function pull(device: SeededDevice, cursor: number): Promise<PullResponse> {
  const res = await h.pull(device.auth, { cursor, devicesDirectoryVersion: 0 });
  expect(res.status).toBe(200);
  return (await res.json()) as PullResponse;
}

/** The server comes back from a backup that ends at `through`. */
async function restore(through: number): Promise<void> {
  await h.deliveries.flush();
  await h.db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`DELETE FROM notes WHERE id IN
      (SELECT entity_id FROM operations WHERE server_seq > ${through})`.execute(trx);
    await sql`DELETE FROM operations WHERE server_seq > ${through}`.execute(trx);
    await sql`DELETE FROM refused_operations`.execute(trx);
    await sql`UPDATE tenant_op_counters SET next_server_seq = ${through + 1}`.execute(trx);
    await sql`UPDATE devices d SET last_pull_cursor = 0,
        last_seq = COALESCE((SELECT max(seq) FROM operations WHERE device_id = d.id), 0),
        last_hash = (SELECT hash FROM operations WHERE device_id = d.id ORDER BY seq DESC LIMIT 1)
    `.execute(trx);
  });
  await sql`SELECT record_log_restore(${h.clock.now()})`.execute(h.db);
}

const statusesOf = (results: PushResponse['results']) =>
  results.map((result) => result.code ?? result.status);

describe('a server restored from a backup', () => {
  test('tells a device how far its chain goes, and takes the lost changes again', async () => {
    const ops = [a.builder.genesis(), note(a, 'one'), note(a, 'two'), note(a, 'three')];
    await push(a, ops.slice(0, 3));
    await restore(2);

    const gap = await push(a, [ops[3]!]);
    expect(gap).toMatchObject([{ code: 'CHAIN_GAP', lastSeq: 2 }]);

    const again = await push(a, ops.slice(2));
    expect(statusesOf(again)).toEqual(['accepted', 'accepted']);
    // Far above every number the lost changes had.
    expect(again[0]!.serverSeq).toBe(1_000_003);
  });

  test('a reader past the end of the backup starts from there and learns what each device kept', async () => {
    await push(a, [a.builder.genesis(), note(a, 'one')]);
    await push(b, [b.builder.genesis()]);
    const lost = note(b, 'lost');
    await push(b, [lost]);
    expect((await pull(a, 0)).nextCursor).toBe(4);
    await restore(3);

    const answer = await pull(a, 4);
    expect(answer).toMatchObject({
      ops: [],
      nextCursor: 3,
      hasMore: true,
      restored: {
        lastSeq: 2,
        kept: { [a.world.deviceId]: 2, [b.world.deviceId]: 1 },
        lastOpAt: h.clock.now(),
      },
    });
    // The old cursor counts for nothing the device could have known.
    const cursor = await h.db
      .selectFrom('devices')
      .select('lastPullCursor')
      .where('id', '=', a.world.deviceId)
      .executeTakeFirstOrThrow();
    expect(Number(cursor.lastPullCursor)).toBe(0);

    await push(b, [lost]);
    const next = await pull(a, 3);
    expect(next.restored).toBeUndefined();
    expect(next.ops.map((op) => op.id)).toEqual([lost.id]);
    // From here on the reader is past the restore, and one that never went past the backup is too.
    expect((await pull(a, next.nextCursor)).restored).toBeUndefined();
    expect((await pull(b, 2)).restored).toBeUndefined();
  });

  test('a device that missed two restores is taken back through both', async () => {
    await push(a, [a.builder.genesis(), note(a, 'one'), note(a, 'two')]);
    await restore(1);
    const more = [b.builder.genesis(), note(b, 'b one')];
    await push(b, more);
    await restore(1_000_002);

    const first = await pull(a, 3);
    expect(first.nextCursor).toBe(1);
    expect(first.restored?.kept).toEqual({ [a.world.deviceId]: 1 });
    // A reader from between the two learns of the second.
    expect((await pull(b, 1_000_003)).nextCursor).toBe(1_000_002);
  });

  test('a change refused before the backup keeps its refusal and only fills its place', async () => {
    const ops = [a.builder.genesis(), note(a, 'recorded twice since'), note(a, 'next')];
    const results = await push(a, ops, [
      { id: ops[1]!.id, code: 'PERMISSION_DENIED', reason: 'refused then' },
    ]);
    expect(results).toMatchObject([
      { status: 'accepted' },
      { code: 'PERMISSION_DENIED', reason: 'refused then' },
      { status: 'accepted' },
    ]);
    const kept = await h.db.selectFrom('refusedOperations').select(['id', 'code']).execute();
    expect(kept).toEqual([{ id: ops[1]!.id, code: 'PERMISSION_DENIED' }]);
  });

  test('a change that builds on one still on another device waits for it, then is judged', async () => {
    const [genesisA, genesisB] = [a.builder.genesis(), b.builder.genesis()];
    await push(a, [genesisA]);
    await push(b, [genesisB]);
    const repaired = note(b, 'repaired');
    const handed = note(a, 'after:repaired');
    const later = note(a, 'later');
    await push(b, [repaired]);
    await push(a, [handed, later]);
    await restore(2);

    const early = await push(a, [handed, later]);
    expect(statusesOf(early)).toEqual(['CHAIN_GAP', 'CHAIN_GAP']);
    expect(early[0]).toMatchObject({ reason: RESTORED_WAIT_REASON });
    expect(early[0]!.lastSeq).toBeUndefined();

    expect(statusesOf(await push(b, [repaired]))).toEqual(['accepted']);
    expect(statusesOf(await push(a, [handed, later]))).toEqual(['accepted', 'accepted']);
  });

  test('a change that stands without the record it names waits for it all the same, then stands', async () => {
    const [genesisA, genesisB] = [a.builder.genesis(), b.builder.genesis()];
    await push(a, [genesisA]);
    await push(b, [genesisB]);
    const back = note(b, 'back');
    const paid = note(a, 'without:back');
    const lone = note(a, 'without:never');
    await push(b, [back]);
    await push(a, [paid]);
    await restore(2);

    expect((await push(a, [paid]))[0]).toMatchObject({ reason: RESTORED_WAIT_REASON });
    expect(statusesOf(await push(b, [back]))).toEqual(['accepted']);
    h.clock.set(h.clock.now() + RESTORED_WAIT_MAX_MS + 1);
    expect(statusesOf(await push(a, [paid, lone]))).toEqual(['accepted', 'accepted']);
  });

  test('it does not wait for ever, nor for a change made after the restore', async () => {
    await push(a, [a.builder.genesis()]);
    await push(b, [b.builder.genesis()]);
    const handed = note(a, 'after:never');
    await restore(2);

    const fresh = b.builder.append({
      type: 'notes.note_created',
      entityType: 'note',
      payload: { title: 'after:never', body: 'b' },
      timestamp: h.clock.now() + 1,
    });
    expect(statusesOf(await push(b, [fresh]))).toEqual(['RULE_VIOLATED']);

    expect(statusesOf(await push(a, [handed]))).toEqual(['CHAIN_GAP']);
    expect(statusesOf(await push(b, [note(b, 'the first to arrive')]))).toEqual(['accepted']);
    h.clock.advance(RESTORED_WAIT_MS);
    expect(statusesOf(await push(a, [handed]))).toEqual(['RULE_VIOLATED']);
  });

  test('a shop that opens long after the restore still gets the whole wait', async () => {
    await push(a, [a.builder.genesis()]);
    await push(b, [b.builder.genesis()]);
    const handed = note(a, 'after:repaired');
    await restore(2);

    h.clock.advance(RESTORED_WAIT_MAX_MS - RESTORED_WAIT_MS);
    expect(statusesOf(await push(a, [handed]))).toEqual(['CHAIN_GAP']);
    expect(statusesOf(await push(b, [note(b, 'repaired')]))).toEqual(['accepted']);
    expect(statusesOf(await push(a, [handed]))).toEqual(['accepted']);
  });

  test('the wait ends a day after the restore when nothing else ever arrives', async () => {
    await push(a, [a.builder.genesis()]);
    const handed = note(a, 'after:never');
    await restore(1);
    h.clock.advance(RESTORED_WAIT_MAX_MS - 1);
    expect(statusesOf(await push(a, [handed]))).toEqual(['CHAIN_GAP']);
    h.clock.advance(1);
    expect(statusesOf(await push(a, [handed]))).toEqual(['RULE_VIOLATED']);
  });

  test('devices stuck on one another give up the oldest change first, and lose no other', async () => {
    await push(a, [a.builder.genesis()]);
    await push(b, [b.builder.genesis()]);
    const at = h.clock.now();
    const dated = (device: SeededDevice, title: string, timestamp: number) =>
      device.builder.append({
        type: 'notes.note_created',
        entityType: 'note',
        payload: { title, body: 'b' },
        timestamp,
      });
    const lost = dated(a, 'after:never', at + 1);
    const opened = dated(a, 'opened', at + 2);
    const claimed = dated(b, 'after:opened', at + 3);
    h.clock.advance(10);
    await restore(2);

    h.clock.advance(RESTORED_WAIT_MAX_MS - 60_000);
    expect(statusesOf(await push(a, [lost, opened]))).toEqual(['CHAIN_GAP', 'CHAIN_GAP']);
    expect(statusesOf(await push(b, [claimed]))).toEqual(['CHAIN_GAP']);
    // The wait is over and B asks first, but A is still at an older change.
    h.clock.advance(60_000);
    expect(statusesOf(await push(b, [claimed]))).toEqual(['CHAIN_GAP']);
    expect(statusesOf(await push(a, [lost, opened]))).toEqual(['RULE_VIOLATED', 'accepted']);
    expect(statusesOf(await push(b, [claimed]))).toEqual(['accepted']);
  });
});
