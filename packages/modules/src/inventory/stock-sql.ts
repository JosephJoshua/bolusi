// How a store's stock of each part is counted, in SQL: shared by the parts queries and smart
// reordering (reorder-plan.ts), which also needs it as it stood at an earlier time. Runs on the
// device's SQLite and the server's Postgres alike.
import { sql } from 'kysely';

import type { ReadonlyProjectionDb } from '@bolusi/core';

import type { StockPlace } from './constants.js';
import type { InventoryDatabase } from './schema.js';

/** The store whose stock is read. */
export interface StockScope {
  readonly db: ReadonlyProjectionDb<InventoryDatabase>;
  readonly tenantId: string;
  readonly storeId: string | null;
}

/**
 * Each part's latest count of `place` in this store (latest by when it was counted), as `rn = 1`;
 * only counts made before `before` when it is given.
 */
function latestCounts(scope: StockScope, place: StockPlace, before?: number) {
  let query = scope.db
    .selectFrom('inventoryMovements')
    .select([
      'itemId',
      'counted',
      'at',
      'id',
      sql<number>`row_number() over (partition by item_id order by at desc, id desc)`.as('rn'),
    ])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('kind', '=', 'counted')
    .where('place', '=', place);
  if (before !== undefined) query = query.where('at', '<', before);
  return query;
}

/**
 * This store's stock per part in one place, as a subquery to join: the latest count of that place,
 * plus every movement in or out of it made after that count. Made after, by when it happened on the
 * phone, not when it synced: a take made before the count is already in what was counted, one made
 * after still comes off, and of two counts the later one stands. Without a count it is the
 * movements alone. A movement's change to the place is constants.ts `placeQty`. With `before`, the
 * stock as it stood then: only what happened before it counts.
 */
export function stockByPart(
  scope: StockScope,
  place: StockPlace,
  partIds?: readonly string[],
  before?: number,
) {
  let query = scope.db
    .selectFrom('inventoryMovements as m')
    .leftJoin(latestCounts(scope, place, before).as('l'), (join) =>
      join.onRef('l.itemId', '=', 'm.itemId').on('l.rn', '=', 1),
    )
    .select([
      'm.itemId',
      sql<number | string>`coalesce(max(l.counted), 0) + coalesce(sum(case
        when m.kind <> 'counted' and (l.at is null or m.at > l.at or (m.at = l.at and m.id > l.id))
        then (case when m.place = ${place} then m.qty else 0 end)
          - (case when m.from_place = ${place} then m.qty else 0 end)
        else 0 end), 0)`.as('onHand'),
    ])
    .where('m.tenantId', '=', scope.tenantId)
    .where('m.storeId', '=', scope.storeId)
    .groupBy('m.itemId');
  if (partIds !== undefined) query = query.where('m.itemId', 'in', partIds);
  if (before !== undefined) query = query.where('m.at', '<', before);
  return query;
}
