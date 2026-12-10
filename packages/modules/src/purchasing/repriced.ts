// "Harga tagihan beda": deliveries the server repriced to their bill over the price typed at
// receiving (server sync/purchasing-conflicts.ts). The bill wins; the owner looks at each, opens the
// order to fix the bill if the bill was wrong, and marks it checked. Shared by Perlu dicek on the
// phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { PURCHASING_CONFLICT_KEY } from './constants.js';
import type { PurchasingModule } from './manifest.js';
import type { RepricedDeliveryRow } from './queries.js';

export interface RepricedDelivery extends RepricedDeliveryRow {
  readonly conflictId: string;
}

/**
 * The repriced deliveries still to be checked. Null for someone who cannot check them or read
 * costs: their Perlu dicek leaves it out.
 */
export async function readRepricedDeliveries(
  purchasing: ModulePort<PurchasingModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly RepricedDelivery[] | null> {
  if (
    purchasing === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !purchasing.hasPermission(INVENTORY_PERMISSION.readCost)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: PURCHASING_CONFLICT_KEY.billRepriced,
      status: 'surfaced',
      limit: CONFLICTS_PAGE_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byMovement = new Map(flagged.map((row) => [row.entityId, row.id]));
  const rows = (
    await purchasing.query('repricedDeliveries', { movementIds: [...byMovement.keys()] })
  ).rows;
  return rows.flatMap((row) => {
    const conflictId = byMovement.get(row.movementId);
    return conflictId === undefined ? [] : [{ ...row, conflictId }];
  });
}
