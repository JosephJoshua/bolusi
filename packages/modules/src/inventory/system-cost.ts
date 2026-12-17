// What the server prices a received movement at by itself, signed by the business's system device:
// a delivery a Kasir counted in after its bill was entered (the bill's price never reaches a device
// that holds no costs). The source that brought the parts says what a piece cost
// (`StockSourceTarget.systemCost`); a movement already priced keeps its price, unless the source's
// price wins (a delivery's bill over the price typed at receiving). The stock_costed rule
// asks the same function, so the server writes only what its own rule accepts.
import type { Kysely } from 'kysely';

import { FROZEN_SEND_KINDS } from './constants.js';
import type { InventoryDatabase } from './schema.js';
import type { AllStockSourceTargets } from './stock-source.js';
import { costedItems } from './use-costs.js';

export interface SystemStockCost {
  readonly itemId: string;
  readonly unitCost: number;
  readonly totalCost: number | null;
}

/**
 * The price the server gives received movement `movementId` in this store, or null: not a receipt,
 * already priced (at that price, or by a source whose price does not win), or its source does not say.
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
  if (movement === undefined || movement.useId === null) return null;
  // A Kiriman's or a return's parts leaving: frozen at the average when they left, once.
  if (movement.kind === 'sent' && FROZEN_SEND_KINDS.includes(movement.useKind ?? '')) {
    const frozen = await inventory
      .selectFrom('inventoryCosts')
      .select('movementId')
      .where('movementId', '=', movementId)
      .where('tenantId', '=', scope.tenantId)
      .executeTakeFirst();
    if (frozen !== undefined) return null;
    const fold = (await costedItems(db as never, scope, [movement.itemId])).get(movement.itemId);
    // Titip jual on a Kiriman is still its supplier's: no store pays another for it.
    if (fold?.fold.consigned.has(movementId) === true) return null;
    const unitCost = fold?.fold.at.get(movementId) ?? null;
    return unitCost === null ? null : { itemId: movement.itemId, unitCost, totalCost: null };
  }
  if (movement.kind !== 'received') return null;
  const priced = await inventory
    .selectFrom('inventoryCosts')
    .select(['unitCost', 'totalCost'])
    .where('movementId', '=', movementId)
    .where('tenantId', '=', scope.tenantId)
    .executeTakeFirst();
  const source = (
    sources as Readonly<Record<string, AllStockSourceTargets[keyof AllStockSourceTargets]>>
  )[movement.useKind ?? ''];
  if (source?.systemCost === undefined) return null;
  if (priced !== undefined && source.systemCostWins !== true) return null;
  const cost = await source.systemCost({
    db,
    tenantId: scope.tenantId,
    storeId: scope.storeId,
    sourceId: movement.useId,
    itemId: movement.itemId,
    movementId,
  });
  if (
    cost === null ||
    (priced !== undefined &&
      Number(priced.unitCost) === cost.unitCost &&
      (priced.totalCost === null ? null : Number(priced.totalCost)) === cost.totalCost)
  ) {
    return null;
  }
  return { itemId: movement.itemId, ...cost };
}
