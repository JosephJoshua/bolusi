// Idempotent replay: dedupe by op `id` (05 §5). A replayed already-accepted op returns `duplicate`,
// consumes no serverSeq, inserts nothing, records no anomaly; a replayed refused op gets its stored
// answer. Both are read ONCE per push batch for every op id in it, not per op. The reads are
// RLS-scoped (tenant-bound handle), served by the operations PK and refused_operations' key.
import type { TenantDb } from '@bolusi/db-server';
import type { RejectionCode, SignedOperation } from '@bolusi/schemas';

export interface StoredRefusal {
  readonly hash: string;
  readonly code: RejectionCode;
  readonly reason: string;
}

/**
 * What an op id was logged for. A phone set up again re-signs the changes it had saved (core
 * auth/carry-over.ts), so the same change may come back from another device at another position with
 * another hash; what it records never moves.
 */
export type LoggedOp = Pick<
  SignedOperation,
  'type' | 'entityId' | 'userId' | 'storeId' | 'timestamp'
>;

/** What the server already decided about a push batch's op ids, kept current as the batch runs. */
export interface BatchVerdicts {
  /** The ops already in this tenant's log, by id. */
  readonly accepted: Map<string, LoggedOp>;
  /** The pushing device's earlier refusals, by op id. */
  readonly refused: Map<string, StoredRefusal>;
}

export async function loadBatchVerdicts(
  db: TenantDb,
  deviceId: string,
  opIds: readonly string[],
): Promise<BatchVerdicts> {
  if (opIds.length === 0) return { accepted: new Map(), refused: new Map() };
  // Sequential: both run on the one transaction connection.
  const accepted = await db
    .selectFrom('operations')
    .select(['id', 'type', 'entityId', 'userId', 'storeId', 'timestampMs'])
    .where('id', 'in', opIds)
    .execute();
  const refused = await db
    .selectFrom('refusedOperations')
    .select(['id', 'hash', 'code', 'reason'])
    .where('id', 'in', opIds)
    .where('deviceId', '=', deviceId)
    .execute();
  return {
    accepted: new Map(
      accepted.map(({ id, timestampMs, ...row }) => [
        id,
        { ...row, timestamp: Number(timestampMs) },
      ]),
    ),
    refused: new Map(
      refused.map((row) => [
        row.id,
        { hash: row.hash, code: row.code as RejectionCode, reason: row.reason },
      ]),
    ),
  };
}

/**
 * Whether the log holds this very change. A new change under a logged id is no replay: answered as
 * one, it would complete its unit unrecorded (a kasbon's money out without its record in Gaji).
 */
export function isLogged(verdicts: BatchVerdicts, op: SignedOperation): boolean {
  const logged = verdicts.accepted.get(op.id);
  return (
    logged !== undefined &&
    logged.type === op.type &&
    logged.entityId === op.entityId &&
    logged.userId === op.userId &&
    logged.storeId === op.storeId &&
    logged.timestamp === op.timestamp
  );
}

/**
 * The earlier refusal of this op, if the server already refused it. A re-push (a retried batch
 * whose response was lost) gets the same answer, never a second verdict: the op's chain position
 * is already spent, so judging it again would read it as a reordered op. Matched on the hash too:
 * only the very op that was refused gets the stored answer. Anything else carrying its id goes
 * through full validation (and fails the binding/chain steps).
 */
export function findRefusal(
  verdicts: BatchVerdicts,
  op: { readonly id: string; readonly hash: string },
): { readonly code: RejectionCode; readonly reason: string } | undefined {
  const refusal = verdicts.refused.get(op.id);
  return refusal?.hash === op.hash ? refusal : undefined;
}
