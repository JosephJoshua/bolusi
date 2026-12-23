// "Sering kembali rusak": a part, or a supplier, whose pieces keep coming back faulty (server
// sync/often-faulty-conflicts.ts). Someone who may check it decides whether to keep buying, with the
// counts in Laporan › Kembali garansi. Shared by Perlu dicek on the phone and the PC.
import {
  CONFLICTS_PAGE_MAX,
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import type { PurchasingModule } from '../purchasing/manifest.js';
import {
  INVENTORY_CONFLICT_KEY,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_PERMISSION,
} from './constants.js';
import type { InventoryModule } from './manifest.js';

export interface OftenFaulty {
  readonly conflictId: string;
  readonly kind: 'item' | 'supplier';
  readonly id: string;
  readonly name: string;
  readonly at: number;
}

/** The flags still to be checked. Null for someone who cannot check them or read parts. */
export async function readOftenFaulty(
  inventory: ModulePort<InventoryModule> | undefined,
  purchasing: ModulePort<PurchasingModule> | undefined,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly OftenFaulty[] | null> {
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
      conflictKey: INVENTORY_CONFLICT_KEY.oftenFaulty,
      status: 'surfaced',
      limit: CONFLICTS_PAGE_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  const isItem = (row: (typeof flagged)[number]) => row.entityType === INVENTORY_ITEM_ENTITY;
  // Suppliers are read by whoever receives deliveries; to anyone else the flag has no name to show.
  const suppliers =
    flagged.every(isItem) || purchasing?.hasPermission(INVENTORY_PERMISSION.receive) !== true
      ? []
      : (await purchasing.query('listSuppliers', { includeArchived: true })).rows;
  const found = await Promise.all(
    flagged.map(async (row): Promise<OftenFaulty | null> => {
      const item = isItem(row);
      const name = item
        ? (await inventory.query('getItem', { itemId: row.entityId, movements: 1 })).rows[0]?.name
        : suppliers.find((supplier) => supplier.id === row.entityId)?.name;
      return name === undefined
        ? null
        : {
            conflictId: row.id,
            kind: item ? 'item' : 'supplier',
            id: row.entityId,
            name,
            at: row.detectedAt,
          };
    }),
  );
  return found.filter((one) => one !== null);
}
