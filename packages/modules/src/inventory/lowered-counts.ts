// The single counts the server flags: "Stok berkurang saat dihitung", which set a part's stock lower
// than recorded, and "Jumlah hitung jauh lebih banyak", far above it
// (server sync/inventory-conflicts.ts). The business owner looks at each and marks it
// checked. Shared by Perlu dicek on the phone and the PC.
import {
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { INVENTORY_PERMISSION, type INVENTORY_CONFLICT_KEY } from './constants.js';
import type { InventoryModule } from './manifest.js';
import { MOVEMENTS_BY_ID_MAX, type NamedMovementRow } from './queries.js';

export interface FlaggedCount {
  readonly conflictId: string;
  readonly movement: NamedMovementRow;
}

/**
 * The flagged counts still to be checked, newest first, but for one this person made, which someone
 * else checks. Null for someone who cannot check them: their Perlu dicek leaves the section out.
 */
export async function readFlaggedCounts(
  inventory: ModulePort<InventoryModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
  conflictKey: typeof INVENTORY_CONFLICT_KEY.stockLowered | typeof INVENTORY_CONFLICT_KEY.oddCount,
): Promise<readonly FlaggedCount[] | null> {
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
      conflictKey,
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
