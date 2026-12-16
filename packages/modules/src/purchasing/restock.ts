// "Pesan dari Hampir habis": what Belanja needs to turn the parts running low into order drafts, one
// per supplier. For each part, the supplier it was last ordered from in this store (a placed order,
// from a supplier still on the list) and how many are already coming from suppliers (drafts and
// placed orders, less what arrived), so the drafts never ask twice for the same need.
import { z } from 'zod';

import type { Kysely } from 'kysely';

import type { QueryContext, QueryPage } from '@bolusi/core';

import type { InventoryDatabase } from '../inventory/schema.js';

import { PURCHASING_PERMISSION } from './constants.js';
import { linesOf } from './queries.js';
import type { PurchasingDatabase } from './schema.js';

type Qctx = QueryContext<PurchasingDatabase>;

export interface RestockPartRow {
  readonly itemId: string;
  /** The supplier last ordered from; null when none on the list ever was. */
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  /** Ordered and still to arrive, or on a draft not yet sent. */
  readonly coming: number;
  /** The supplier whose Titip jual it is, or null for the business's own goods. */
  readonly consignedBy: string | null;
}

export const restockPartsInput = z
  .object({ itemIds: z.array(z.string().min(1)).max(500) })
  .strict();

export async function restockPartsHandler(
  input: z.output<typeof restockPartsInput>,
  qctx: Qctx,
): Promise<QueryPage<RestockPartRow>> {
  if (input.itemIds.length === 0) return { rows: [], nextCursor: null };
  const orders = await qctx.db
    .selectFrom('purchasingOrders as o')
    .innerJoin('purchasingOrderLines as l', 'l.orderId', 'o.id')
    .innerJoin('purchasingSuppliers as s', 's.id', 'o.supplierId')
    .select([
      'o.id',
      'o.status',
      'o.orderedAt',
      'o.supplierId',
      's.name as supplierName',
      's.archived',
      'l.itemId',
    ])
    .where('o.tenantId', '=', qctx.tenantId)
    .where('o.storeId', '=', qctx.storeId)
    .where('o.status', 'in', ['draft', 'ordered'])
    .where('l.itemId', 'in', input.itemIds)
    .execute();
  const lines = await linesOf(qctx, [...new Set(orders.map((row) => row.id))]);
  const owners = new Map(
    (
      await (qctx.db as unknown as Kysely<InventoryDatabase>)
        .selectFrom('inventoryItems')
        .select(['id', 'consignmentSupplierId'])
        .where('tenantId', '=', qctx.tenantId)
        .where('id', 'in', input.itemIds)
        .execute()
    ).map((row) => [row.id, row.consignmentSupplierId]),
  );
  const coming = new Map<string, number>();
  const last = new Map<string, { at: number; id: string; name: string }>();
  for (const row of orders) {
    const line = lines.get(row.id)?.find((one) => one.itemId === row.itemId);
    if (line !== undefined) {
      coming.set(row.itemId, (coming.get(row.itemId) ?? 0) + Math.max(0, line.qty - line.received));
    }
    if (row.status !== 'ordered' || Number(row.archived) === 1 || row.orderedAt === null) continue;
    const at = Number(row.orderedAt);
    const seen = last.get(row.itemId);
    if (seen === undefined || at > seen.at) {
      last.set(row.itemId, { at, id: row.supplierId, name: row.supplierName });
    }
  }
  return {
    rows: input.itemIds.map((itemId) => ({
      itemId,
      supplierId: last.get(itemId)?.id ?? null,
      supplierName: last.get(itemId)?.name ?? null,
      coming: coming.get(itemId) ?? 0,
      consignedBy: owners.get(itemId) ?? null,
    })),
    nextCursor: null,
  };
}

export const restockPartsQuery = {
  name: 'restockParts',
  permission: PURCHASING_PERMISSION.buy,
  input: restockPartsInput,
  handler: restockPartsHandler,
} as const;
