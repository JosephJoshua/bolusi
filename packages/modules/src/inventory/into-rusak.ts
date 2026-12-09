// "Masuk Rusak": parts put into Rusak by hand, set aside by a Manajer or put back damaged by a
// technician (server sync/inventory-conflicts.ts). The owner looks at each, with its note or photo,
// and marks it checked (owner decision 2026-12-09). Shared by Perlu dicek on the phone and the PC.
import {
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { INVENTORY_CONFLICT_KEY, INVENTORY_PERMISSION } from './constants.js';
import type { InventoryModule } from './manifest.js';
import { MOVEMENTS_BY_ID_MAX, type NamedMovementRow } from './queries.js';

export interface IntoRusak {
  readonly conflictId: string;
  readonly movement: NamedMovementRow;
}

/**
 * The flagged moves into Rusak still to be checked, but for one this person made, which someone
 * else checks. Null for someone who cannot check them: their Perlu dicek leaves the section out.
 */
export async function readIntoRusak(
  inventory: ModulePort<InventoryModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly IntoRusak[] | null> {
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
      conflictKey: INVENTORY_CONFLICT_KEY.intoRusak,
      status: 'surfaced',
      limit: MOVEMENTS_BY_ID_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byMovement = new Map(flagged.map((row) => [row.entityId, row.id]));
  const movements = await inventory.query('movementsById', { ids: [...byMovement.keys()] });
  return movements.rows.flatMap((movement) => {
    const conflictId = byMovement.get(movement.id);
    return conflictId === undefined ? [] : [{ conflictId, movement }];
  });
}
