// "Stok berkurang saat dihitung": the single counts that set a part's stock lower than recorded
// (server sync/inventory-conflicts.ts). Each wrote parts off, so the business owner looks at it and
// marks it checked. Shared by Perlu dicek on the phone and the PC.
import {
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { INVENTORY_CONFLICT_KEY, INVENTORY_PERMISSION } from './constants.js';
import type { InventoryModule } from './manifest.js';
import { MOVEMENTS_BY_ID_MAX, type NamedMovementRow } from './queries.js';

export interface LoweredCount {
  readonly conflictId: string;
  readonly movement: NamedMovementRow;
}

/**
 * The flagged counts still to be checked, newest first, but for one this person made, which someone
 * else checks. Null for someone who cannot check them: their Perlu dicek leaves the section out.
 */
export async function readLoweredCounts(
  inventory: ModulePort<InventoryModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly LoweredCount[] | null> {
  if (
    inventory === undefined ||
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !inventory.hasPermission(INVENTORY_PERMISSION.read)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: INVENTORY_CONFLICT_KEY.stockLowered,
      status: 'surfaced',
      limit: MOVEMENTS_BY_ID_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byConflict = new Map(flagged.map((row) => [row.entityId, row.id]));
  const movements = await inventory.query('movementsById', {
    ids: [...byConflict.keys()],
  });
  return movements.rows.flatMap((movement) => {
    const conflictId = byConflict.get(movement.id);
    return conflictId === undefined ? [] : [{ conflictId, movement }];
  });
}
