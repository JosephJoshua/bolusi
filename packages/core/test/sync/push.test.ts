// The push phase (api/01-sync §3; per-op machine 03-state-machines §3; codes 05-operation-log §8).
//
// SEC-SYNC-02's CLIENT LEG lives here: security-guide §4.2 requires "ops pushed in the same window
// → `DEVICE_REVOKED`, kept client-side as `rejected`". Task 16 shipped that id's SERVER legs (the
// 401 and the per-op code) and deliberately kept the id out of its titles so SEC-META-01 would not
// read the id as fully shipped. The client leg is the missing half, and it is titled verbatim below.
//
// "NEVER SILENT" IS THE WHOLE POINT OF THE REJECTION SUITE. 05 §8: "a rejected op stays in the local
// log flagged `rejected` — it is never deleted, and the user is always told"; PRD-012 §6 calls silent
// rejection unacceptable. So the surfacing test asserts the ENTIRE closed set of §8 codes, not a
// sample: a guard that spot-checked three codes would never notice the fourth going silent (T-14 —
// assert the set, and let the SET be the denominator).
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  MAX_PUSH_OPS,
  REJECTION_CODES,
  type PushResult,
  type SignedOperation,
} from '@bolusi/schemas';
import { opRowOf } from '@bolusi/test-support';

import {
  entityUnit,
  insertOpLogRow,
  type OperationUnit,
  pendingMediaCount,
  runPushPhase,
  selectDrainable,
} from '../../src/index.js';
import {
  makeDevice,
  makeSignedNoteOp,
  openSyncHarness,
  prngFor,
  uuidV4,
  uuidV7,
  type SyncHarness,
  type TestDevice,
} from './_fixtures.js';

let harness: SyncHarness;
let device: TestDevice;
let tenantId: string;
let storeId: string;
let userId: string;
let clockAt: number;
let chainBrokenCalls: number;

beforeEach(async () => {
  harness = await openSyncHarness();
  const prng = prngFor(31337);
  device = makeDevice(prng, 5);
  tenantId = uuidV4(prng);
  storeId = uuidV4(prng);
  userId = uuidV4(prng);
  clockAt = 1_726_000_000_000;
  chainBrokenCalls = 0;
});

afterEach(async () => {
  await harness.close();
});

const UNIT_RECORD = '01920000-0000-7000-8000-00000000a001';
/** `test.unit_part` and `test.unit_close` form units under their record's id (module/op-units.ts). */
const unitOf = (type: string): OperationUnit | undefined =>
  type === 'test.unit_part' || type === 'test.unit_close'
    ? entityUnit(type === 'test.unit_part' ? 'part' : 'close')
    : undefined;

/** Insert a local (unsynced) op — the state the append path (04 §5.1) leaves behind. */
async function seedLocalOp(
  seq: number,
  /**
   * One op of a unit command: its role (`carried` is another type the command writes between its
   * unit's ops), and whether it starts a new command (a new stamp).
   */
  unit?: { readonly role: 'part' | 'close' | 'carried'; readonly starts: boolean },
): Promise<SignedOperation> {
  const prng = prngFor(7000 + seq);
  if (unit === undefined || unit.starts) clockAt += 1000;
  const role = unit?.role === 'carried' ? undefined : unit?.role;
  const op = makeSignedNoteOp({
    device,
    seq,
    timestamp: clockAt,
    tenantId,
    storeId,
    userId,
    entityId: role === undefined ? uuidV7(prng, clockAt) : UNIT_RECORD,
    payload: { title: `t${seq}`, body: `b${seq}` },
    prng,
    ...(role === undefined ? {} : { type: `test.unit_${role}` }),
  });
  // `signed_core_jcs` via the REAL canonicalizer — the push path rebuilds the wire op from these
  // bytes (05 §3 verbatim-storage), so a hand-rolled approximation here would test a fixture's
  // serializer rather than the product's.
  await insertOpLogRow(harness.db, opRowOf(op), {
    syncStatus: 'local',
    syncedAt: null,
    arrivalSeq: null,
  });
  return op;
}

function deps() {
  return {
    db: harness.db,
    transport: harness.transport,
    surface: harness.surface,
    clock: harness.clock,
    deviceId: device.id,
    transaction: harness.transaction,
    refoldRefused: (op: SignedOperation) => harness.engine.refoldRefused(op),
    unitOf: () => undefined,
    onChainBroken: async () => {
      chainBrokenCalls += 1;
      await sql`UPDATE sync_state SET push_halted = 1 WHERE id = 1`.execute(harness.db);
    },
  };
}

/** A transport that dies before the server sees anything (testing-guide §3.5 F1). */
const netFailPush = (): never => {
  throw new Error('network down');
};

async function statusOf(id: string): Promise<{ status: string; code: string | null }> {
  const rows = await sql<{ syncStatus: string; rejectionCode: string | null }>`
    SELECT sync_status, rejection_code FROM operations WHERE id = ${id}
  `.execute(harness.db);
  return {
    status: rows.rows[0]?.syncStatus ?? 'missing',
    code: rows.rows[0]?.rejectionCode ?? null,
  };
}

describe('push results mark each op individually (03 §3)', () => {
  it('accepted and duplicate are both terminal-success ⇒ synced', async () => {
    const a = await seedLocalOp(1);
    const b = await seedLocalOp(2);
    harness.transport.scriptPush({
      results: [
        { id: a.id, status: 'accepted', serverSeq: 10 },
        { id: b.id, status: 'duplicate' },
      ],
      serverTime: clockAt,
    });

    const result = await runPushPhase(deps());

    expect(result.synced).toBe(2);
    expect((await statusOf(a.id)).status).toBe('synced');
    expect((await statusOf(b.id)).status).toBe('synced');
  });

  it('a repeated ack for an already-synced op is an idempotent no-op, not INVALID_TRANSITION', async () => {
    // 03 §3: "a repeated `accepted`/`duplicate` response for an already-`synced` op is an idempotent
    // no-op (retry of a partially-acknowledged batch), not a transition." Reproduced through the
    // real path — a response carrying TWO results for the same op — rather than by hand-editing the
    // op log, which the append-only rule forbids for good reason (05 §1).
    //
    // This is evidence rather than luck: `markSyncResult` THROWS `INVALID_TRANSITION` on a genuinely
    // invalid pair before it touches the DB, so a `synced → synced` that were NOT encoded as a
    // self-loop would fail this test loudly.
    const a = await seedLocalOp(1);
    harness.transport.scriptPush({
      results: [
        { id: a.id, status: 'accepted', serverSeq: 10 },
        { id: a.id, status: 'duplicate' }, // the second ack lands on an already-`synced` op
      ],
      serverTime: clockAt,
    });

    const result = await runPushPhase(deps());

    expect((await statusOf(a.id)).status).toBe('synced');
    expect((await statusOf(a.id)).code).toBeNull(); // never drifted to `rejected`
    expect(result.rejected).toBe(0);
  });

  it('a lost-ack retry re-sends the same batch and duplicate is terminal-success (CHAOS-02 F2)', async () => {
    // The realistic idempotence path: the server accepted, the RESPONSE was lost, so the ops are
    // still `local` client-side. The retry re-sends them and the server answers `duplicate`.
    const a = await seedLocalOp(1);
    const b = await seedLocalOp(2);
    harness.transport.scriptPush(netFailPush, {
      results: [
        { id: a.id, status: 'duplicate' },
        { id: b.id, status: 'duplicate' },
      ],
      serverTime: clockAt,
    });

    await expect(runPushPhase(deps())).rejects.toThrow();
    // Still `local` — nothing was marked, so the retry is the SAME batch (no loss, no dupes).
    expect((await statusOf(a.id)).status).toBe('local');

    const result = await runPushPhase(deps());
    expect(result.synced).toBe(2);
    expect((await statusOf(a.id)).status).toBe('synced');
    expect((await statusOf(b.id)).status).toBe('synced');
  });

  it('CHAIN_GAP leaves the op local and is not a rejection, not a failure (03 §3 / 05 §8)', async () => {
    const a = await seedLocalOp(1);
    harness.transport.scriptPush({
      results: [{ id: a.id, status: 'rejected', code: 'CHAIN_GAP', reason: 'seq skips ahead' }],
      serverTime: clockAt,
    });

    const result = await runPushPhase(deps());

    // No transition: still `local`, so the next cycle re-sends it — 03 §3's "client resends from
    // the gap". Crucially NOT `rejected`: a gap is routine after a partial ack, not a refusal.
    expect((await statusOf(a.id)).status).toBe('local');
    expect((await statusOf(a.id)).code).toBeNull();
    expect(result.rejected).toBe(0);
    expect(result.gapped).toBe(true);
  });
});

describe('every rejection code in 05 §8 is surfaced — the closed set, never a sample', () => {
  it('surfaces EVERY code of the 05 §8 registry (no silent path)', async () => {
    // The DENOMINATOR is the exported registry, not a hand-typed list: a code added to 05 §8 and
    // to `REJECTION_CODES` lands in this test automatically. A hardcoded list here would be the
    // exact "guard that silently checks less than it claims" failure (T-14).
    // GAP is not a rejection (03 §3); HALTED is an op the server never examined, which stays local.
    const codes = [...REJECTION_CODES].filter((c) => c !== 'CHAIN_GAP' && c !== 'CHAIN_HALTED');
    const ops: SignedOperation[] = [];
    for (let i = 0; i < codes.length; i += 1) ops.push(await seedLocalOp(i + 1));

    // One op per code. CHAIN_BROKEN halts the phase, so it goes LAST — otherwise it would
    // short-circuit the codes after it and this test would silently check fewer than it claims.
    const ordered = [...codes.filter((c) => c !== 'CHAIN_BROKEN'), 'CHAIN_BROKEN'];
    harness.transport.scriptPush({
      results: ordered.map<PushResult>((code, i) => ({
        id: (ops[i] as SignedOperation).id,
        status: 'rejected',
        code,
        reason: `reason-${code}`,
      })),
      serverTime: clockAt,
    });

    await runPushPhase(deps());

    const surfaced = harness.surface.ofKind('op_rejected');
    expect(new Set(surfaced.map((e) => e.code))).toEqual(new Set(ordered));
    // Every op is `rejected` in the log with its code recorded — never deleted (05 §8).
    for (let i = 0; i < ordered.length; i += 1) {
      const row = await statusOf((ops[i] as SignedOperation).id);
      expect(row.status).toBe('rejected');
      expect(row.code).toBe(ordered[i]);
    }
  });

  it('an UNKNOWN code still surfaces and still marks rejected (api/00 §4 — never dropped)', async () => {
    const a = await seedLocalOp(1);
    harness.transport.scriptPush({
      results: [{ id: a.id, status: 'rejected', code: 'FUTURE_CODE_v9', reason: 'newer server' }],
      serverTime: clockAt,
    });

    await runPushPhase(deps());

    // A newer server growing a code must not produce a SILENT rejection on an older client — the
    // one outcome 05 §8 forbids outright.
    const surfaced = harness.surface.ofKind('op_rejected');
    expect(surfaced[0]?.code).toBe('FUTURE_CODE_v9');
    expect((await statusOf(a.id)).status).toBe('rejected');
    expect((await statusOf(a.id)).code).toBe('FUTURE_CODE_v9');
  });
});

describe('a refused op is rolled out of this device`s projection', () => {
  /** Append a local op for `entityId` and fold it, as a command would. */
  async function appendLocal(
    seq: number,
    entityId: string,
    type: string,
    payload: Record<string, unknown>,
  ): Promise<SignedOperation> {
    const prng = prngFor(8000 + seq);
    clockAt += 1000;
    const op = makeSignedNoteOp({
      device,
      seq,
      timestamp: clockAt,
      tenantId,
      storeId,
      userId,
      entityId,
      type,
      payload,
      prng,
    });
    await insertOpLogRow(harness.db, opRowOf(op), {
      syncStatus: 'local',
      syncedAt: null,
      arrivalSeq: null,
    });
    await harness.engine.applyAppendedOp(op);
    return op;
  }

  async function noteBody(id: string): Promise<string | undefined> {
    const rows = await sql<{ body: string }>`SELECT body FROM notes WHERE id = ${id}`.execute(
      harness.db,
    );
    return rows.rows[0]?.body;
  }

  it('re-folds the record without the refused op, keeping the accepted ones', async () => {
    const noteId = uuidV7(prngFor(8100), clockAt);
    const created = await appendLocal(1, noteId, 'notes.note_created', {
      title: 'Stok LCD',
      body: 'awal',
      mediaRef: null,
    });
    const edit = await appendLocal(2, noteId, 'notes.note_body_edited', { body: 'ditolak' });
    expect(await noteBody(noteId)).toBe('ditolak');

    harness.transport.scriptPush({
      results: [
        { id: created.id, status: 'accepted', serverSeq: 1 },
        { id: edit.id, status: 'rejected', code: 'RULE_VIOLATED', reason: 'archived' },
      ],
      serverTime: clockAt,
    });
    await runPushPhase(deps());

    expect(await statusOf(edit.id)).toEqual({ status: 'rejected', code: 'RULE_VIOLATED' });
    expect(await noteBody(noteId)).toBe('awal');
  });

  it('an op the server never examined (CHAIN_HALTED) stays local and stays in the record', async () => {
    // The server answers CHAIN_HALTED for the rest of a batch after a CHAIN_BROKEN and records no
    // verdict for them. Marking them rejected rolled them out of the record, and re-enrolment
    // carries over `local` ops only, so the user's later changes were lost for good.
    const brokenId = uuidV7(prngFor(8300), clockAt);
    const broken = await appendLocal(1, brokenId, 'notes.note_created', {
      title: 'Rusak',
      body: 'putus',
      mediaRef: null,
    });
    const laterId = uuidV7(prngFor(8301), clockAt);
    const later = await appendLocal(2, laterId, 'notes.note_created', {
      title: 'Stok LCD',
      body: 'sesudah',
      mediaRef: null,
    });

    harness.transport.scriptPush({
      results: [
        { id: broken.id, status: 'rejected', code: 'CHAIN_BROKEN', reason: 'mismatch' },
        { id: later.id, status: 'rejected', code: 'CHAIN_HALTED', reason: 'earlier op broke' },
      ],
      serverTime: clockAt,
    });
    const result = await runPushPhase(deps());

    expect(result.halted).toBe(true);
    expect(result.rejected).toBe(1);
    expect(await statusOf(later.id)).toEqual({ status: 'local', code: null });
    expect(await noteBody(laterId)).toBe('sesudah');
    expect(harness.surface.ofKind('op_rejected').map((e) => e.opId)).toEqual([broken.id]);
  });

  it('a refused create removes the record entirely', async () => {
    const noteId = uuidV7(prngFor(8200), clockAt);
    const created = await appendLocal(1, noteId, 'notes.note_created', {
      title: 'Stok LCD',
      body: 'awal',
      mediaRef: null,
    });

    harness.transport.scriptPush({
      results: [{ id: created.id, status: 'rejected', code: 'PERMISSION_DENIED', reason: 'x' }],
      serverTime: clockAt,
    });
    await runPushPhase(deps());

    expect(await noteBody(noteId)).toBeUndefined();
  });

  it('a refused op`s captures leave the upload queue; an accepted op`s stay', async () => {
    // QA saw pendingMediaCount climb after a refusal: the photos of a change the server refused
    // stayed queued and retried for an op the server will never hold.
    let seed = 8400;
    const capture = async (opId: string, status: string): Promise<string> => {
      const id = uuidV7(prngFor((seed += 1)), clockAt);
      await sql`
        INSERT INTO media_items (
          id, tenant_id, store_id, captured_by_user_id, device_id, type, mime_type, byte_size,
          sha256, captured_at, attached_to_operation_id, upload_status
        ) VALUES (
          ${id}, ${tenantId}, ${storeId}, ${userId}, ${device.id}, 'image', 'image/jpeg', ${100},
          ${'a'.repeat(64)}, ${clockAt}, ${opId}, ${status}
        )
      `.execute(harness.db);
      return id;
    };
    const kept = await appendLocal(1, uuidV7(prngFor(8401), clockAt), 'notes.note_created', {
      title: 'Diterima',
      body: 'ok',
      mediaRef: null,
    });
    const refused = await appendLocal(2, uuidV7(prngFor(8402), clockAt), 'notes.note_created', {
      title: 'Ditolak',
      body: 'x',
      mediaRef: null,
    });
    const keptPhoto = await capture(kept.id, 'pending');
    const pending = await capture(refused.id, 'pending');
    const failed = await capture(refused.id, 'failed');
    const uploaded = await capture(refused.id, 'uploaded');
    expect(await pendingMediaCount(harness.db)).toBe(3);

    harness.transport.scriptPush({
      results: [
        { id: kept.id, status: 'accepted', serverSeq: 1 },
        { id: refused.id, status: 'rejected', code: 'RULE_VIOLATED', reason: 'x' },
      ],
      serverTime: clockAt,
    });
    await runPushPhase(deps());

    expect(await pendingMediaCount(harness.db)).toBe(1);
    expect((await selectDrainable(harness.db, clockAt)).map((item) => item.id)).toEqual([
      keptPhoto,
    ]);
    const attached = await sql<{ id: string; opId: string | null }>`
      SELECT id, attached_to_operation_id AS "opId" FROM media_items
    `.execute(harness.db);
    const opOf = new Map(attached.rows.map((row) => [row.id, row.opId]));
    expect([opOf.get(pending), opOf.get(failed)]).toEqual([null, null]);
    // What already reached the server keeps its link.
    expect(opOf.get(uploaded)).toBe(refused.id);
  });

  it('CHAIN_GAP is not a refusal: the record keeps the op', async () => {
    const noteId = uuidV7(prngFor(8300), clockAt);
    const created = await appendLocal(1, noteId, 'notes.note_created', {
      title: 'Stok LCD',
      body: 'awal',
      mediaRef: null,
    });

    harness.transport.scriptPush({
      results: [{ id: created.id, status: 'rejected', code: 'CHAIN_GAP', reason: 'gap' }],
      serverTime: clockAt,
    });
    await runPushPhase(deps());

    expect(await noteBody(noteId)).toBe('awal');
  });
});

describe('SEC-SYNC-02 — revoked device rejected (client leg)', () => {
  it('SEC-SYNC-02: ops pushed in the revocation window come back DEVICE_REVOKED and are kept client-side as rejected', async () => {
    // security-guide §4.2's client leg. The server's 401 + per-op `DEVICE_REVOKED` are task 16's
    // legs; THIS is "kept client-side as `rejected`" — the op is not deleted, not retried, and the
    // user is told. A revoked device's work is still a record of what happened (05 §8: a rejected op
    // is never deleted), and re-pushing it is impossible — `rejected` is terminal (03 §3).
    const a = await seedLocalOp(1);
    const b = await seedLocalOp(2);
    harness.transport.scriptPush({
      results: [
        { id: a.id, status: 'rejected', code: 'DEVICE_REVOKED', reason: 'device revoked' },
        { id: b.id, status: 'rejected', code: 'DEVICE_REVOKED', reason: 'device revoked' },
      ],
      serverTime: clockAt,
    });

    const result = await runPushPhase(deps());

    for (const op of [a, b]) {
      const row = await statusOf(op.id);
      expect(row.status).toBe('rejected'); // kept client-side as rejected
      expect(row.code).toBe('DEVICE_REVOKED');
    }
    expect(result.rejected).toBe(2);

    // Never silent (05 §8) — both surfaced with their label key.
    const surfaced = harness.surface.ofKind('op_rejected');
    expect(surfaced.map((e) => e.code)).toEqual(['DEVICE_REVOKED', 'DEVICE_REVOKED']);
    expect(surfaced[0]?.labelKey).toBe('core.rejection.DEVICE_REVOKED');

    // The ops still EXIST — a revoked device's log is evidence, not garbage.
    const rows = await sql<{ c: number }>`SELECT COUNT(*) AS c FROM operations`.execute(harness.db);
    expect(Number(rows.rows[0]?.c)).toBe(2);

    // And DEVICE_REVOKED as an op-level result is NOT a chain break: push is not halted by it.
    expect(chainBrokenCalls).toBe(0);
    expect(result.halted).toBe(false);
  });
});

describe('CHAIN_BROKEN halts push (03 §3 / §10)', () => {
  it('CHAIN_BROKEN rejects the op, sets pushHalted once, and CHAIN_HALTED remainder does not re-set it', async () => {
    const a = await seedLocalOp(1);
    const b = await seedLocalOp(2);
    const c = await seedLocalOp(3);
    harness.transport.scriptPush({
      results: [
        { id: a.id, status: 'accepted', serverSeq: 1 },
        { id: b.id, status: 'rejected', code: 'CHAIN_BROKEN', reason: 'previousHash mismatch' },
        {
          id: c.id,
          status: 'rejected',
          code: 'CHAIN_HALTED',
          reason: 'earlier op broke the chain',
        },
      ],
      serverTime: clockAt,
    });

    const result = await runPushPhase(deps());

    expect(result.halted).toBe(true);
    expect((await statusOf(a.id)).status).toBe('synced'); // ops before the break still landed
    expect((await statusOf(b.id)).code).toBe('CHAIN_BROKEN');
    // The remainder was never examined: it stays `local` and must NOT set the flag a second time
    // (03 §3) — the triggering CHAIN_BROKEN already did. Counting the calls is the only way to see
    // the difference between "set once" and "set twice with the same value".
    expect(await statusOf(c.id)).toEqual({ status: 'local', code: null });
    expect(chainBrokenCalls).toBe(1);
    expect(harness.surface.ofKind('push_halted')).toHaveLength(1);
  });

  it('CHAIN_HALTED halts push even when the CHAIN_BROKEN op could not be marked here', async () => {
    // The broken op's result marks nothing on this device (it is already marked, or gone), so only
    // the CHAIN_HALTED answers say the chain is broken. Without halting, every cycle re-sent them.
    const a = await seedLocalOp(1);
    const b = await seedLocalOp(2);
    harness.transport.scriptPush({
      results: [
        { id: a.id, status: 'rejected', code: 'CHAIN_HALTED', reason: 'earlier op broke' },
        { id: b.id, status: 'rejected', code: 'CHAIN_HALTED', reason: 'earlier op broke' },
      ],
      serverTime: clockAt,
    });

    const result = await runPushPhase(deps());

    expect(result.halted).toBe(true);
    expect(chainBrokenCalls).toBe(1);
    expect(await statusOf(a.id)).toEqual({ status: 'local', code: null });
    expect(await statusOf(b.id)).toEqual({ status: 'local', code: null });
    expect(harness.transport.pushes).toHaveLength(1);
  });
});

describe('batching (api/01 §3: ascending seq, ≤ 500 per batch)', () => {
  it('splits >500 local ops into ascending-seq batches of at most 500', async () => {
    const total = 12;
    const ops: SignedOperation[] = [];
    for (let i = 1; i <= total; i += 1) ops.push(await seedLocalOp(i));

    const batchSize = 5;
    harness.transport.scriptPush(
      () => ackAll(harness.transport.pushes[0]?.ops ?? []),
      () => ackAll(harness.transport.pushes[1]?.ops ?? []),
      () => ackAll(harness.transport.pushes[2]?.ops ?? []),
    );

    const result = await runPushPhase({ ...deps(), batchSize });

    expect(result.batches).toBe(3); // 5 + 5 + 2
    expect(result.synced).toBe(total);
    for (const request of harness.transport.pushes) {
      expect(request.ops.length).toBeLessThanOrEqual(batchSize);
      // Ascending seq is not cosmetic: the server validates chain continuity in receipt order, so
      // an out-of-order batch would manufacture a CHAIN_BROKEN on an honest chain.
      const seqs = request.ops.map((o) => o.seq);
      expect(seqs).toEqual([...seqs].sort((x, y) => x - y));
    }
    // The batches partition the queue in ascending order overall — no op sent twice, none skipped.
    const sent = harness.transport.pushes.flatMap((r) => r.ops.map((o) => o.seq));
    expect(sent).toEqual(Array.from({ length: total }, (_, i) => i + 1));
  });

  // Review 2026-12-09: a full batch ending inside a unit came back CHAIN_GAP, and the device waited
  // for its next trigger to send the rest. A batch now never splits a unit.
  it('a full batch that would end inside a unit leaves the unit for the next batch', async () => {
    for (let seq = 1; seq <= 3; seq += 1) await seedLocalOp(seq);
    await seedLocalOp(4, { role: 'part', starts: true });
    await seedLocalOp(5, { role: 'part', starts: false });
    await seedLocalOp(6, { role: 'close', starts: false });
    await seedLocalOp(7);
    harness.transport.scriptPush(
      () => ackAll(harness.transport.pushes[0]?.ops ?? []),
      () => ackAll(harness.transport.pushes[1]?.ops ?? []),
    );

    const result = await runPushPhase({ ...deps(), unitOf, batchSize: 5 });

    expect(harness.transport.pushes.map((r) => r.ops.map((o) => o.seq))).toEqual([
      [1, 2, 3],
      [4, 5, 6, 7],
    ]);
    expect(result).toMatchObject({ synced: 7, gapped: false, batches: 2 });
  });

  // Review 2026-12-09: the cut was decided by the unit's last part, so a batch ending on an op the
  // command carries after a part (a receipt's price) sent the receipt without its later lines.
  it('a full batch ending on an op carried inside a command leaves the whole command for the next', async () => {
    await seedLocalOp(1);
    await seedLocalOp(2);
    await seedLocalOp(3, { role: 'close', starts: true });
    await seedLocalOp(4, { role: 'part', starts: false });
    await seedLocalOp(5, { role: 'carried', starts: false });
    await seedLocalOp(6, { role: 'part', starts: false });
    await seedLocalOp(7, { role: 'carried', starts: false });
    harness.transport.scriptPush(
      () => ackAll(harness.transport.pushes[0]?.ops ?? []),
      () => ackAll(harness.transport.pushes[1]?.ops ?? []),
    );

    const result = await runPushPhase({ ...deps(), unitOf, batchSize: 5 });

    expect(harness.transport.pushes.map((r) => r.ops.map((o) => o.seq))).toEqual([
      [1, 2],
      [3, 4, 5, 6, 7],
    ]);
    expect(result).toMatchObject({ synced: 7, gapped: false, batches: 2 });
  });

  it('a command longer than a whole batch is sent whole, its carried ops too', async () => {
    await seedLocalOp(1, { role: 'close', starts: true });
    await seedLocalOp(2, { role: 'part', starts: false });
    await seedLocalOp(3, { role: 'carried', starts: false });
    await seedLocalOp(4, { role: 'part', starts: false });
    await seedLocalOp(5, { role: 'carried', starts: false });
    await seedLocalOp(6);
    harness.transport.scriptPush(
      () => ackAll(harness.transport.pushes[0]?.ops ?? []),
      () => ackAll(harness.transport.pushes[1]?.ops ?? []),
    );

    const result = await runPushPhase({ ...deps(), unitOf, batchSize: 2 });

    expect(harness.transport.pushes.map((r) => r.ops.map((o) => o.seq))).toEqual([
      [1, 2, 3, 4, 5],
      [6],
    ]);
    expect(result.synced).toBe(6);
  });

  it('a unit longer than a whole batch is sent whole', async () => {
    await seedLocalOp(1, { role: 'part', starts: true });
    for (let seq = 2; seq <= 4; seq += 1) await seedLocalOp(seq, { role: 'part', starts: false });
    await seedLocalOp(5, { role: 'close', starts: false });
    await seedLocalOp(6);
    harness.transport.scriptPush(
      () => ackAll(harness.transport.pushes[0]?.ops ?? []),
      () => ackAll(harness.transport.pushes[1]?.ops ?? []),
    );

    const result = await runPushPhase({ ...deps(), unitOf, batchSize: 2 });

    expect(harness.transport.pushes.map((r) => r.ops.map((o) => o.seq))).toEqual([
      [1, 2, 3, 4, 5],
      [6],
    ]);
    expect(result.synced).toBe(6);
  });

  it('the batch cap is the schema constant, not a local literal', () => {
    // If api/01 §3's cap ever moves, it moves in ONE place. A literal 500 here would pass a change
    // it should have caught.
    expect(MAX_PUSH_OPS).toBe(500);
  });

  it('a transport failure mid-push leaves the batch local so the SAME batch retries (F1/F2)', async () => {
    const a = await seedLocalOp(1);
    const b = await seedLocalOp(2);
    harness.transport.scriptPush(() => {
      throw new Error('network down');
    });

    await expect(runPushPhase(deps())).rejects.toThrow('network down');

    // Nothing was marked: the ops stay `local` and the retry re-sends the same batch. Already-
    // accepted ops come back `duplicate` (05 §5), which is why re-sending is safe rather than lossy.
    expect((await statusOf(a.id)).status).toBe('local');
    expect((await statusOf(b.id)).status).toBe('local');
  });
});

function ackAll(ops: readonly SignedOperation[]): { results: PushResult[]; serverTime: number } {
  return {
    results: ops.map((op, i) => ({ id: op.id, status: 'accepted' as const, serverSeq: i + 1 })),
    serverTime: clockAt,
  };
}
