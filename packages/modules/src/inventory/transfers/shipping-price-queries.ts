// Harga kirim as the Gudang's owner sees it (shipping-price.ts): each category's markup, and each
// part on one Kiriman at its average when sent, the markup and the price it will arrive at. Read
// with "Lihat harga beli" at the Gudang, so a device that holds no costs reads them live.
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';

import { INVENTORY_PERMISSION, shippingPrice } from '../constants.js';
import type { InventoryDatabase } from '../schema.js';
import { costedItems } from '../use-costs.js';
import { loadTransferState } from './state.js';

type Qctx = QueryContext<InventoryDatabase>;

export interface MarkupRow {
  readonly categoryId: string;
  readonly name: string;
  /** Whole percent, or null with none: the stores pay the average. */
  readonly percent: number | null;
}

/** Every category in use, by name, with this Gudang's markup on it. */
export async function markupsHandler(
  _input: Record<string, never>,
  qctx: Qctx,
): Promise<QueryPage<MarkupRow>> {
  const categories = await qctx.db
    .selectFrom('inventoryCategories')
    .select(['id', 'name'])
    .where('tenantId', '=', qctx.tenantId)
    .where('archived', '=', 0)
    .orderBy('name')
    .execute();
  const markups = await qctx.db
    .selectFrom('inventoryMarkups')
    .select(['categoryId', 'percent'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .execute();
  const byCategory = new Map(markups.map((row) => [row.categoryId, Number(row.percent)]));
  return {
    rows: categories.map((category) => ({
      categoryId: category.id,
      name: category.name,
      percent: byCategory.get(category.id) ?? null,
    })),
    nextCursor: null,
  };
}

export const markupsQuery = {
  name: 'markups',
  permission: INVENTORY_PERMISSION.readCost,
  input: z.object({}).strict(),
  handler: markupsHandler,
} as const;

export interface ShippingPriceRow {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  /** The Gudang's average per piece when it sent the part, or null with no cost. */
  readonly average: number | null;
  /** The part's category markup, whole percent, or null with none. */
  readonly percent: number | null;
  /** An owner's price for this line, in place of the markup's. */
  readonly setPrice: number | null;
  /** What a piece arrives at, or null while nothing prices it. */
  readonly price: number | null;
  /** Some has arrived: its price is settled, unless it arrived with none (`price` null). */
  readonly arrived: boolean;
}

export const shippingPricesInput = z.object({ transferId: z.string().min(1) }).strict();

/** Each part on a Kiriman this store sent, at its harga kirim. */
export async function shippingPricesHandler(
  input: z.output<typeof shippingPricesInput>,
  qctx: Qctx,
): Promise<QueryPage<ShippingPriceRow>> {
  const state = await loadTransferState(qctx.db, qctx.tenantId, input.transferId);
  if (state === undefined || state.fromStoreId !== qctx.storeId) {
    return { rows: [], nextCursor: null };
  }
  const itemIds = state.lines.map((line) => line.itemId);
  const scope = { tenantId: qctx.tenantId, storeId: state.fromStoreId };
  const costed = await costedItems(qctx.db, scope, itemIds);
  const sent = await qctx.db
    .selectFrom('inventoryMovements')
    .select(['id', 'itemId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', state.fromStoreId)
    .where('kind', '=', 'sent')
    .where('useKind', '=', 'transfer')
    .where('useId', '=', state.id)
    .execute();
  const sentMovement = new Map(sent.map((row) => [row.itemId, row.id]));
  const items = await qctx.db
    .selectFrom('inventoryItems as i')
    .leftJoin('inventoryMarkups as m', (join) =>
      join.onRef('m.categoryId', '=', 'i.categoryId').on('m.storeId', '=', state.fromStoreId),
    )
    .select(['i.id', 'm.percent'])
    .where('i.tenantId', '=', qctx.tenantId)
    .where('i.id', 'in', itemIds.length === 0 ? [''] : itemIds)
    .execute();
  const percentOf = new Map(
    items.map((row) => [row.id, row.percent === null ? null : Number(row.percent)]),
  );
  const set = await qctx.db
    .selectFrom('inventoryTransferPrices')
    .select(['itemId', 'unitPrice'])
    .where('tenantId', '=', qctx.tenantId)
    .where('transferId', '=', state.id)
    .execute();
  const setPrice = new Map(set.map((row) => [row.itemId, Number(row.unitPrice)]));
  return {
    rows: state.lines.map((line) => {
      const movementId = sentMovement.get(line.itemId);
      const average =
        movementId === undefined
          ? null
          : (costed.get(line.itemId)?.fold.at.get(movementId) ?? null);
      const percent = percentOf.get(line.itemId) ?? null;
      const own = setPrice.get(line.itemId) ?? null;
      return {
        itemId: line.itemId,
        name: line.name,
        qty: line.sent,
        average,
        percent,
        setPrice: own,
        price: own ?? (average === null ? null : shippingPrice(average, percent ?? 0)),
        arrived: line.arrived > 0,
      };
    }),
    nextCursor: null,
  };
}

export const shippingPricesQuery = {
  name: 'shippingPrices',
  permission: INVENTORY_PERMISSION.readCost,
  input: shippingPricesInput,
  handler: shippingPricesHandler,
} as const;
