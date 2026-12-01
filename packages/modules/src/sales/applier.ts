// The `sales` projection appliers and table manifests. The category list is one entity, the
// business, saved whole: a category left out of a save is archived, never deleted, so a customer's
// history still names it. A customer's category and bon limit are history, one row per change keyed
// by the op. Appliers stay total: the rules refuse what must not be recorded.
import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';

import { SALES_CUSTOMER_ENTITY, SALES_PRICE_CATEGORIES_ENTITY } from './constants.js';
import type { PriceCategoriesSetPayload } from './operations.js';
import type { SalesDatabase } from './schema.js';

type Applier = ProjectionApplier<SalesDatabase>;

export const salesPriceCategoriesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    name: 'text',
    position: 'integer',
    bon_limit: 'integer',
    archived: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_PRICE_CATEGORIES_ENTITY,
  entityIdColumn: 'tenant_id',
  projectionVersion: 1,
};

export const salesCustomerCategoriesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    category_id: 'text',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_CUSTOMER_ENTITY,
  entityIdColumn: 'customer_id',
  projectionVersion: 1,
};

export const salesCustomerBonLimitsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    bon_limit: 'integer',
    set_by: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: SALES_CUSTOMER_ENTITY,
  entityIdColumn: 'customer_id',
  projectionVersion: 1,
};

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

/** Customer ops are store-scoped, so the store is always stamped. */
function storeOf(op: ProjectionOperation): string {
  return op.storeId ?? '';
}

export const priceCategoriesSetApplier: Applier = async (db, op) => {
  const { umum, others } = payloadOf<PriceCategoriesSetPayload>(op);
  const existing = new Set(
    (
      await db
        .selectFrom('salesPriceCategories')
        .select('id')
        .where('tenantId', '=', op.tenantId)
        .execute()
    ).map((row) => row.id),
  );
  // Umum carries the business's id and leads the list; the rest follow in the order given.
  const listed = [{ ...umum, id: op.tenantId }, ...others];
  for (const [position, category] of listed.entries()) {
    const columns = {
      name: category.name,
      position,
      bonLimit: category.bonLimit,
      archived: 0,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
    };
    if (existing.has(category.id)) {
      await db
        .updateTable('salesPriceCategories')
        .set(columns)
        .where('id', '=', category.id)
        .where('tenantId', '=', op.tenantId)
        .execute();
    } else {
      await db
        .insertInto('salesPriceCategories')
        .values({ id: category.id, tenantId: op.tenantId, ...columns })
        .execute();
    }
  }
  const kept = new Set(listed.map((category) => category.id));
  const dropped = [...existing].filter((id) => !kept.has(id));
  if (dropped.length > 0) {
    await db
      .updateTable('salesPriceCategories')
      .set({ archived: 1, updatedBy: op.userId, updatedAt: op.timestamp })
      .where('tenantId', '=', op.tenantId)
      .where('id', 'in', dropped)
      .where('archived', '=', 0)
      .execute();
  }
};

export const customerCategorySetApplier: Applier = async (db, op) => {
  const { categoryId } = payloadOf<{ categoryId: string | null }>(op);
  await db
    .insertInto('salesCustomerCategories')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      customerId: op.entityId,
      categoryId,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};

export const customerBonLimitSetApplier: Applier = async (db, op) => {
  const { bonLimit } = payloadOf<{ bonLimit: number | null }>(op);
  await db
    .insertInto('salesCustomerBonLimits')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      storeId: storeOf(op),
      customerId: op.entityId,
      bonLimit,
      setBy: op.userId,
      setAt: op.timestamp,
    })
    .execute();
};
