// The supplier return appliers and table manifests. A return is recorded once with its parts; each
// settlement (what came of some of them) is its own entity, so two phones settling offline never
// overwrite each other, and what is still out is read from the settlements (state.ts).
import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';

import {
  PURCHASING_CREDIT_ENTITY,
  PURCHASING_RETURN_ENTITY,
  PURCHASING_RETURN_SETTLEMENT_ENTITY,
} from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';

type Applier = ProjectionApplier<PurchasingDatabase>;

export const purchasingReturnsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    return_number: 'text',
    supplier_id: 'text',
    order_id: 'text',
    reason: 'text',
    sent_by: 'text',
    sent_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_RETURN_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const purchasingReturnLinesTable: ProjectionTableManifest = {
  columns: {
    return_id: 'text',
    tenant_id: 'text',
    item_id: 'text',
    item_name: 'text',
    qty: 'integer',
    place: 'text',
  },
  primaryKey: ['return_id', 'item_id'],
  entityType: PURCHASING_RETURN_ENTITY,
  entityIdColumn: 'return_id',
  projectionVersion: 1,
};

export const purchasingReturnSettlementsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    return_id: 'text',
    outcome: 'text',
    note: 'text',
    user_id: 'text',
    at: 'integer',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const purchasingReturnSettlementLinesTable: ProjectionTableManifest = {
  columns: {
    settlement_id: 'text',
    tenant_id: 'text',
    item_id: 'text',
    qty: 'integer',
  },
  primaryKey: ['settlement_id', 'item_id'],
  entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
  entityIdColumn: 'settlement_id',
  projectionVersion: 1,
};

export const purchasingReturnUndoneTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    return_id: 'text',
    outcome: 'text',
    note: 'text',
    settled_by: 'text',
    settled_at: 'integer',
    undone_by: 'text',
    undone_at: 'integer',
    reason: 'text',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_RETURN_SETTLEMENT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const purchasingCreditsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    supplier_id: 'text',
    bill_id: 'text',
    return_id: 'text',
    amount: 'integer',
    reference: 'text',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
    voided_at: 'integer',
    voided_by: 'text',
    void_reason: 'text',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_CREDIT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

/** What a return says, as `purchasing.return_sent` carries it. */
export interface ReturnSent {
  readonly returnNumber: string;
  readonly supplierId: string;
  readonly orderId: string | null;
  readonly reason: string;
  readonly lines: readonly {
    readonly itemId: string;
    readonly name: string;
    readonly qty: number;
    readonly place: 'stock' | 'rusak';
  }[];
}

/** What came of some of a return's parts, as `purchasing.return_settled` carries it. */
export interface ReturnSettled {
  readonly returnId: string;
  readonly outcome: 'replaced' | 'refused' | 'credited';
  readonly note: string | null;
  readonly lines: readonly { readonly itemId: string; readonly qty: number }[];
}

/** A credit note, as `purchasing.supplier_credited` carries it. */
export interface SupplierCredited {
  readonly supplierId: string;
  readonly billId: string | null;
  readonly returnId: string | null;
  readonly amount: number;
  readonly reference: string | null;
  readonly note: string | null;
}

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

export const returnSentApplier: Applier = async (db, op) => {
  const payload = payloadOf<ReturnSent>(op);
  await db
    .insertInto('purchasingReturns')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      // Return ops are store-scoped, so the store is always stamped.
      storeId: op.storeId ?? '',
      returnNumber: payload.returnNumber,
      supplierId: payload.supplierId,
      orderId: payload.orderId,
      reason: payload.reason,
      sentBy: op.userId,
      sentAt: op.timestamp,
    })
    .execute();
  await db
    .insertInto('purchasingReturnLines')
    .values(
      payload.lines.map((line) => ({
        returnId: op.entityId,
        tenantId: op.tenantId,
        itemId: line.itemId,
        itemName: line.name,
        qty: line.qty,
        place: line.place,
      })),
    )
    .execute();
};

export const returnSettledApplier: Applier = async (db, op) => {
  const payload = payloadOf<ReturnSettled>(op);
  await db
    .insertInto('purchasingReturnSettlements')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      returnId: payload.returnId,
      outcome: payload.outcome,
      note: payload.note,
      userId: op.userId,
      at: op.timestamp,
    })
    .execute();
  await db
    .insertInto('purchasingReturnSettlementLines')
    .values(
      payload.lines.map((line) => ({
        settlementId: op.entityId,
        tenantId: op.tenantId,
        itemId: line.itemId,
        qty: line.qty,
      })),
    )
    .execute();
};

export const supplierCreditedApplier: Applier = async (db, op) => {
  const payload = payloadOf<SupplierCredited>(op);
  await db
    .insertInto('purchasingCredits')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      supplierId: payload.supplierId,
      billId: payload.billId,
      returnId: payload.returnId,
      amount: payload.amount,
      reference: payload.reference,
      note: payload.note,
      createdBy: op.userId,
      createdAt: op.timestamp,
      voidedAt: null,
      voidedBy: null,
      voidReason: null,
    })
    .execute();
};

/**
 * A credited settlement voided with its credit note: its parts are out at the supplier again. The
 * credit note keeps the record of the void (`supplierCreditVoidedApplier`).
 */
export const returnSettlementVoidedApplier: Applier = async (db, op) => {
  await db
    .deleteFrom('purchasingReturnSettlementLines')
    .where('settlementId', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
  await db
    .deleteFrom('purchasingReturnSettlements')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

/**
 * An answer undone: its row moves out of the standing ones, so its parts are out at the supplier
 * again everywhere they are counted, and what it was stays for the return's history.
 */
export const returnAnswerVoidedApplier: Applier = async (db, op) => {
  const { reason } = payloadOf<{ readonly reason: string }>(op);
  const answer = await db
    .selectFrom('purchasingReturnSettlements')
    .select(['storeId', 'returnId', 'outcome', 'note', 'userId', 'at'])
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (answer === undefined || answer.outcome === 'credited') return;
  await db
    .insertInto('purchasingReturnUndone')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: answer.storeId,
      returnId: answer.returnId,
      outcome: answer.outcome,
      note: answer.note,
      settledBy: answer.userId,
      settledAt: Number(answer.at),
      undoneBy: op.userId,
      undoneAt: op.timestamp,
      reason,
    })
    .execute();
  await db
    .deleteFrom('purchasingReturnSettlements')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

export const supplierCreditVoidedApplier: Applier = async (db, op) => {
  const { reason } = payloadOf<{ readonly reason: string }>(op);
  await db
    .updateTable('purchasingCredits')
    .set({ voidedAt: op.timestamp, voidedBy: op.userId, voidReason: reason })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};
