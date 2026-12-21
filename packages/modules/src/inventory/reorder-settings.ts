// The owner's say over smart reordering in a store (reorder.ts), over what Bolusi works out itself:
// how many days a supply source takes to arrive, how often the store orders ("Pesan tiap"), and where
// a part is restocked from. Each is one row per store, gone when put back to what Bolusi works out.
import { z } from 'zod';

import type {
  OperationDeclaration,
  OpRule,
  ProjectionApplier,
  ProjectionTableManifest,
} from '@bolusi/core';
import { zUuidV7, type SignedOperation } from '@bolusi/schemas';

import {
  INVENTORY_ARRIVAL_DAYS_ENTITY,
  INVENTORY_OP,
  INVENTORY_ORDER_EVERY_ENTITY,
  INVENTORY_PERMISSION,
  INVENTORY_REORDER_SOURCE_ENTITY,
} from './constants.js';
import { MAX_ARRIVAL_DAYS, MAX_ORDER_EVERY_DAYS } from './reorder.js';
import { REORDER_SOURCE_KINDS } from './reorder-supplies.js';
import { INVENTORY_REFUSALS } from './refusals.js';
import { requireStocked } from './rules.js';
import type { InventoryDatabase } from './schema.js';

type Rule = OpRule<InventoryDatabase>;
type Applier = ProjectionApplier<InventoryDatabase>;

const { refuse } = INVENTORY_REFUSALS;

function payloadOf<T>(op: SignedOperation | { readonly payload: unknown }): T {
  return op.payload as unknown as T;
}

const zSourceKind = z.enum(REORDER_SOURCE_KINDS);

/** Days a supply from the source (the entity: a supplier's or a store's id) takes; null: learned. */
export const arrivalDaysSetPayload = z
  .object({
    sourceKind: zSourceKind,
    days: z.number().int().min(1).max(MAX_ARRIVAL_DAYS).nullable(),
  })
  .strict();

/** The store's (the entity's) "Pesan tiap" in days; null goes back to the default. */
export const orderEverySetPayload = z
  .object({ days: z.number().int().min(1).max(MAX_ORDER_EVERY_DAYS).nullable() })
  .strict();

/** Where the part (the entity) is restocked from; null goes back to where it last came from. */
export const reorderSourceSetPayload = z
  .object({ source: z.object({ kind: zSourceKind, id: zUuidV7 }).strict().nullable() })
  .strict();

export const inventoryArrivalDaysTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    source_kind: 'text',
    source_id: 'text',
    tenant_id: 'text',
    days: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id', 'source_kind', 'source_id'],
  entityType: INVENTORY_ARRIVAL_DAYS_ENTITY,
  entityIdColumn: 'source_id',
  projectionVersion: 1,
};

export const inventoryOrderEveryTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    tenant_id: 'text',
    days: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id'],
  entityType: INVENTORY_ORDER_EVERY_ENTITY,
  entityIdColumn: 'store_id',
  projectionVersion: 1,
};

export const inventoryReorderSourcesTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    item_id: 'text',
    tenant_id: 'text',
    source_kind: 'text',
    source_id: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id', 'item_id'],
  entityType: INVENTORY_REORDER_SOURCE_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

export const arrivalDaysSetApplier: Applier = async (db, op) => {
  if (op.storeId === null) return;
  const { sourceKind, days } = payloadOf<{ sourceKind: string; days: number | null }>(op);
  const key = { storeId: op.storeId, sourceKind, sourceId: op.entityId };
  if (days === null) {
    await db
      .deleteFrom('inventoryArrivalDays')
      .where('storeId', '=', key.storeId)
      .where('sourceKind', '=', key.sourceKind)
      .where('sourceId', '=', key.sourceId)
      .execute();
    return;
  }
  const values = { days, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('inventoryArrivalDays')
    .values({ ...key, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.columns(['storeId', 'sourceKind', 'sourceId']).doUpdateSet(values))
    .execute();
};

export const orderEverySetApplier: Applier = async (db, op) => {
  if (op.storeId === null) return;
  const { days } = payloadOf<{ days: number | null }>(op);
  if (days === null) {
    await db.deleteFrom('inventoryOrderEvery').where('storeId', '=', op.storeId).execute();
    return;
  }
  const values = { days, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('inventoryOrderEvery')
    .values({ storeId: op.storeId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('storeId').doUpdateSet(values))
    .execute();
};

export const reorderSourceSetApplier: Applier = async (db, op) => {
  if (op.storeId === null) return;
  const { source } = payloadOf<{ source: { kind: string; id: string } | null }>(op);
  if (source === null) {
    await db
      .deleteFrom('inventoryReorderSources')
      .where('storeId', '=', op.storeId)
      .where('itemId', '=', op.entityId)
      .execute();
    return;
  }
  const values = {
    sourceKind: source.kind,
    sourceId: source.id,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('inventoryReorderSources')
    .values({ storeId: op.storeId, itemId: op.entityId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.columns(['storeId', 'itemId']).doUpdateSet(values))
    .execute();
};

/** A store sends to others, never to itself. The server refuses another business's store (scope). */
function requireOtherStore(op: SignedOperation, kind: string, id: string): void {
  if (kind === 'store' && id === op.storeId) {
    throw refuse('sameStore', {
      code: 'VALIDATION_FAILED',
      details: { field: 'source', issue: 'this store' },
    });
  }
}

export const arrivalDaysSetRule: Rule = (op) => {
  requireOtherStore(op, payloadOf<{ sourceKind: string }>(op).sourceKind, op.entityId);
  return Promise.resolve();
};

/** "Pesan tiap" is the op's own store's. */
export const orderEverySetRule: Rule = (op) => {
  if (op.entityId !== op.storeId) {
    throw refuse('wrongStore', {
      code: 'VALIDATION_FAILED',
      details: { field: 'entityId', issue: 'not this store' },
    });
  }
  return Promise.resolve();
};

/** A part of this business that keeps stock, from another store when from a store. */
export const reorderSourceSetRule: Rule = async (op, { db }) => {
  await requireStocked(db, op, op.entityId);
  const { source } = payloadOf<{ source: { kind: string; id: string } | null }>(op);
  if (source !== null) requireOtherStore(op, source.kind, source.id);
};

const P = INVENTORY_PERMISSION;

export const REORDER_SETTING_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<InventoryDatabase>>
> = {
  [INVENTORY_OP.arrivalDaysSet]: {
    schemaVersion: 1,
    payload: arrivalDaysSetPayload,
    reversal: 'Reversed by setting the previous days again, or none for the learned ones.',
    apply: arrivalDaysSetApplier,
    rule: arrivalDaysSetRule,
    permission: P.manageItems,
    read: P.read,
    entityType: INVENTORY_ARRIVAL_DAYS_ENTITY,
  },
  [INVENTORY_OP.orderEverySet]: {
    schemaVersion: 1,
    payload: orderEverySetPayload,
    reversal: 'Reversed by setting the previous days again, or none for the default.',
    apply: orderEverySetApplier,
    rule: orderEverySetRule,
    permission: P.manageItems,
    read: P.read,
    entityType: INVENTORY_ORDER_EVERY_ENTITY,
  },
  [INVENTORY_OP.reorderSourceSet]: {
    schemaVersion: 1,
    payload: reorderSourceSetPayload,
    reversal: 'Reversed by pinning the previous source again, or none for the last one.',
    apply: reorderSourceSetApplier,
    rule: reorderSourceSetRule,
    permission: P.manageItems,
    read: P.read,
    entityType: INVENTORY_REORDER_SOURCE_ENTITY,
  },
};
