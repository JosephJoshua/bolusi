// One op the server records for a customer who acts on a public page without an account (a servisan
// status answer, a reseller's order, a booking request). Signed by the business's system device,
// judged by the op's own rule as the system author, and folded, inside the caller's transaction:
// a refusal must throw there, which takes the whole write back.
//
// The caller holds the push pipeline's lock order: the tenant counter first (`lockTenantCounter`).
import { createServerProjectionEngine, type DB, type TenantDb } from '@bolusi/db-server';

import type { ServerDeps } from '../deps.js';
import { ApiError } from '../errors.js';
import { appendSystemOp } from '../oplog/system-op.js';
import { loadSystemIdentity } from './conflict-wiring.js';
import { systemRuleContext } from './system-writes.js';

export interface PublicWrite {
  readonly storeId: string;
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly schemaVersion: number;
  readonly payload: Record<string, unknown>;
}

/** Whether the op's rule took it. On false the caller throws. */
export async function recordPublicWrite(
  deps: ServerDeps,
  db: TenantDb,
  tenantId: string,
  write: PublicWrite,
): Promise<boolean> {
  const keyStore = deps.systemKeyStore;
  if (keyStore === undefined) throw new ApiError('INTERNAL');
  const identity = await loadSystemIdentity(db, tenantId, keyStore);
  const { op } = await appendSystemOp(
    db,
    { crypto: deps.serverCrypto, now: deps.now, newId: deps.newOpLogId },
    {
      tenantId,
      ...identity,
      ...write,
      otherStoreId: deps.opRegistry.otherStoreOf(write.type, write.payload),
      timestamp: deps.now(),
    },
  );
  try {
    await deps.opRegistry.checkRule(op, systemRuleContext(db, deps.serverCrypto, deps.now()));
  } catch {
    return false;
  }
  const engine = createServerProjectionEngine<DB>(db, tenantId, deps.projections, {
    batchWatermarks: true,
  });
  await engine.applyPulledOp(op);
  await engine.advancePulledWatermarks();
  return true;
}
