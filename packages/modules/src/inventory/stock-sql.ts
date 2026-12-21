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
 * This store's stock per part in one place, as a subquery to join: the latest count of that place,
 * plus every movement in or out of it made after that count. Made after, by when it happened on the
 * phone, not when it synced: a take made before the count is already in what was counted, one made
 * after still comes off, and of two counts the later one stands. Phones stamp work with the
 * server's time carried forward since their last pull (core sync/anchored-clock.ts), so a phone
 * clock set a few hours wrong still puts a sale on the right side of a count. Without a count it is the
 * movements alone. A movement's change to the place is constants.ts `placeQty`. With `before`, the
 * stock as it stood then: only what happened before it counts.
 *
 * One pass over the movements in the order they happened (the index's order), each marked with how
 * many counts of the place come after it: those with none are the latest count and what followed.
 * No join, so no database can pick a plan that rereads every count for every movement. `'none'`
 * sums nothing, for rows whose stock is read afterwards for just the parts kept.
 */
export function stockByPart(
  scope: StockScope,
  place: StockPlace,
  partIds?: readonly string[] | 'none',
  before?: number,
) {
  const only = partIds === 'none' ? undefined : partIds;
  let marked = scope.db
    .selectFrom('inventoryMovements')
    .select([
      'itemId',
      'kind',
      'place',
      'fromPlace',
      'qty',
      'counted',
      sql<number>`count(case when kind = 'counted' and place = ${place} then 1 end) over (
        partition by item_id order by at, id rows between 1 following and unbounded following)`.as(
        'later',
      ),
    ])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId);
  if (only !== undefined) marked = marked.where('itemId', 'in', only);
  if (partIds === 'none') marked = marked.where(sql<boolean>`1 = 0`);
  if (before !== undefined) marked = marked.where('at', '<', before);
  return scope.db
    .selectFrom(marked.as('m'))
    .select([
      'm.itemId',
      sql<number | string>`coalesce(max(case
        when m.later = 0 and m.kind = 'counted' and m.place = ${place} then m.counted end), 0)
        + coalesce(sum(case when m.later = 0 and m.kind <> 'counted'
          then (case when m.place = ${place} then m.qty else 0 end)
            - (case when m.from_place = ${place} then m.qty else 0 end)
          else 0 end), 0)`.as('onHand'),
    ])
    .groupBy('m.itemId');
}
