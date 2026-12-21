// The supplier claim op types (product-scope.md, "Supplier warranty claims"): how long a supplier
// answers for what it delivers, and how a return travels back to it. What is claimable is never
// stored: claimable.ts works it out from the stock movements on every read.
//
// - Warranty days are the business's (tenant-wide), set by whoever buys: a supplier's own, and a
//   part's own, which win.
// - A return's courier and resi are noted by whoever may send it, when it is sent or later.
// - Shipping paid from a drawer is a store cost in Kas, recorded first under its own id with every
//   check a cash-out has (the drawer's limit, the owner's approval, its photo: money rules.ts). The
//   record here follows it under the same id and requires it exactly, so no return says money moved
//   that did not; one return has one standing shipping cost. The cost names the return and the two
//   are one unit (core op-units.ts): the server accepts both or neither, so no cost is left in Kas
//   for a shipping it refused.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import type {
  OperationDeclaration,
  OpRule,
  ProjectionApplier,
  ProjectionTableManifest,
} from '@bolusi/core';
import { zMediaRef, zUuidV7, type MediaRef } from '@bolusi/schemas';

import { INVENTORY_PERMISSION } from '../../inventory/constants.js';
import { MONEY_ENTRY_ENTITY } from '../../money/constants.js';
import { storeCostStands } from '../../money/rules.js';
import type { MoneyDatabase } from '../../money/schema.js';
import { canonicalJson } from '../../shared/canonical-json.js';
import { zOptionalPayloadText } from '../../shared/optional-text.js';
import {
  MAX_COURIER,
  MAX_PAYMENT,
  MAX_RESI,
  PURCHASING_ITEM_WARRANTY_ENTITY,
  PURCHASING_OP,
  PURCHASING_PERMISSION,
  PURCHASING_RETURN_SHIPPING_ENTITY,
  PURCHASING_RETURN_TRACKING_ENTITY,
  PURCHASING_SUPPLIER_ENTITY,
} from '../constants.js';
import { requireMaySendReturn, requireReturn, requireReturnStep } from '../returns/rules.js';
import { alreadyRecorded, PURCHASING_REFUSALS, requireItems, requireSupplier } from '../rules.js';
import type { PurchasingDatabase } from '../schema.js';
import { MAX_WARRANTY_DAYS } from './claimable.js';

type Rule = OpRule<PurchasingDatabase>;
type Applier = ProjectionApplier<PurchasingDatabase>;

const { refuse } = PURCHASING_REFUSALS;

function payloadOf<T>(op: { readonly payload: unknown }): T {
  return op.payload as T;
}

// ── warranty days ──────────────────────────────────────────────────────────────────────────────

/** The days a supplier (or a part, the op's entity) is covered; null for none. */
export const warrantySetPayload = z
  .object({ days: z.number().int().min(1).max(MAX_WARRANTY_DAYS).nullable() })
  .strict();
type WarrantySet = z.output<typeof warrantySetPayload>;

export const purchasingItemWarrantiesTable: ProjectionTableManifest = {
  columns: {
    item_id: 'text',
    tenant_id: 'text',
    days: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['item_id'],
  entityType: PURCHASING_ITEM_WARRANTY_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

/** Writes the supplier's own row: a re-fold adds the supplier, then replays this. */
export const supplierWarrantySetApplier: Applier = async (db, op) => {
  await db
    .updateTable('purchasingSuppliers')
    .set({ warrantyDays: payloadOf<WarrantySet>(op).days })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

export const itemWarrantySetApplier: Applier = async (db, op) => {
  const values = {
    days: payloadOf<WarrantySet>(op).days,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('purchasingItemWarranties')
    .values({ itemId: op.entityId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('itemId').doUpdateSet(values))
    .execute();
};

export const supplierWarrantySetRule: Rule = async (op, { db }) => {
  await requireSupplier(db, op, op.entityId);
};

export const itemWarrantySetRule: Rule = async (op, { db }) => {
  await requireItems(db, op, [op.entityId]);
};

// ── tracking ───────────────────────────────────────────────────────────────────────────────────

/** How the return (the entity) travels; each part null when not noted. */
export const returnTrackedPayload = z
  .object({
    courier: zOptionalPayloadText(MAX_COURIER),
    resi: zOptionalPayloadText(MAX_RESI),
    /** The resi's photo. */
    photo: zMediaRef.nullable(),
  })
  .strict();
export type ReturnTracked = z.output<typeof returnTrackedPayload>;

export const purchasingReturnTrackingTable: ProjectionTableManifest = {
  columns: {
    return_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    courier: 'text',
    resi: 'text',
    photo_json: 'text',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['return_id'],
  entityType: PURCHASING_RETURN_TRACKING_ENTITY,
  entityIdColumn: 'return_id',
  projectionVersion: 1,
};

export const returnTrackedApplier: Applier = async (db, op) => {
  const { courier, resi, photo } = payloadOf<ReturnTracked>(op);
  const values = {
    courier,
    resi,
    photoJson: photo === null ? null : canonicalJson(photo satisfies MediaRef),
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('purchasingReturnTracking')
    .values({
      returnId: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      ...values,
    })
    .onConflict((oc) => oc.column('returnId').doUpdateSet(values))
    .execute();
};

export const returnTrackedRule: Rule = async (op, { db, holdsPermission }) => {
  await requireMaySendReturn(op, holdsPermission);
  requireReturnStep(await requireReturn(db, op, op.entityId), 'track');
};

// ── shipping ───────────────────────────────────────────────────────────────────────────────────

/** A return's shipping, as the Kas record (the entity) paid it. */
export const returnShippingPaidPayload = z
  .object({
    returnId: zUuidV7,
    amount: z.number().int().min(1).max(MAX_PAYMENT),
    /** The drawer it was paid from, as the Kas record names it. */
    drawer: z.string().min(1).max(60),
  })
  .strict();
export type ReturnShippingPaid = z.output<typeof returnShippingPaidPayload>;

export const purchasingReturnShippingTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    return_id: 'text',
    amount: 'integer',
    drawer: 'text',
    paid_by: 'text',
    paid_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_RETURN_SHIPPING_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const returnShippingPaidApplier: Applier = async (db, op) => {
  const { returnId, amount, drawer } = payloadOf<ReturnShippingPaid>(op);
  await db
    .insertInto('purchasingReturnShipping')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      returnId,
      amount,
      drawer,
      paidBy: op.userId,
      paidAt: op.timestamp,
    })
    .execute();
};

/**
 * The shipping costs recorded for a return whose Kas record still stands, oldest first. Judged where
 * Kas is held (the server, and a device whose people use the drawer); a cost cancelled in Kas no
 * longer counts.
 */
export async function standingShipping(
  db: Pick<Kysely<PurchasingDatabase>, 'selectFrom'>,
  scope: { readonly tenantId: string; readonly storeId: string },
  returnId: string,
): Promise<readonly { readonly id: string; readonly amount: number }[]> {
  const rows = await db
    .selectFrom('purchasingReturnShipping')
    .select(['id', 'amount'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('returnId', '=', returnId)
    .orderBy('paidAt')
    .orderBy('id')
    .execute();
  if (rows.length === 0) return [];
  const voided = await (db as unknown as Kysely<MoneyDatabase>)
    .selectFrom('moneyEntries')
    .select('id')
    .where('storeId', '=', scope.storeId)
    .where(
      'id',
      'in',
      rows.map((row) => row.id),
    )
    .where('voidedBy', 'is not', null)
    .execute();
  const gone = new Set(voided.map((row) => row.id));
  return rows
    .filter((row) => !gone.has(row.id))
    .map((row) => ({ id: row.id, amount: Number(row.amount) }));
}

export const returnShippingPaidRule: Rule = async (op, { db, holdsPermission }) => {
  await requireMaySendReturn(op, holdsPermission);
  const payload = payloadOf<ReturnShippingPaid>(op);
  // One record per Kas cost: a second under the same id would count the one cost twice.
  const taken = await db
    .selectFrom('purchasingReturnShipping')
    .select('id')
    .where('id', '=', op.entityId)
    .executeTakeFirst();
  if (taken !== undefined) throw alreadyRecorded('shippingId');
  requireReturnStep(await requireReturn(db, op, payload.returnId), 'payShipping');
  const scope = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
  const standing = await standingShipping(db, scope, payload.returnId);
  if (standing.length > 0) {
    throw refuse('returnShippingPaid', {
      code: 'VALIDATION_FAILED',
      details: { field: 'returnId', issue: 'its shipping is already paid' },
    });
  }
  const moneyDb = db as unknown as Kysely<MoneyDatabase>;
  if (!(await storeCostStands(moneyDb, op, { amount: payload.amount, drawer: payload.drawer }))) {
    throw refuse('moneyNotRecorded', {
      code: 'VALIDATION_FAILED',
      details: { entityType: MONEY_ENTRY_ENTITY, entityId: op.entityId },
    });
  }
};

/** The return a shipping record names: the id its unit shares with the cost in Kas. */
function returnOfShipping(op: { readonly payload: unknown }): string | null {
  const named = (op.payload as { readonly returnId?: unknown } | null)?.returnId;
  return typeof named === 'string' ? named : null;
}

const P = PURCHASING_PERMISSION;

export const CLAIM_OPERATIONS: Readonly<Record<string, OperationDeclaration<PurchasingDatabase>>> =
  {
    [PURCHASING_OP.supplierWarrantySet]: {
      schemaVersion: 1,
      payload: warrantySetPayload,
      scope: 'tenant',
      reversal: 'Reversed by setting the previous days again, or none.',
      apply: supplierWarrantySetApplier,
      rule: supplierWarrantySetRule,
      permission: P.buy,
      // Read as the supplier's row is.
      read: INVENTORY_PERMISSION.receive,
      entityType: PURCHASING_SUPPLIER_ENTITY,
    },
    [PURCHASING_OP.itemWarrantySet]: {
      schemaVersion: 1,
      payload: warrantySetPayload,
      scope: 'tenant',
      reversal: "Reversed by setting the previous days again, or none for the supplier's.",
      apply: itemWarrantySetApplier,
      rule: itemWarrantySetRule,
      permission: P.buy,
      read: P.buy,
      entityType: PURCHASING_ITEM_WARRANTY_ENTITY,
    },
    [PURCHASING_OP.returnTracked]: {
      schemaVersion: 1,
      payload: returnTrackedPayload,
      reversal: 'Corrected by noting it again.',
      apply: returnTrackedApplier,
      rule: returnTrackedRule,
      // Both who buy and who return read stock; the rule asks for one of the two.
      permission: INVENTORY_PERMISSION.read,
      read: P.buy,
      entityType: PURCHASING_RETURN_TRACKING_ENTITY,
    },
    [PURCHASING_OP.returnShippingPaid]: {
      schemaVersion: 1,
      // Closes the unit its store cost in Kas opens by naming this return: both or neither.
      unit: { key: returnOfShipping, role: 'close' },
      payload: returnShippingPaidPayload,
      reversal: 'Undone by cancelling its store cost in Kas, which this record follows.',
      apply: returnShippingPaidApplier,
      rule: returnShippingPaidRule,
      permission: INVENTORY_PERMISSION.read,
      read: P.buy,
      entityType: PURCHASING_RETURN_SHIPPING_ENTITY,
    },
  };
