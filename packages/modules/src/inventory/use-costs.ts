// What parts cost the store on many uses at once (a month of servisan, for commission), read from
// the same movements and prices as one part's cost (queries.ts `itemCost`) and folded the same way
// (cost.ts). Takes any reader, so a rule on the server and a query on a device read alike.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { CHUNK, chunks } from '../shared/chunks.js';
import type { MovementKind, StockPlace } from './constants.js';
import { consignmentTermsOf } from './consignment.js';
import {
  byTime,
  costOnUse,
  foldCost,
  OWN_ITEM,
  type ConsignmentTerm,
  type CostFold,
  type CostMovement,
} from './cost.js';
import type { InventoryDatabase } from './schema.js';

export interface CostScope {
  readonly tenantId: string;
  readonly storeId: string;
}

export interface CostedMovement extends CostMovement {
  readonly label: string | null;
  readonly useKind: string | null;
  readonly useId: string | null;
}

export interface CostedItem {
  rows: CostedMovement[];
  fold: CostFold;
  /** The item's Titip jual terms the fold ran with: a refold of `rows` passes them again. */
  terms: readonly ConsignmentTerm[];
}

/** Past this many parts asked, the store's movements are read in one pass and the rest skipped. */
const WHOLE_STORE_PAST = 4 * CHUNK;

/**
 * Each part's movements in this store with the prices typed for its receipts, and their fold: at
 * the moving average for the business's own goods, at the payout for Titip jual (cost.ts).
 * `'all'` reads every part the store ever moved, in one pass (a report over the whole store).
 */
export async function costedItems(
  db: ReadonlyProjectionDb<InventoryDatabase>,
  scope: CostScope,
  itemIds: readonly string[] | 'all',
): Promise<Map<string, CostedItem>> {
  const byItem = new Map<string, CostedMovement[]>();
  /** Whose goods the server judged each movement to be; none for one it has not judged. */
  const owners = new Map<string, string | null>();
  const wanted = itemIds === 'all' ? null : new Set(itemIds);
  // Most of a store's parts (a report over months) read in one pass, as for all of them.
  const slices = wanted === null || wanted.size > WHOLE_STORE_PAST ? [null] : chunks([...wanted]);
  for (const ids of slices) {
    let movements = db
      .selectFrom('inventoryMovements as m')
      // A receipt's price, typed or recorded by the server, keyed by its movement.
      .leftJoin('inventoryCosts as c', 'c.movementId', 'm.id')
      .select([
        'm.id',
        'm.itemId',
        'm.at',
        'm.kind',
        'm.qty',
        'm.place',
        'm.fromPlace',
        'm.counted',
        'm.useLabel',
        'm.useKind',
        'm.useId',
        'c.unitCost',
        'c.totalCost',
      ])
      .where('m.tenantId', '=', scope.tenantId)
      .where('m.storeId', '=', scope.storeId);
    if (ids !== null) movements = movements.where('m.itemId', 'in', ids);
    let owned = db
      .selectFrom('inventoryMovementOwners')
      .select(['movementId', 'supplierId'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId);
    if (ids !== null) owned = owned.where('itemId', 'in', ids);
    for (const row of await owned.execute()) owners.set(row.movementId, row.supplierId);
    for (const row of await movements.execute()) {
      if (wanted !== null && !wanted.has(row.itemId)) continue;
      const list = byItem.get(row.itemId) ?? [];
      list.push({
        id: row.id,
        at: Number(row.at),
        kind: row.kind as MovementKind,
        qty: Number(row.qty),
        place: row.place as StockPlace,
        fromPlace: row.fromPlace as StockPlace | null,
        counted: row.counted === null ? null : Number(row.counted),
        unitCost: row.unitCost === null ? null : Number(row.unitCost),
        totalCost: row.totalCost === null ? null : Number(row.totalCost),
        label: row.useLabel,
        useKind: row.useKind,
        useId: row.useId,
        ...(owners.has(row.id) ? { consignedBy: owners.get(row.id) ?? null } : {}),
      });
      byItem.set(row.itemId, list);
    }
  }
  const items = wanted === null ? [...byItem.keys()] : [...wanted];
  const termsOf = await consignmentTermsOf(db, scope.tenantId, items);
  const out = new Map<string, CostedItem>();
  for (const itemId of items) {
    // In time order once, so the fold and every later read of a moment need not sort again.
    const rows = (byItem.get(itemId) ?? []).sort(byTime);
    const terms = termsOf.get(itemId) ?? OWN_ITEM;
    out.set(itemId, { rows, fold: foldCost(rows, terms), terms });
  }
  return out;
}

/**
 * What the parts still out on each use cost the store, each at its average when taken: 0 for a use
 * that took none, null while a price it depends on is not typed yet.
 */
export async function costsOfUses(
  db: ReadonlyProjectionDb<InventoryDatabase>,
  scope: CostScope,
  useKind: string,
  useIds: readonly string[],
): Promise<Map<string, number | null>> {
  const uses = new Map<string, Set<string>>();
  for (const ids of chunks([...new Set(useIds)])) {
    const rows = await db
      .selectFrom('inventoryMovements')
      .select(['itemId', 'useId'])
      .distinct()
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('useKind', '=', useKind)
      .where('useId', 'in', ids)
      .execute();
    for (const row of rows) {
      const items = uses.get(row.useId!) ?? new Set<string>();
      items.add(row.itemId);
      uses.set(row.useId!, items);
    }
  }
  const items = await costedItems(
    db,
    scope,
    [...uses.values()].flatMap((set) => [...set]),
  );
  const out = new Map<string, number | null>();
  for (const useId of useIds) {
    let total: number | null = 0;
    for (const itemId of uses.get(useId) ?? []) {
      const { rows, fold } = items.get(itemId)!;
      const onUse = rows.filter((row) => row.useKind === useKind);
      const { cost } = costOnUse(onUse, fold, useId);
      total = total === null || cost === null ? null : total + cost;
    }
    out.set(useId, total);
  }
  return out;
}
