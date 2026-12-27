// Operation.syncStatus bookkeeping transition layer (03-state-machines §3;
// 05-operation-log §2.3). This is the SINGLE place the operation-log bookkeeping columns
// are mutated (08 §5.2 allowlist target for `bolusi/no-op-table-update`) — everything else
// in the op log is append-only (05 §1). The sync engine (task 15) drives the status, on a
// server push result (api/01-sync §3); the person whose change was refused may mark the refusal
// handled (`markRejectionsHandled`). Nothing else may touch bookkeeping.
//
// Boundary note (08 §3.3): @bolusi/core may not import @bolusi/db-client, so the mutator
// takes an injected Kysely handle typed against a minimal structural view of the
// operations bookkeeping columns. db-client's real `Kysely<ClientDatabase>` (with its
// CamelCasePlugin) satisfies that view at the single wiring site (task 15). The pure
// `resolveSyncTransition` carries the machine substance and is exhaustively tested; the DB
// write is thin glue proven end-to-end downstream (L2/L4 + CHAOS-05/06, task 26).
import { HELD_FOR_OWNER_REASON } from '@bolusi/schemas';
import { sql, type Kysely } from 'kysely';

import { runTransition } from '../state-machines/executor.js';
import { OP_SYNC_STATUS_MACHINE, type OpSyncStatus } from '../state-machines/op-sync-status.js';

/**
 * A server push result for one op (api/01-sync §3; 03 §3 events):
 *  - `accepted` / `duplicate`: op is `synced`; `syncedAt` set (both terminal-success).
 *  - `rejected`: op is `rejected` (terminal); `rejectionCode`/`rejectionReason` set
 *    atomically and surfaced — never silent (05 §8). NOTE: setting `SyncState.pushHalted`
 *    on `CHAIN_BROKEN` is the sync engine's side effect (task 15, 03 §10), NOT this layer's.
 *  - `chain_gap`: `CHAIN_GAP` — the op stays `local` and is resent; not an error (05 §8).
 */
export type SyncResultEvent =
  | { readonly kind: 'accepted'; readonly syncedAt: number }
  | { readonly kind: 'duplicate'; readonly syncedAt: number }
  | { readonly kind: 'rejected'; readonly rejectionCode: string; readonly rejectionReason: string }
  | { readonly kind: 'chain_gap' }
  /** A refused op the server took in later (pulled back): `synced`, its refusal cleared. */
  | { readonly kind: 'reinstated'; readonly syncedAt: number };

/**
 * The bookkeeping columns a transition writes — EXACTLY the four the client may mutate on
 * the operation log (08 §5.2 allowlist; 05 §2.3). `serverSeq` is deliberately NOT here, and NO
 * client column mirrors it: 08 §5.2 scopes `serverSeq` to the server's insert-time acceptance path.
 * The client's own `operations.arrival_seq` (10-db §9.2; D20 §4) is a LOCAL arrival counter set at
 * pull-insert for foreign ops, never by this mutator — so a device's own ops keep it NULL for life,
 * which is exactly what makes the pull the counter's only writer.
 */
export interface BookkeepingPatch {
  readonly syncStatus: OpSyncStatus;
  readonly syncedAt: number | null;
  readonly rejectionCode: string | null;
  readonly rejectionReason: string | null;
}

export type SyncTransition =
  | { readonly kind: 'transition'; readonly to: OpSyncStatus; readonly patch: BookkeepingPatch }
  /** A self-loop (idempotent ack on an already-`synced` op, or `chain_gap` on `local`): no write. */
  | { readonly kind: 'noop'; readonly to: OpSyncStatus };

/**
 * Resolve the bookkeeping transition for `from` + `event`, PURELY.
 *
 * Validates the transition through the shared executor — an invalid `(from, event)` (e.g.
 * `synced → rejected`, `rejected → synced`, any `* → local`) throws
 * `DomainError('INVALID_TRANSITION', { machine, from, event })`. A self-loop is a `noop`
 * (no side effects); a real transition returns the exact columns to write.
 *
 * @throws {DomainError} `INVALID_TRANSITION` for a disallowed pair.
 */
export function resolveSyncTransition(from: OpSyncStatus, event: SyncResultEvent): SyncTransition {
  const { to, changed } = runTransition(OP_SYNC_STATUS_MACHINE, from, event.kind);
  if (!changed) return { kind: 'noop', to };

  switch (event.kind) {
    case 'accepted':
    case 'duplicate':
    case 'reinstated':
      return {
        kind: 'transition',
        to,
        patch: {
          syncStatus: 'synced',
          syncedAt: event.syncedAt,
          rejectionCode: null,
          rejectionReason: null,
        },
      };
    case 'rejected':
      return {
        kind: 'transition',
        to,
        patch: {
          syncStatus: 'rejected',
          syncedAt: null,
          rejectionCode: event.rejectionCode,
          rejectionReason: event.rejectionReason,
        },
      };
    /* c8 ignore next 3 -- `chain_gap` is local→local (changed=false) and returns above; no
       other event both `changed` and unhandled exists, but the exhaustive default keeps the
       switch total if the event union ever grows. */
    default:
      return { kind: 'noop', to };
  }
}

/** The minimal structural view of the operations bookkeeping columns this mutator writes. */
export interface OpBookkeepingRow {
  id: string;
  syncStatus: string;
  syncedAt: number | null;
  rejectionCode: string | null;
  rejectionReason: string | null;
}
export interface OpBookkeepingDatabase {
  operations: OpBookkeepingRow;
}

export interface MarkSyncResultInput {
  readonly id: string;
  /** The op's currently-observed status — the machine's `from`. */
  readonly currentStatus: OpSyncStatus;
  readonly event: SyncResultEvent;
}

/**
 * Apply a push result to one op's bookkeeping — the SINGLE sanctioned mutation of the
 * operation-log tables (05 §1, §2.3; 08 §5.2). Signed-core columns are never touched.
 *
 * Resolves the transition first (throwing `INVALID_TRANSITION` before any DB call), then —
 * only for a real transition — UPDATEs the bookkeeping columns for `id`, guarded on the
 * observed `currentStatus` so a concurrent transition cannot be clobbered. A `noop`
 * (idempotent ack / `chain_gap`) writes nothing.
 *
 * @throws {DomainError} `INVALID_TRANSITION` — before touching the database.
 */
export async function markSyncResult(
  db: Kysely<OpBookkeepingDatabase>,
  input: MarkSyncResultInput,
): Promise<SyncTransition> {
  const result = resolveSyncTransition(input.currentStatus, input.event);

  if (result.kind === 'transition') {
    await db
      .updateTable('operations')
      .set({
        syncStatus: result.patch.syncStatus,
        syncedAt: result.patch.syncedAt,
        rejectionCode: result.patch.rejectionCode,
        rejectionReason: result.patch.rejectionReason,
      })
      .where('id', '=', input.id)
      .where('syncStatus', '=', input.currentStatus)
      .execute();
  }

  return result;
}

/** The structural view `markRejectionsHandled` writes: who made the op, and when they dealt with it. */
export interface OpRejectionHandledRow {
  id: string;
  userId: string;
  syncStatus: string;
  rejectionHandledAt: number | null;
}
export interface OpRejectionHandledDatabase {
  operations: OpRejectionHandledRow;
}

/**
 * The person whose changes the server refused says they have dealt with them, so the refusals stop
 * asking for attention. Local bookkeeping only: the refusal and its reason stay on record. Only the
 * still-refused, not-yet-handled ops of `makers` are touched (the person's own, and for an owner those
 * of whoever left, as the caller judges); the ids are the rows they were shown, so a refusal that
 * arrived after they looked stays until they have seen it.
 */
export async function markRejectionsHandled(
  db: Kysely<OpRejectionHandledDatabase>,
  input: {
    readonly makers: readonly string[];
    readonly opIds: readonly string[];
    readonly at: number;
  },
): Promise<void> {
  if (input.opIds.length === 0) return;
  await db
    .updateTable('operations')
    .set({ rejectionHandledAt: input.at })
    .where('id', 'in', [...input.opIds])
    .where('userId', 'in', [...input.makers])
    .where('syncStatus', '=', 'rejected')
    .where('rejectionHandledAt', 'is', null)
    .execute();
}

/** The structural view `markRefusalsRedone` reads. */
export interface OpRedoneDatabase {
  operations: OpRejectionHandledRow & { type: string; entityId: string; timestampMs: number };
}

/**
 * A record saved again after the server refused it ("Isi lagi" opens the form with the record's own
 * id): the refusal is dealt with, and so is all that was saved in the same step, which was filled in
 * again with it. Later work on the record was not, so its refusals stay. `apart` are the types of the
 * step that only their own redoing settles (a payment left out of the form was still taken).
 */
export async function markRefusalsRedone(
  db: Kysely<OpRedoneDatabase>,
  op: { readonly id: string; readonly type: string; readonly entityId: string },
  at: number,
  apart: readonly string[],
): Promise<void> {
  const refused = await db
    .selectFrom('operations')
    .select(['userId', 'timestampMs'])
    // Written out, not bound: only so does SQLite use the index of refused ops alone.
    .where('syncStatus', '=', sql.lit('rejected'))
    .where('rejectionHandledAt', 'is', null)
    .where('type', '=', op.type)
    .where('entityId', '=', op.entityId)
    .where('id', '!=', op.id)
    .execute();
  for (const { userId, timestampMs } of refused) {
    await db
      .updateTable('operations')
      .set({ rejectionHandledAt: at })
      .where('syncStatus', '=', sql.lit('rejected'))
      .where('rejectionHandledAt', 'is', null)
      .where('userId', '=', userId)
      .where('timestampMs', '=', timestampMs)
      .$if(apart.length > 0, (query) => query.where('type', 'not in', apart))
      .execute();
  }
}

/**
 * `op` is saved in the step that records `recordId` again: what was refused of its type in that
 * record's refused step is dealt with. Any later change of that type is not a redoing.
 */
export async function markPartRedone(
  db: Kysely<OpRedoneDatabase>,
  op: {
    readonly type: string;
    readonly userId: string;
    readonly timestampMs: number;
  },
  recordId: string,
  recordTypes: readonly string[],
  at: number,
): Promise<void> {
  const steps = await db
    .selectFrom('operations')
    .select(['userId', 'timestampMs', 'syncStatus'])
    .where('entityId', '=', recordId)
    .where('type', 'in', recordTypes)
    .execute();
  const again = steps.some(
    (step) =>
      step.syncStatus === 'local' &&
      step.userId === op.userId &&
      step.timestampMs === op.timestampMs,
  );
  if (!again) return;
  for (const { userId, timestampMs, syncStatus } of steps) {
    if (syncStatus !== 'rejected') continue;
    await db
      .updateTable('operations')
      .set({ rejectionHandledAt: at })
      .where('syncStatus', '=', sql.lit('rejected'))
      .where('rejectionHandledAt', 'is', null)
      .where('type', '=', op.type)
      .where('userId', '=', userId)
      .where('timestampMs', '=', timestampMs)
      .execute();
  }
}

/** The structural view `settleHeldRefusals` writes. */
export interface OpHeldRefusalRow {
  id: string;
  syncStatus: string;
  rejectionCode: string | null;
  rejectionReason: string | null;
  rejectionHandledAt: number | null;
}
export interface OpHeldRefusalDatabase {
  operations: OpHeldRefusalRow;
}

/**
 * The owner decided against held work (server held-work.ts): each op, still refused here as waiting
 * for the owner, takes the refusal it now stands under and asks for its maker's attention again,
 * even if they had marked the wait checked. An op already settled, or not held, is left alone, so the
 * same answer arriving on every pull changes nothing. The op stays `rejected`: only its reason moves.
 */
export async function settleHeldRefusals(
  db: Kysely<OpHeldRefusalDatabase>,
  refusals: readonly { readonly opId: string; readonly code: string; readonly reason: string }[],
): Promise<number> {
  let settled = 0;
  for (const refusal of refusals) {
    const result = await db
      .updateTable('operations')
      .set({
        rejectionCode: refusal.code,
        rejectionReason: refusal.reason,
        rejectionHandledAt: null,
      })
      .where('id', '=', refusal.opId)
      .where('syncStatus', '=', 'rejected')
      .where('rejectionReason', '=', HELD_FOR_OWNER_REASON)
      .executeTakeFirst();
    settled += Number(result.numUpdatedRows);
  }
  return settled;
}

/** The structural view `requeueLostOps` reads and writes. */
export interface OpRequeueRow extends OpBookkeepingRow {
  deviceId: string;
  seq: number;
  signedCoreJcs: string;
  rejectionHandledAt: number | null;
}
export interface OpRequeueDatabase {
  operations: OpRequeueRow;
}

/**
 * The server, restored from a backup, no longer holds this device's chain past `afterSeq`
 * (sync/restored.ts): the changes it had taken are unsent again (`lost`), and so are refused ones
 * that waited for the owner, since what the owner would have decided on is gone too. A settled
 * refusal stays one. A change held only as a chain link (its text cleared) cannot be sent, so it
 * stays as it is.
 */
export async function requeueLostOps(
  db: Kysely<OpRequeueDatabase>,
  input: { readonly deviceId: string; readonly afterSeq: number },
): Promise<{ readonly sent: number; readonly held: readonly string[]; readonly refused: number }> {
  const rows = await db
    .selectFrom('operations')
    .select(['id', 'syncStatus', 'rejectionReason'])
    .where('deviceId', '=', input.deviceId)
    .where('seq', '>', input.afterSeq)
    .where('syncStatus', '!=', 'local')
    .where('signedCoreJcs', '!=', '')
    .execute();
  const sent = rows.filter((row) => row.syncStatus === 'synced').map((row) => row.id);
  const held = rows
    .filter((row) => row.syncStatus === 'rejected' && row.rejectionReason === HELD_FOR_OWNER_REASON)
    .map((row) => row.id);
  const lost = [...sent, ...held];
  for (let at = 0; at < lost.length; at += 500) {
    await db
      .updateTable('operations')
      .set({
        syncStatus: 'local' satisfies OpSyncStatus,
        syncedAt: null,
        rejectionCode: null,
        rejectionReason: null,
        rejectionHandledAt: null,
      })
      .where('id', 'in', lost.slice(at, at + 500))
      .execute();
  }
  return { sent: sent.length, held, refused: rows.length - lost.length };
}
