// The terms a phone may have gone by for what it charged: the changes that decide them, and the
// prices of an item it may still have known. One answer for a sale or a quote (sales/rules.ts) and a
// sparepart sold on a servisan (repair/rules.ts).
import type { Kysely } from 'kysely';

import { knownFrom, type OpRuleContext } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { INVENTORY_OP } from '../inventory/constants.js';
import type { RepairCustomersTable } from '../repair/schema.js';
import { categoriesSince, termRecords } from './bon-limit.js';
import { SALES_OP } from './constants.js';
import { pricesSince, sellPrice } from './pricing.js';
import type { SalesDatabase } from './schema.js';

type Db = Kysely<SalesDatabase & { readonly repairCustomers: RepairCustomersTable }>;
type Heard = Pick<OpRuleContext<never>, 'deviceSyncedAt' | 'unheardFrom'>;

/** The changes that decide what a sale costs and who may owe on it. */
const SALE_TERMS = [
  SALES_OP.priceCategoriesSet,
  SALES_OP.customerCategorySet,
  SALES_OP.customerBonLimitSet,
  SALES_OP.pricesSet,
  SALES_OP.storePricesSet,
  SALES_OP.priceRulesSet,
  SALES_OP.cashRoundingSet,
  SALES_OP.paketSet,
  SALES_OP.quoteCancelled,
  INVENTORY_OP.itemEdited,
] as const;

/** From when on the selling phone may have gone by older terms for this sale or quote. */
export async function soldFrom(
  db: Db,
  op: SignedOperation,
  ctx: Heard,
  sale: {
    readonly customerId: string | null;
    readonly quoteId?: string | null | undefined;
    readonly lines: readonly { readonly itemId: string }[];
    readonly pakets?: readonly { readonly paketId: string }[] | undefined;
  },
): Promise<number> {
  const itemIds = sale.lines.map((line) => line.itemId);
  // Priced by the item, its product (options share a price) or its category's rule.
  const items = await db
    .selectFrom('inventoryItems')
    .select(['productId', 'categoryId'])
    .where('tenantId', '=', op.tenantId)
    .where('id', 'in', itemIds)
    .execute();
  const records = [
    op.tenantId,
    op.storeId,
    ...(sale.customerId === null ? [] : await termRecords(db, op, ctx, sale.customerId)),
    sale.quoteId,
    ...itemIds,
    ...items.flatMap((item) => [item.productId, item.categoryId]),
    ...(sale.pakets ?? []).map((one) => one.paketId),
  ];
  return knownFrom(op, ctx, SALE_TERMS, [...new Set(records.filter((record) => record != null))]);
}

/**
 * The least each item may have cost this customer here by what the phone that wrote `op` knew: null
 * for an item with no Jual price, absent for one that is not on the business's list.
 */
export async function lowestPricesKnown(
  db: Db,
  op: SignedOperation,
  ctx: Heard,
  customerId: string,
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, number | null>> {
  if (itemIds.length === 0) return new Map();
  const items = await db
    .selectFrom('inventoryItems')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('id', 'in', [...itemIds])
    .execute();
  const since = await soldFrom(db, op, ctx, {
    customerId,
    lines: itemIds.map((itemId) => ({ itemId })),
  });
  const categories = await categoriesSince(db, op, ctx, customerId, since);
  const readings = await pricesSince(
    db,
    { tenantId: op.tenantId, storeId: op.storeId },
    itemIds,
    since,
    op.timestamp,
  );
  return new Map(
    items.map(({ id }) => {
      const known = readings.flatMap((prices) =>
        categories.map((categoryId) => sellPrice(prices, id, categoryId, op.tenantId)),
      );
      // A moment it had no price counts as none: the phone may have gone by that.
      return [
        id,
        known.reduce((low, price) =>
          low === null || price === null ? null : Math.min(low, price),
        ),
      ];
    }),
  );
}
