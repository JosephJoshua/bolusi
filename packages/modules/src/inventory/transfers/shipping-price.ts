// Harga kirim (product-scope.md, "Gudang"; owner decision 2026-12-09): what a store pays a Gudang for
// a part it sent. It is the Gudang's average cost when the part was sent plus the markup the part's
// category had at that Gudang then (a later change prices only later Kiriman), or the price an owner set for that part on that Kiriman. Both are
// kept at the Gudang and read with "Lihat harga beli" there, so other stores never see the Gudang's
// own cost or margin; the receiving store sees only the harga kirim, as its buy price.
//
// The server prices an arrival with it (sources.ts `arrivalCost`). An owner's line price is set while
// none of that part has arrived, or once it arrived with no price (the Gudang had no cost for it when
// it was sent), which the server then prices it at: an arrival is priced once.
import { z } from 'zod';

import type {
  OperationDeclaration,
  OpRule,
  ProjectionApplier,
  ProjectionTableManifest,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { zUuidV7 } from '@bolusi/schemas';

import {
  INVENTORY_CATEGORY_ENTITY,
  INVENTORY_MARKUP_ENTITY,
  INVENTORY_OP,
  INVENTORY_PERMISSION,
  INVENTORY_TRANSFER_ENTITY,
  INVENTORY_TRANSFER_PRICE_ENTITY,
  MAX_MARKUP_PERCENT,
  MAX_UNIT_COST,
} from '../constants.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import type { InventoryDatabase } from '../schema.js';
import { loadTransferState } from './state.js';

type Rule = OpRule<InventoryDatabase>;

const { refuse } = INVENTORY_REFUSALS;

function payloadOf<T>(op: SignedOperation | { readonly payload: unknown }): T {
  return op.payload as unknown as T;
}

/** This Gudang's markup on a category (the entity), whole percent; null takes it off. */
export const markupSetPayload = z
  .object({ percent: z.number().int().min(0).max(MAX_MARKUP_PERCENT).nullable() })
  .strict();

/** An owner's harga kirim for one part on a Kiriman (the entity); null goes back to the markup's. */
export const transferPricedPayload = z
  .object({
    itemId: zUuidV7,
    unitPrice: z.number().int().min(0).max(MAX_UNIT_COST).nullable(),
  })
  .strict();

export const inventoryMarkupsTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    category_id: 'text',
    tenant_id: 'text',
    percent: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id', 'category_id'],
  entityType: INVENTORY_MARKUP_ENTITY,
  entityIdColumn: 'category_id',
  projectionVersion: 1,
};

export const inventoryMarkupHistoryTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    category_id: 'text',
    percent: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_MARKUP_ENTITY,
  entityIdColumn: 'category_id',
  projectionVersion: 1,
};

export const inventoryTransferPricesTable: ProjectionTableManifest = {
  columns: {
    transfer_id: 'text',
    item_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    unit_price: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['transfer_id', 'item_id'],
  entityType: INVENTORY_TRANSFER_PRICE_ENTITY,
  entityIdColumn: 'transfer_id',
  projectionVersion: 1,
};

/**
 * The markup is set, or taken off when null, from the op's time on. The markup now is the latest in
 * the history, whatever order the ops fold in.
 */
export const markupSetApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  if (op.storeId === null) return;
  await db
    .insertInto('inventoryMarkupHistory')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: op.storeId,
      categoryId: op.entityId,
      percent: payloadOf<{ percent: number | null }>(op).percent,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
  const latest = await db
    .selectFrom('inventoryMarkupHistory')
    .select(['percent', 'setBy', 'setAt'])
    .where('storeId', '=', op.storeId)
    .where('categoryId', '=', op.entityId)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirstOrThrow();
  const percent = latest.percent === null ? null : Number(latest.percent);
  if (percent === null) {
    await db
      .deleteFrom('inventoryMarkups')
      .where('storeId', '=', op.storeId)
      .where('categoryId', '=', op.entityId)
      .execute();
    return;
  }
  const values = { percent, updatedBy: latest.setBy, updatedAt: Number(latest.setAt) };
  await db
    .insertInto('inventoryMarkups')
    .values({ storeId: op.storeId, categoryId: op.entityId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.columns(['storeId', 'categoryId']).doUpdateSet(values))
    .execute();
};

export const transferPricedApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  if (op.storeId === null) return;
  const { itemId, unitPrice } = payloadOf<{ itemId: string; unitPrice: number | null }>(op);
  if (unitPrice === null) {
    await db
      .deleteFrom('inventoryTransferPrices')
      .where('transferId', '=', op.entityId)
      .where('itemId', '=', itemId)
      .execute();
    return;
  }
  const values = { unitPrice, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('inventoryTransferPrices')
    .values({
      transferId: op.entityId,
      itemId,
      tenantId: op.tenantId,
      storeId: op.storeId,
      ...values,
    })
    .onConflict((oc) => oc.columns(['transferId', 'itemId']).doUpdateSet(values))
    .execute();
};

/** A markup is on a category of this business (a store op: the Gudang is the op's own store). */
export const markupSetRule: Rule = async (op, { db }) => {
  const category = await db
    .selectFrom('inventoryCategories')
    .select('id')
    .where('tenantId', '=', op.tenantId)
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (category === undefined) {
    throw refuse('categoryNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_CATEGORY_ENTITY, entityId: op.entityId },
    });
  }
};

/**
 * A line price is for a part on a Kiriman this store sent, not cancelled, while none of that part
 * has arrived, or while what arrived has no price: an arrival is priced once, by the server, at the
 * price that stood. The arrivals' prices are judged where they are held (the server).
 */
export const transferPricedRule: Rule = async (op, { db }) => {
  const state = await loadTransferState(db, op.tenantId, op.entityId);
  if (state === undefined || state.fromStoreId !== op.storeId) {
    throw refuse('transferNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_TRANSFER_ENTITY, entityId: op.entityId },
    });
  }
  if (state.cancelled) {
    throw refuse('transferCancelled', { details: { entityId: state.id } });
  }
  const { itemId } = payloadOf<{ itemId: string }>(op);
  const line = state.lines.find((candidate) => candidate.itemId === itemId);
  if (line === undefined || line.sent === 0) {
    throw refuse('notOnTransfer', {
      code: 'VALIDATION_FAILED',
      details: { field: 'itemId', issue: `${itemId} is not on the transfer` },
    });
  }
  if (line.arrived > 0 && (await arrivalPriced(db, op.tenantId, state.id, itemId))) {
    throw refuse('priceAfterArrival', {
      code: 'VALIDATION_FAILED',
      details: { field: 'itemId', issue: 'already arrived' },
    });
  }
};

/** Some of this part arrived on the Kiriman with a price: one stood, or a person gave one. */
async function arrivalPriced(
  db: Parameters<Rule>[1]['db'],
  tenantId: string,
  transferId: string,
  itemId: string,
): Promise<boolean> {
  const set = await db
    .selectFrom('inventoryTransferPrices')
    .select('itemId')
    .where('tenantId', '=', tenantId)
    .where('transferId', '=', transferId)
    .where('itemId', '=', itemId)
    .executeTakeFirst();
  if (set !== undefined) return true;
  const priced = await db
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'a.id')
        .onRef('m.storeId', '=', 'a.storeId')
        .onRef('m.tenantId', '=', 'a.tenantId')
        .on('m.useKind', '=', 'transfer_arrival')
        .on('m.kind', '=', 'received'),
    )
    .innerJoin('inventoryCosts as c', (join) =>
      join.onRef('c.movementId', '=', 'm.id').onRef('c.tenantId', '=', 'm.tenantId'),
    )
    .select('m.id')
    .where('a.tenantId', '=', tenantId)
    .where('a.transferId', '=', transferId)
    .where('a.voidedAt', 'is', null)
    .where('m.itemId', '=', itemId)
    .executeTakeFirst();
  return priced !== undefined;
}

const P = INVENTORY_PERMISSION;
/** Harga kirim is a Gudang's: a shop's Kiriman come in at its average. */
const GUDANGS = ['warehouse', 'warehouse_only'] as const;

export const SHIPPING_PRICE_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<InventoryDatabase>>
> = {
  [INVENTORY_OP.markupSet]: {
    schemaVersion: 1,
    payload: markupSetPayload,
    reversal: 'Reversed by setting the previous markup again, or none.',
    apply: markupSetApplier,
    rule: markupSetRule,
    permission: P.setShippingPrice,
    // The markup says the Gudang's margin: only who sees its costs holds it.
    read: P.readCost,
    entityType: INVENTORY_MARKUP_ENTITY,
    places: GUDANGS,
  },
  [INVENTORY_OP.transferPriced]: {
    schemaVersion: 1,
    payload: transferPricedPayload,
    reversal: 'Reversed by setting the previous price again, or none for the markup.',
    apply: transferPricedApplier,
    rule: transferPricedRule,
    permission: P.setShippingPrice,
    read: P.readCost,
    entityType: INVENTORY_TRANSFER_PRICE_ENTITY,
    places: GUDANGS,
  },
};
