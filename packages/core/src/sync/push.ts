// The push phase (api/01-sync §3; per-op machine 03-state-machines §3; codes 05-operation-log §8).
//
// Reads `syncStatus = 'local'` ops in ASCENDING seq, batches them at the api/01 §3 caps, and marks
// each op by its INDIVIDUAL result. Ordering is not cosmetic: the server validates chain continuity
// in receipt order, so a batch out of seq order would manufacture a `CHAIN_BROKEN` on an honest
// chain. `idx_operations_push_queue ON operations (seq) WHERE sync_status = 'local'` (10-db §9.2)
// exists for exactly this read.
//
// ONLY OWN-DEVICE OPS ARE EVER `local`: pulled ops are born `synced` (03 §3 birth table), so the
// push queue is this device's chain by construction and `ORDER BY seq` is a total order over it.
//
// AN OP-LEVEL REJECTION IS NOT A LOOP FAILURE (03 §10). Rejections are RESULTS — they come back
// inside a `200` response and mean the server understood us perfectly. Only a rejected PROMISE
// (transport/server error) is a loop failure. Conflating the two would put a device with one
// permanently-rejected op into permanent backoff, which is why they are different channels
// (`PushResponse` vs `SyncTransportError`) rather than one union.
import {
  MAX_PUSH_OPS,
  MAX_PUSH_REQUEST_OPS,
  REJECTION_CODES,
  type PushResult,
  type SignedOperation,
} from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import { operationFromSignedCoreJcs } from '../crypto/signed-core.js';
import { releaseRefusedOpMedia } from '../media/repository.js';
import { sameCommand, type OperationUnit } from '../module/op-units.js';
import {
  markSyncResult,
  type OpBookkeepingDatabase,
  type SyncResultEvent,
} from '../oplog/bookkeeping.js';
import type { OpSyncStatus } from '../state-machines/op-sync-status.js';
import type { SyncSurfacePort, SyncTransportPort } from './ports.js';
import { requeueOwnChanges } from './restored.js';
import { readSyncState, writeSyncState } from './state.js';

/** A local op ready to push, reconstructed from its verbatim signed bytes. */
interface LocalOpRow {
  readonly id: string;
  readonly seq: number;
  readonly signedCoreJcs: string;
  readonly hash: string;
  readonly signature: string;
}

/** Refused changes sent along again to a restored server (`SyncState.resendRefusedAfter`). */
interface ResendRefused {
  readonly deviceId: string;
  readonly after: number;
}

/** The unit an op type belongs to (`ModuleRegistry.operations.unitFor`), if any. */
export type UnitOf = (type: string) => OperationUnit | undefined;

async function readLocalOps<DB>(
  db: Kysely<DB>,
  limit: number,
  resend: ResendRefused | null,
): Promise<SignedOperation[]> {
  // `signed_core_jcs` is ALIASED to its result key rather than relying on `CamelCasePlugin` to
  // rewrite it (10-db §11.4; task 74): without the plugin a bare column would arrive as
  // `signed_core_jcs`, `row.signedCoreJcs` would be undefined, and `JSON.parse(undefined)` would
  // throw on every honest op. The quoted alias is inert whether or not the plugin is wired.
  const result = await sql<LocalOpRow>`
    SELECT id, seq, signed_core_jcs AS "signedCoreJcs", hash, signature FROM operations
    WHERE ${
      resend === null
        ? sql`sync_status = 'local'`
        : sql`device_id = ${resend.deviceId} AND seq > ${resend.after}
              AND sync_status IN ('local', 'rejected')`
    } ORDER BY seq LIMIT ${limit}
  `.execute(db);
  return result.rows.map((row) => operationFromSignedCoreJcs(row.signedCoreJcs, row));
}

/**
 * The next batch of `local` ops, ascending seq, capped at api/01 §3's 500.
 *
 * A full batch never ends inside a command that holds a unit (module/op-units.ts): the server
 * takes a unit whole or not at all, and a command's last ops can be ops it carries after its
 * unit's last part (a receipt's last price), so the cut is decided by command, not by unit. A full
 * batch whose last command holds a unit leaves that command for the next batch; a command that
 * starts the batch is read on to its end and sent whole, up to `MAX_PUSH_REQUEST_OPS`, which no
 * command exceeds (runtime/execute.ts).
 *
 * Ops are rebuilt from `signed_core_jcs` VERBATIM (05 §3 verbatim-storage rule) rather than from
 * the typed columns. This is not a micro-optimization: re-serializing a core from typed storage can
 * change bytes (number formatting, key order) and the server verifies the signature over the bytes
 * it receives — a rebuilt-from-columns op would fail `BAD_SIGNATURE` on a perfectly honest op, and
 * would do so only for the payloads whose round-trip happens to differ. The JCS text is the truth.
 */
export async function readPushBatch<DB>(
  db: Kysely<DB>,
  unitOf: UnitOf,
  limit: number = MAX_PUSH_OPS,
): Promise<SignedOperation[]> {
  return (await nextPushBatch(db, unitOf, limit, null)).ops;
}

/** `readPushBatch`, and whether `local` ops may remain after it (a full read). */
async function nextPushBatch<DB>(
  db: Kysely<DB>,
  unitOf: UnitOf,
  limit: number,
  resend: ResendRefused | null,
): Promise<{ readonly ops: SignedOperation[]; readonly more: boolean }> {
  const ops = await readLocalOps(db, limit, resend);
  if (ops.length < limit) return { ops, more: false };
  let start = ops.length - 1;
  while (start > 0 && sameCommand(ops[start - 1]!, ops[start]!)) start -= 1;
  if (!ops.slice(start).some((op) => unitOf(op.type) !== undefined)) return { ops, more: true };
  if (start > 0) return { ops: ops.slice(0, start), more: true };
  // One command fills the whole batch: read on to its end, and send it whole.
  const read = await readLocalOps(db, Math.max(limit, MAX_PUSH_REQUEST_OPS), resend);
  let end = 1;
  while (end < read.length && sameCommand(read[end - 1]!, read[end]!)) end += 1;
  return { ops: read.slice(0, end), more: true };
}

const KNOWN_CODES: ReadonlySet<string> = new Set(REJECTION_CODES);

/**
 * Label key for a rejection code (07-i18n §10.2: one `core.rejection.*` row per 05 §8 code).
 *
 * An UNKNOWN code still surfaces — api/00 §4 says store and surface unknown codes, never drop them.
 * A newer server growing a code must not produce a SILENT rejection on an older client: that is the
 * one outcome 05 §8 forbids outright ("silent rejection is unacceptable"). It falls back to the
 * generic error copy, which is worse UX than a tailored string and infinitely better than nothing.
 */
export function rejectionLabelKey(code: string): string {
  return KNOWN_CODES.has(code) ? `core.rejection.${code}` : 'core.errors.UNEXPECTED';
}

export interface PushPhaseDeps<DB> {
  readonly db: Kysely<DB>;
  readonly transport: SyncTransportPort;
  readonly surface: SyncSurfacePort;
  readonly clock: { now(): number };
  readonly deviceId: string;
  /** Emits the `pushHalted` write; the loop owns `SyncState` (03 §10 — bookkeeping.ts defers here). */
  readonly onChainBroken: () => Promise<void>;
  /** One transaction on the connection `db` and the projection engine share (as the pull's). */
  readonly transaction: <T>(fn: () => Promise<T>) => Promise<T>;
  /**
   * `ProjectionEngine.refoldRefused`: takes a refused op back out of its record, inside the
   * transaction that marks it refused, so this device shows what the server and every other
   * device show.
   */
  readonly refoldRefused: (op: SignedOperation) => Promise<unknown>;
  /** See `RequeueDeps.refoldReinstated`. */
  readonly refoldReinstated?: (op: SignedOperation) => Promise<unknown>;
  /** Which unit each op type belongs to, so a batch never splits one (`readPushBatch`). */
  readonly unitOf: UnitOf;
  readonly batchSize?: number;
  /** Changes a restored server lost went back on the queue (restored.ts), their files with them. */
  readonly onRequeued?: () => void;
  /** Asked after each batch; `false` stops the phase there (the loop's `pause()`). Ops stay `local`. */
  readonly shouldContinue?: () => boolean;
  /**
   * Called after each batch that changed ops' sync status, with that batch's counts. Per batch, not
   * per phase: when a later batch fails on the wire, the ops already marked still get reported.
   */
  readonly onBatchSettled?: (settled: PushSettled) => void;
}

/** Ops one pushed batch moved out of `local`. */
export interface PushSettled {
  readonly synced: number;
  readonly rejected: number;
}

export interface PushPhaseResult {
  /** Ops the server took (`accepted` + `duplicate`) — both terminal-success (api/01 §3). */
  readonly synced: number;
  readonly rejected: number;
  /** True when a `CHAIN_BROKEN` halted this device's push (03 §10). */
  readonly halted: boolean;
  /** True when any op came back `CHAIN_GAP` — the phase stops early (see below). */
  readonly gapped: boolean;
  readonly batches: number;
}

/**
 * Push every `local` op, batched, marking each by its own result.
 *
 * @throws {SyncTransportError} on transport/server failure — the caller turns that into `backoff`
 * (03 §10). It propagates deliberately: a partially-pushed batch must NOT be treated as drained,
 * and the ops stay `local` so the retry re-sends the SAME batch (idempotent — already-accepted ops
 * come back `duplicate`, 05 §5). That is what makes an interrupted push resumable rather than lossy.
 */
export async function runPushPhase<DB>(deps: PushPhaseDeps<DB>): Promise<PushPhaseResult> {
  const batchSize = deps.batchSize ?? MAX_PUSH_OPS;
  let synced = 0;
  let rejected = 0;
  let batches = 0;

  for (;;) {
    // Read inside a transaction so it waits for any open one (a command mid-append) to end. The one
    // connection runs a bare statement immediately, and it would see that command's uncommitted op:
    // pushed, then rolled back, the server would hold an op this device no longer has, and the next
    // command would re-sign the same seq (CHAIN_BROKEN, then a pull that can never insert it).
    const { ops, more, refused } = await deps.transaction(async () => {
      const { resendRefusedAfter: after } = await readSyncState(deps.db);
      const resend = after === null ? null : { deviceId: deps.deviceId, after };
      const batch = await nextPushBatch(deps.db, deps.unitOf, batchSize, resend);
      if (resend !== null && batch.ops.length === 0) {
        await writeSyncState(deps.db, { resendRefusedAfter: null });
      }
      return { ...batch, refused: resend === null ? null : await refusalsOf(deps.db, batch.ops) };
    });
    if (ops.length === 0) return { synced, rejected, halted: false, gapped: false, batches };

    batches += 1;
    // A throw here propagates: ops stay `local`, the same batch retries after backoff.
    const response = await deps.transport.push({
      deviceId: deps.deviceId,
      ops,
      ...(refused === null || refused.length === 0 ? {} : { refused: [...refused] }),
    });
    const refusedBefore = new Set(refused?.map((refusal) => refusal.id));

    const byId = new Map(ops.map((op) => [op.id, op]));
    let halted = false;
    let chainHalted = false;
    let gapped = false;
    let serverSeq: number | undefined;
    const syncedBefore = synced;
    const rejectedBefore = rejected;

    for (const result of response.results) {
      if (!byId.has(result.id)) continue; // A result for an op we did not send: not ours to mark.
      if (result.code === 'CHAIN_GAP') serverSeq = result.lastSeq ?? serverSeq;
      if (refusedBefore.has(result.id)) {
        // Already refused here: it only filled its place in the chain again.
        if (result.code === 'CHAIN_GAP') gapped = true;
        if (result.code === 'CHAIN_HALTED') chainHalted = true;
        continue;
      }
      const outcome = await applyPushResult(deps, result, byId.get(result.id)!);
      if (outcome === 'synced') synced += 1;
      if (outcome === 'rejected') rejected += 1;
      if (outcome === 'chain_broken') {
        rejected += 1;
        halted = true;
      }
      if (outcome === 'chain_halted') chainHalted = true;
      if (outcome === 'gap') gapped = true;
    }
    // A CHAIN_HALTED answer means the chain broke before it, even when this device could not mark
    // the CHAIN_BROKEN op (already marked, or gone): halt anyway, or every cycle re-sends this batch.
    if (chainHalted && !halted) {
      await deps.onChainBroken();
      halted = true;
    }
    if (synced > syncedBefore || rejected > rejectedBefore) {
      deps.onBatchSettled?.({ synced: synced - syncedBefore, rejected: rejected - rejectedBefore });
    }

    // `CHAIN_BROKEN` halts THIS device's push (03 §10) — nothing after a broken link can be
    // chain-verified, so continuing would burn requests to collect `CHAIN_HALTED`s we can predict.
    if (halted) return { synced, rejected, halted: true, gapped, batches };

    // `CHAIN_GAP` leaves the server's head UNCHANGED (apps/server pipeline.ts), so every later op
    // of this device gaps identically and pushing on would be pure noise on a 3G link (FR-1127).
    // The ops stay `local`. When the server's head is behind changes this device already sent, it
    // was restored from a backup: those go back on the queue and the push goes on from there.
    // Otherwise the next cycle re-sends from the same point.
    if (gapped) {
      const outcome = await requeueLost(deps, serverSeq);
      if (outcome !== 'none') deps.onRequeued?.();
      if (outcome === 'requeued') continue;
      return { synced, rejected, halted: outcome === 'halted', gapped: true, batches };
    }
    if (refused !== null) {
      // Every place in this batch is filled: later refusals are this server's own.
      const last = ops[ops.length - 1]!.seq;
      await deps.transaction(() =>
        writeSyncState(deps.db, { resendRefusedAfter: more ? last : null }),
      );
    }

    // A short read means the queue is drained; a full one may have more behind it.
    if (!more) return { synced, rejected, halted: false, gapped: false, batches };
    if (deps.shouldContinue?.() === false) {
      return { synced, rejected, halted: false, gapped: false, batches };
    }
  }
}

/** The refusals of the ops among `ops` this device already has as refused. */
async function refusalsOf<DB>(
  db: Kysely<DB>,
  ops: readonly SignedOperation[],
): Promise<readonly { id: string; code: string; reason: string }[]> {
  if (ops.length === 0) return [];
  const rows = await sql<{ id: string; code: string | null; reason: string | null }>`
    SELECT id, rejection_code AS code, rejection_reason AS reason FROM operations
    WHERE sync_status = 'rejected' AND id IN (${sql.join(ops.map((op) => op.id))})
  `.execute(db);
  return rows.rows.map((row) => ({
    id: row.id,
    code: row.code ?? 'RULE_VIOLATED',
    reason: (row.reason ?? '').slice(0, 512),
  }));
}

/** Put back what a server whose copy of this chain ends at `lastSeq` has lost (sync/restored.ts). */
async function requeueLost<DB>(
  deps: PushPhaseDeps<DB>,
  lastSeq: number | undefined,
): Promise<'requeued' | 'halted' | 'none'> {
  if (lastSeq === undefined) return 'none';
  const { requeued, unsendable } = await deps.transaction(() =>
    requeueOwnChanges(deps, { lastSeq }),
  );
  if (unsendable) {
    await deps.onChainBroken();
    return 'halted';
  }
  return requeued ? 'requeued' : 'none';
}

type PushOutcome = 'synced' | 'rejected' | 'chain_broken' | 'chain_halted' | 'gap' | 'ignored';

/**
 * Mark ONE op by its result and surface it (03 §3 + 05 §8).
 *
 * Every `rejected` code surfaces — the closed set of 05 §8 has no silent member, and the surfacing
 * is emitted for the code the SERVER sent, not for a code this client recognizes.
 */
async function applyPushResult<DB>(
  deps: PushPhaseDeps<DB>,
  result: PushResult,
  op: SignedOperation,
): Promise<PushOutcome> {
  if (result.status === 'accepted' || result.status === 'duplicate') {
    // Idempotent for an already-`synced` op: `resolveSyncTransition` returns a no-op rather than a
    // transition (03 §3 — a repeated ack from a retried batch is not INVALID_TRANSITION).
    const marked = await markOp(deps, result.id, {
      kind: result.status,
      syncedAt: deps.clock.now(),
    });
    return marked ? 'synced' : 'ignored';
  }

  const code = result.code ?? 'UNKNOWN';
  const reason = result.reason ?? '';

  if (code === 'CHAIN_GAP') {
    // No transition, no rejection, no `failureCount` (03 §3 / 05 §8) — the op stays `local`.
    // Routed through the machine anyway so the "no transition" claim is the TABLE's, not this
    // branch's: a future table change lands here automatically instead of silently disagreeing.
    const marked = await markOp(deps, result.id, { kind: 'chain_gap' });
    return marked ? 'gap' : 'ignored';
  }

  if (code === 'CHAIN_HALTED') {
    // The server never examined this op: an earlier op in the batch broke the chain, and the server
    // records no verdict for the rest (apps/server oplog/pipeline.ts). It is not refused, so it
    // stays `local` and in this device's records, and is carried over when the phone is enrolled
    // again (auth/carry-over.ts takes `local` ops only). The CHAIN_BROKEN op told the user, so
    // nothing more is surfaced for it; it still means push is halted (`runPushPhase`).
    return 'chain_halted';
  }

  // A rejected op is not in the server's log and never will be, so it comes out of this device's
  // records too, atomically with the verdict: the op stays in the log as a chain link only. Its
  // captures have nothing to be filed under on the server, so they leave the upload queue with it.
  const marked = await markOp(
    deps,
    result.id,
    { kind: 'rejected', rejectionCode: code, rejectionReason: reason },
    async () => {
      await deps.refoldRefused(op);
      await releaseRefusedOpMedia(deps.db, result.id);
    },
  );
  if (!marked) return 'ignored';

  if (code === 'CHAIN_BROKEN') {
    // The op is `rejected` AND push halts (03 §3 / §10). Surfaced as its own loud event, on top of
    // the ordinary rejection surfacing: "your changes stopped sending" is a different message from
    // "this change was refused", and 05 §8 asks for the loud one.
    await deps.onChainBroken();
    emit(deps, {
      kind: 'op_rejected',
      opId: result.id,
      code,
      reason,
      labelKey: rejectionLabelKey(code),
    });
    emit(deps, { kind: 'push_halted', opId: result.id, labelKey: rejectionLabelKey(code) });
    return 'chain_broken';
  }

  emit(deps, {
    kind: 'op_rejected',
    opId: result.id,
    code,
    reason,
    labelKey: rejectionLabelKey(code),
  });
  return 'rejected';
}

/** Emit a surfacing without letting a throwing sink become a loop failure (api/01 §6: never throws to UI). */
function emit<DB>(deps: PushPhaseDeps<DB>, event: Parameters<SyncSurfacePort['emit']>[0]): void {
  try {
    deps.surface.emit(event);
  } catch {
    // A UI sink that throws must not convert "we told the user" into "sync failed".
  }
}

/**
 * Read the op's status and apply one push result to it, in one transaction: a write made while a
 * command's transaction is open would land inside it and be discarded by that command's rollback.
 * `after` runs in the same transaction once the mark is written. False when the op is unknown here.
 */
async function markOp<DB>(
  deps: PushPhaseDeps<DB>,
  id: string,
  event: SyncResultEvent,
  after?: () => Promise<unknown>,
): Promise<boolean> {
  return deps.transaction(async () => {
    const current = await readSyncStatus(deps.db, id);
    if (current === null) return false;
    await markSyncResult(bookkeepingHandle(deps.db), { id, currentStatus: current, event });
    await after?.();
    return true;
  });
}

async function readSyncStatus<DB>(db: Kysely<DB>, id: string): Promise<OpSyncStatus | null> {
  // `sync_status AS "syncStatus"` resolves the result key by construction, not via `CamelCasePlugin`
  // (10-db §11.4; task 74). Without the plugin a bare column arrives as `sync_status`, `syncStatus`
  // is undefined, and this returns `null` → `applyPushResult` treats the op as 'ignored' and never
  // marks it, so an accepted op sticks at 'local' and re-sends forever. Silent. The alias is inert.
  const result = await sql<{ syncStatus: string }>`
    SELECT sync_status AS "syncStatus" FROM operations WHERE id = ${id}
  `.execute(db);
  const status = result.rows[0]?.syncStatus;
  if (status === 'local' || status === 'synced' || status === 'rejected') return status;
  return null;
}

/**
 * The ONE wiring site 05 §1 / bookkeeping.ts names: `markSyncResult` is typed against the narrow
 * structural view `OpBookkeepingDatabase` precisely so @bolusi/core need not name `ClientDatabase`
 * (08 §3.3). The loop is generic over `DB` (it addresses 10-db's columns through raw `sql`), so the
 * two type parameters cannot be related by inference and the cast is the seam where they meet.
 *
 * Safe because the runtime object is one Kysely instance over one connection either way, and the
 * VIEW is honest: `markSyncResult` touches only `operations`' bookkeeping columns, which 10-db §9.2
 * guarantees exist on every client DB this loop is ever constructed against. Reimplementing the
 * mutator to dodge the cast would be a second definition of the single sanctioned op-log write path
 * (CLAUDE.md §2.8) — strictly worse than one documented cast.
 */
function bookkeepingHandle<DB>(db: Kysely<DB>): Kysely<OpBookkeepingDatabase> {
  return db as unknown as Kysely<OpBookkeepingDatabase>;
}
