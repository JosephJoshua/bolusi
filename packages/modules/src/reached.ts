// Whom the changes a server just took reach (shared/reached.ts), across the modules that make them.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { INVENTORY_OP } from './inventory/constants.js';
import type { InventoryDatabase } from './inventory/schema.js';
import { requestsReached, transfersArrived, transfersSent } from './inventory/transfers/reached.js';
import { PURCHASING_OP } from './purchasing/constants.js';
import { deliveriesReached } from './purchasing/reached.js';
import type { PurchasingDatabase } from './purchasing/schema.js';
import { REPAIR_OP } from './repair/constants.js';
import { phonesReached, ticketsReached } from './repair/reached.js';
import type { RepairDatabase } from './repair/schema.js';
import type { Reached, ReachedKind } from './shared/reached.js';

export { reaches, REACHED_WORDS, type Reached, type ReachedKind } from './shared/reached.js';

type Db = ReadonlyProjectionDb<RepairDatabase & InventoryDatabase & PurchasingDatabase>;

/** What each change may tell. Read again from its record, which says whether it still holds. */
const TELLS: Readonly<
  Record<
    string,
    {
      readonly kind: ReachedKind;
      readonly read: (
        db: Db,
        tenantId: string,
        pick: { readonly ids: readonly string[] },
      ) => Promise<Reached[]>;
    }
  >
> = {
  [REPAIR_OP.technicianAssigned]: { kind: 'assigned', read: ticketsReached },
  [REPAIR_OP.markedRepaired]: { kind: 'finished', read: ticketsReached },
  [REPAIR_OP.unrepairableMarked]: { kind: 'unrepairable', read: ticketsReached },
  [REPAIR_OP.storeJobSent]: { kind: 'phoneSent', read: phonesReached },
  [REPAIR_OP.storeJobReturned]: { kind: 'phoneDone', read: phonesReached },
  [INVENTORY_OP.transferSent]: { kind: 'goodsSent', read: transfersSent },
  [INVENTORY_OP.transferReceived]: { kind: 'goodsArrived', read: transfersArrived },
  [INVENTORY_OP.stockRequested]: { kind: 'goodsAsked', read: requestsReached },
  [INVENTORY_OP.stockRequestDeclined]: { kind: 'goodsDeclined', read: requestsReached },
  [PURCHASING_OP.orderReceived]: { kind: 'orderArrived', read: deliveriesReached },
};

/** Whether any of these changes may tell someone, without reading anything. */
export function mayReach(ops: readonly { readonly type: string }[]): boolean {
  return ops.some((op) => TELLS[op.type] !== undefined);
}

/** Whom these changes reach, each once, as their records stand now. */
export async function reachedBy(
  db: Db,
  tenantId: string,
  ops: readonly { readonly id: string; readonly type: string; readonly entityId: string }[],
): Promise<Reached[]> {
  const news: Reached[] = [];
  const changes = new Set(ops.map((op) => op.id));
  for (const [type, { kind, read }] of Object.entries(TELLS)) {
    const ids = [...new Set(ops.filter((op) => op.type === type).map((op) => op.entityId))];
    if (ids.length === 0) continue;
    news.push(
      ...(await read(db, tenantId, { ids })).filter(
        (one) => one.kind === kind && (one.change === undefined || changes.has(one.change)),
      ),
    );
  }
  return news;
}
