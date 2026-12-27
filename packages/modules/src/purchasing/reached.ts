// A supplier order's goods counted in, for whoever ordered them (shared/reached.ts).
import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';
import { z } from 'zod';

import type { Reached, ReachedPick } from '../shared/reached.js';
import { PURCHASING_PERMISSION } from './constants.js';
import type { PurchasingDatabase } from './schema.js';

export async function deliveriesReached(
  db: ReadonlyProjectionDb<PurchasingDatabase>,
  tenantId: string,
  pick: ReachedPick,
): Promise<Reached[]> {
  if ('ids' in pick && pick.ids.length === 0) return [];
  const query = db
    .selectFrom('purchasingReceipts as r')
    .innerJoin('purchasingOrders as o', 'o.id', 'r.orderId')
    .select(['o.id', 'o.storeId', 'o.orderedBy', 'o.createdBy', 'r.userId', 'r.at'])
    .where('r.tenantId', '=', tenantId)
    .where('r.voidedAt', 'is', null);
  const rows = await (
    'ids' in pick
      ? query.where('r.id', 'in', pick.ids)
      : query.where('r.storeId', '=', pick.storeId).where('r.at', '>=', pick.since)
  ).execute();
  return rows.map((row) => ({
    kind: 'orderArrived',
    id: row.id,
    storeId: row.storeId,
    userId: row.orderedBy ?? row.createdBy,
    permission: PURCHASING_PERMISSION.buy,
    by: row.userId,
    at: Number(row.at),
  }));
}

export const deliveriesReachedInput = z.object({ since: z.number().int() }).strict();

/** What reached this store since a moment, for the installed PC app. */
export const deliveriesReachedQuery = {
  name: 'deliveriesReached',
  permission: PURCHASING_PERMISSION.buy,
  input: deliveriesReachedInput,
  handler: async (
    { since }: z.output<typeof deliveriesReachedInput>,
    { db, tenantId, storeId }: QueryContext<PurchasingDatabase>,
  ): Promise<QueryPage<Reached>> => ({
    rows: await deliveriesReached(db, tenantId, { storeId: storeId ?? '', since }),
    nextCursor: null,
  }),
} as const;
