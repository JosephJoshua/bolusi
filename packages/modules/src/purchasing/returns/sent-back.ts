// Pieces of an order that went back to its supplier: what its returns sent, less what came back in
// their place (replaced, refused by the supplier, or the return cancelled). They no longer count as extra on the order,
// and a delivery cannot be voided as if they were still here.
import type { Kysely } from 'kysely';

import { STOCK_OUTCOMES } from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';

type Db = Pick<Kysely<PurchasingDatabase>, 'selectFrom'>;

/** Pieces sent back per order and part, by order id and then item id. */
export async function sentBackOf(
  db: Db,
  tenantId: string,
  orderIds: readonly string[],
): Promise<ReadonlyMap<string, ReadonlyMap<string, number>>> {
  const byOrder = new Map<string, Map<string, number>>();
  if (orderIds.length === 0) return byOrder;
  const sent = await db
    .selectFrom('purchasingReturnLines as l')
    .innerJoin('purchasingReturns as r', 'r.id', 'l.returnId')
    .select(['r.orderId', 'l.itemId', (eb) => eb.fn.sum<number | string>('l.qty').as('qty')])
    .where('r.tenantId', '=', tenantId)
    .where('r.orderId', 'in', orderIds)
    .groupBy(['r.orderId', 'l.itemId'])
    .execute();
  if (sent.length === 0) return byOrder;
  const back = await db
    .selectFrom('purchasingReturnSettlementLines as l')
    .innerJoin('purchasingReturnSettlements as s', 's.id', 'l.settlementId')
    .innerJoin('purchasingReturns as r', 'r.id', 's.returnId')
    .select(['r.orderId', 'l.itemId', (eb) => eb.fn.sum<number | string>('l.qty').as('qty')])
    .where('r.tenantId', '=', tenantId)
    .where('r.orderId', 'in', orderIds)
    .where('s.outcome', 'in', STOCK_OUTCOMES)
    .groupBy(['r.orderId', 'l.itemId'])
    .execute();
  const came = new Map(back.map((row) => [`${row.orderId}:${row.itemId}`, Number(row.qty)]));
  for (const row of sent) {
    const items = byOrder.get(row.orderId!) ?? new Map<string, number>();
    items.set(row.itemId, Number(row.qty) - (came.get(`${row.orderId}:${row.itemId}`) ?? 0));
    byOrder.set(row.orderId!, items);
  }
  return byOrder;
}
