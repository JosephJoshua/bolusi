// What the server does with ops it just took, whoever wrote them: conflict detection (01 §8.2),
// then the records it writes itself (sync/system-writes.ts), then detection over those. A pushed
// batch (pipeline.ts) and an op the server records on its own (sync/server-writes.ts) both come
// through here, so neither can be taken without being looked at.
import type { TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';

import type { SurfacedConflict } from '../sync/conflict-detection.js';
import type { OplogPipelineDeps, Standing } from './types.js';

export type AfterAcceptedDeps = Pick<OplogPipelineDeps, 'detectConflicts' | 'systemWrites'>;

/**
 * Runs in the transaction that took `accepted`, all of them already in the log and folded. `fold`
 * applies each op written here through the caller's projection engine. Returns the conflicts to
 * tell people about once the transaction has committed, and the ops the server wrote.
 */
export async function afterAccepted(
  deps: AfterAcceptedDeps,
  db: TenantDb,
  tenantId: string,
  accepted: readonly SignedOperation[],
  fold: (op: SignedOperation) => Promise<unknown>,
  /** By op id: the refusal an accepted op stands despite (core `refuseUnlessUnheard`). */
  stands?: ReadonlyMap<string, Standing>,
): Promise<{
  readonly surfaced: readonly SurfacedConflict[];
  readonly written: readonly SignedOperation[];
}> {
  const surfaced: SurfacedConflict[] = [];
  const written: SignedOperation[] = [];
  if (accepted.length === 0) return { surfaced, written };
  const detect = async (ops: readonly SignedOperation[]): Promise<void> => {
    if (deps.detectConflicts === undefined || ops.length === 0) return;
    const detection = await deps.detectConflicts(
      db,
      tenantId,
      ops,
      ops === accepted ? stands : undefined,
    );
    // A detection op folds like any accepted op; `appendSystemOp` already put it in the log.
    for (const op of detection.ops) await fold(op);
    surfaced.push(...detection.surfaced);
  };
  await detect(accepted);
  if (deps.systemWrites !== undefined) {
    await deps.systemWrites(db, tenantId, accepted, async (op) => {
      await fold(op);
      written.push(op);
    });
    // The server's own writes are checked like a device's (a delivery repriced to its bill).
    await detect(written);
  }
  return { surfaced, written };
}
