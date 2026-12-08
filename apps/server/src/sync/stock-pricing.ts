// Stock the server prices itself (owner decision 2026-12-08): a supplier delivery counted in after
// its bill was entered gets the bill's price. Whoever receives it may hold no costs or bills (a
// Kasir's phone, least-privilege sync), so the device can't price it, and a bill save prices only
// what had arrived by then. A Kiriman arrival is the same: it comes in at the sending store's
// average when the parts left, which the receiving store's devices may not hold. So when the server accepts a received movement, it asks the movement's
// source what a piece cost (`serverStockCost`, the same landed cost a bill save writes) and records
// it as `inventory.stock_costed`, signed by the business's system device, in the push transaction,
// as conflict detection writes its flags. The op is judged by the stock_costed rule first, as the
// system author (`bySystem`), so the server writes only what its own rule accepts.
//
// Built only when a system key store is configured (deps.ts); without one nothing is priced here
// and a bill saved again still prices the delivery.
import type { OpRuleContext, CryptoPort } from '@bolusi/core';
import type { DB, TenantDb } from '@bolusi/db-server';
import { INVENTORY_COST_ENTITY, INVENTORY_OP } from '@bolusi/modules/inventory';
import { serverStockCost } from '@bolusi/modules';
import type { SignedOperation } from '@bolusi/schemas';

import { appendSystemOp } from '../oplog/system-op.js';
import type { OpRegistry } from '../oplog/types.js';
import { loadSystemIdentity, type SystemKeyStore } from './conflict-wiring.js';
import type { SystemIdentity } from './conflict-detection.js';

export type PriceStockFn = (
  db: TenantDb,
  tenantId: string,
  accepted: readonly SignedOperation[],
) => Promise<readonly SignedOperation[]>;

export interface StockPricingDeps {
  readonly keyStore: SystemKeyStore;
  readonly registry: OpRegistry;
  readonly crypto: CryptoPort;
  readonly now: () => number;
  readonly newId: () => string;
}

/** The rule context for an op the server writes itself: nobody's permissions, the system's say. */
function systemRuleContext(db: TenantDb, crypto: CryptoPort, now: number): OpRuleContext<DB> {
  return {
    db: db as unknown as OpRuleContext<DB>['db'],
    bySystem: true,
    receivedAt: now,
    holdsPermission: () => Promise.resolve(false),
    rolesOf: () => Promise.resolve([]),
    withinLimit: () => Promise.resolve(false),
    sha256: (data) => crypto.sha256(data),
  };
}

export function buildStockPricing(deps: StockPricingDeps): PriceStockFn {
  return async (db, tenantId, accepted) => {
    const out: SignedOperation[] = [];
    let identity: SystemIdentity | undefined;
    for (const received of accepted) {
      if (received.type !== INVENTORY_OP.stockReceived || received.storeId === null) continue;
      const scope = { tenantId, storeId: received.storeId };
      const price = await serverStockCost(db, scope, received.entityId);
      if (price === null) continue;
      identity ??= await loadSystemIdentity(db, tenantId, deps.keyStore);
      const now = deps.now();
      const content = {
        storeId: received.storeId,
        type: INVENTORY_OP.stockCosted,
        entityType: INVENTORY_COST_ENTITY,
        entityId: received.entityId,
        schemaVersion: 1,
        payload: { itemId: price.itemId, unitCost: price.unitCost },
        // Never before the delivery it prices, whatever the phone's clock said.
        timestamp: Math.max(now, received.timestamp),
      };
      const candidate = {
        ...received,
        ...content,
        id: deps.newId(),
        userId: identity.systemUserId,
        deviceId: identity.systemDeviceId,
        source: 'system',
      } as SignedOperation;
      try {
        await deps.registry.checkRule(candidate, systemRuleContext(db, deps.crypto, now));
      } catch (error) {
        // The rule and `serverStockCost` read the same records, so this is a bug, not a verdict:
        // the delivery stays unpriced rather than failing the push that brought it.
        console.error('[stock-pricing] the rule refused the server price', {
          tenantId,
          movementId: received.entityId,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      const { op } = await appendSystemOp(
        db,
        { crypto: deps.crypto, now: deps.now, newId: deps.newId },
        { tenantId, ...identity, ...content },
      );
      out.push(op);
    }
    return out;
  };
}
