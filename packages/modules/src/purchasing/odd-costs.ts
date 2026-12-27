// "Harga beli jauh berbeda": buy prices typed far from the item's last one (inventory/odd-cost.ts),
// flagged by the server (sync/inventory-conflicts.ts). One put right since is no longer listed. Shared
// by Perlu dicek on the phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { INVENTORY_CONFLICT_KEY, INVENTORY_PERMISSION } from '../inventory/constants.js';
import type { InventoryModule } from '../inventory/manifest.js';
import type { OddCostRow } from '../inventory/odd-cost.js';
import { PURCHASING_PERMISSION } from './constants.js';
import type { PurchasingModule } from './manifest.js';

export interface OddCost extends OddCostRow {
  readonly conflictId: string;
  /** The order it came in on, to open; null for Modal awal, or for who does not see orders. */
  readonly orderId: string | null;
}

/** The odd prices still to be checked; null for someone who cannot check them or read costs. */
export async function readOddCosts(
  inventory: ModulePort<InventoryModule> | undefined,
  purchasing: ModulePort<PurchasingModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly OddCost[] | null> {
  if (
    inventory === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !inventory.hasPermission(INVENTORY_PERMISSION.readCost)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: INVENTORY_CONFLICT_KEY.oddCost,
      status: 'surfaced',
      limit: CONFLICTS_PAGE_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byMovement = new Map(flagged.map((row) => [row.entityId, row.id]));
  const { rows } = await inventory.query('oddCosts', { movementIds: [...byMovement.keys()] });
  const receiptIds = rows.flatMap((row) => row.receiptId ?? []);
  const orders =
    receiptIds.length === 0 || purchasing?.hasPermission(PURCHASING_PERMISSION.buy) !== true
      ? []
      : (await purchasing.query('receiptOrders', { receiptIds })).rows;
  const orderOf = new Map(orders.map((order) => [order.receiptId, order.orderId]));
  return rows.flatMap((row) => {
    const conflictId = byMovement.get(row.movementId);
    if (conflictId === undefined) return [];
    return [{ ...row, conflictId, orderId: orderOf.get(row.receiptId ?? '') ?? null }];
  });
}
