// What the server prices a received movement at by itself, signed by the business's system device:
// a delivery a Kasir counted in after its bill was entered (the bill's price never reaches a device
// that holds no costs). The source that brought the parts says what a piece cost
// (`StockSourceTarget.systemCost`); a movement already priced keeps its price. The stock_costed rule
// asks the same function, so the server writes only what its own rule accepts.
import type { Kysely } from 'kysely';

import type { InventoryDatabase } from './schema.js';
import type { AllStockSourceTargets } from './stock-source.js';

export interface SystemStockCost {
  readonly itemId: string;
  readonly unitCost: number;
  readonly totalCost: number | null;
}

/**
 * The price the server gives received movement `movementId` in this store, or null: not a receipt,
 * already priced, or its source does not say.
 */
export async function systemStockCost(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the judging side's projection
  db: Kysely<any>,
  sources: Partial<AllStockSourceTargets>,
  scope: { readonly tenantId: string; readonly storeId: string },
  movementId: string,
): Promise<SystemStockCost | null> {
  const inventory = db as Kysely<InventoryDatabase>;
  const movement = await inventory
    .selectFrom('inventoryMovements')
    .select(['kind', 'itemId', 'useKind', 'useId'])
    .where('id', '=', movementId)
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .executeTakeFirst();
  if (movement === undefined || movement.kind !== 'received' || movement.useId === null) {
    return null;
  }
  const priced = await inventory
    .selectFrom('inventoryCosts')
    .select('movementId')
    .where('movementId', '=', movementId)
    .where('tenantId', '=', scope.tenantId)
    .executeTakeFirst();
  if (priced !== undefined) return null;
  const source = (
    sources as Readonly<Record<string, AllStockSourceTargets[keyof AllStockSourceTargets]>>
  )[movement.useKind ?? ''];
  if (source?.systemCost === undefined) return null;
  const cost = await source.systemCost({
    db,
    tenantId: scope.tenantId,
    storeId: scope.storeId,
    sourceId: movement.useId,
    itemId: movement.itemId,
    movementId,
  });
  return cost === null ? null : { itemId: movement.itemId, ...cost };
}
