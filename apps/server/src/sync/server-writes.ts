// The one way the server records ops of its own outside a push: a confirmed QRIS payment, the
// night's "Biaya bank", what a customer does on a public page, a WhatsApp answer, a flag an AI check
// raises. Each is signed by the business's system device, judged by its own rule as the system
// author, folded, and then looked at exactly as a pushed op is (oplog/after-accepted.ts): conflict
// detection and the records the server writes because of it. `appendSystemOp` is lint-restricted to
// this path, so an op cannot be recorded without them.
import { PLATFORM_OP } from '@bolusi/core';
import { createServerProjectionEngine, type DB, type TenantDb } from '@bolusi/db-server';
import type { SignedOperation } from '@bolusi/schemas';

import type { ServerDeps } from '../deps.js';
import { ApiError } from '../errors.js';
import { afterAccepted } from '../oplog/after-accepted.js';
import { lockTenantCounter } from '../oplog/server-seq.js';
import { appendSystemOp } from '../oplog/system-op.js';
import type { SurfacedConflict, SystemIdentity } from './conflict-detection.js';
import { loadSystemIdentity } from './conflict-wiring.js';
import { systemRuleContext } from './system-writes.js';

export type ServerWriteDeps = Pick<
  ServerDeps,
  | 'forTenant'
  | 'tenantPushQueue'
  | 'now'
  | 'serverCrypto'
  | 'newOpLogId'
  | 'opRegistry'
  | 'projections'
  | 'systemKeyStore'
  | 'detectConflicts'
  | 'systemWrites'
  | 'onConflictSurfaced'
>;

export interface ServerWrite {
  readonly storeId: string;
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly schemaVersion: number;
  readonly payload: Record<string, unknown>;
  /** When it happened; now where absent. */
  readonly timestamp?: number;
}

/**
 * Records one op. `refused` is called when the op's own rule refuses it, and must throw, which takes
 * the whole write back. `'unjudged'` is for what has already happened (money Xendit received, a
 * flag), which no rule may turn down.
 */
export type RecordServerOp = (
  write: ServerWrite,
  refused: ((error: unknown) => never | Promise<never>) | 'unjudged',
) => Promise<SignedOperation>;

/**
 * Runs `run` in the business's push queue and one transaction, in the push pipeline's lock order
 * (the tenant counter, then the system chain), and tells people about any conflict it raised once
 * it has committed.
 */
export async function writeAsServer<T>(
  deps: ServerWriteDeps,
  tenantId: string,
  run: (db: TenantDb, record: RecordServerOp) => Promise<T>,
): Promise<T> {
  const { result, surfaced } = await deps.tenantPushQueue(tenantId, () =>
    deps.forTenant(tenantId, async (db) => {
      await lockTenantCounter(db, tenantId);
      const surfaced: SurfacedConflict[] = [];
      const engine = createServerProjectionEngine<DB>(db, tenantId, deps.projections, {
        batchWatermarks: true,
      });
      let identity: SystemIdentity | undefined;
      let wrote = false;
      const record: RecordServerOp = async ({ timestamp, ...write }, refused) => {
        if (deps.systemKeyStore === undefined) throw new ApiError('INTERNAL');
        identity ??= await loadSystemIdentity(db, tenantId, deps.systemKeyStore);
        const { op } = await appendSystemOp(
          db,
          { crypto: deps.serverCrypto, now: deps.now, newId: deps.newOpLogId },
          {
            tenantId,
            ...identity,
            ...write,
            otherStoreId: deps.opRegistry.otherStoreOf(write.type, write.payload),
            timestamp: timestamp ?? deps.now(),
          },
        );
        if (refused !== 'unjudged') {
          try {
            await deps.opRegistry.checkRule(
              op,
              systemRuleContext(db, deps.serverCrypto, deps.now()),
            );
          } catch (error) {
            await refused(error);
          }
        }
        wrote = true;
        await engine.applyPulledOp(op);
        if (op.type === PLATFORM_OP.conflictDetected && op.payload['severity'] === 'significant') {
          surfaced.push({
            conflictId: op.entityId,
            tenantId,
            storeId: op.storeId,
            category: 'conflict',
          });
        }
        const after = await afterAccepted(deps, db, tenantId, [op], (next) =>
          engine.applyPulledOp(next),
        );
        surfaced.push(...after.surfaced);
        return op;
      };
      const result = await run(db, record);
      if (wrote) await engine.advancePulledWatermarks();
      return { result, surfaced };
    }),
  );
  for (const conflict of surfaced) await deps.onConflictSurfaced?.(conflict);
  return result;
}
