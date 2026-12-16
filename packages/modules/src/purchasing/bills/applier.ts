// The bill appliers and table manifests. A bill's row and its lines are keyed to the bill, so a bill
// edited on two phones offline folds like an order's details: the later edit's lines stand.
import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';

import { PURCHASING_BILL_ENTITY } from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';
import type { ItemPack } from '../../inventory/item-pack.js';

type Applier = ProjectionApplier<PurchasingDatabase>;
type Db = Parameters<Applier>[0];

export const purchasingBillsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    bill_number: 'text',
    supplier_id: 'text',
    order_id: 'text',
    supplier_ref: 'text',
    billed_on: 'integer',
    due_on: 'integer',
    charges: 'integer',
    discount: 'integer',
    note: 'text',
    status: 'text',
    created_by: 'text',
    created_at: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
    voided_by: 'text',
    voided_at: 'integer',
    void_reason: 'text',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_BILL_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const purchasingBillLinesTable: ProjectionTableManifest = {
  columns: {
    bill_id: 'text',
    position: 'integer',
    tenant_id: 'text',
    item_id: 'text',
    item_name: 'text',
    qty: 'integer',
    unit_price: 'integer',
    pack_name: 'text',
    pack_size: 'integer',
  },
  primaryKey: ['bill_id', 'position'],
  entityType: PURCHASING_BILL_ENTITY,
  entityIdColumn: 'bill_id',
  projectionVersion: 1,
};

/** What a bill says, as its recorded and edited payloads carry it. */
export interface BillDetails {
  readonly supplierId: string;
  readonly orderId: string | null;
  readonly supplierRef: string | null;
  readonly billedOn: number;
  readonly dueOn: number | null;
  readonly charges: number;
  /** Absent from a bill written before the nota's discount was kept. */
  readonly discount?: number;
  readonly note: string | null;
  readonly lines: readonly {
    readonly itemId: string;
    readonly name: string;
    readonly qty: number;
    readonly unitPrice: number;
    readonly pack?: ItemPack;
  }[];
}

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

async function writeBillLines(db: Db, op: ProjectionOperation, lines: BillDetails['lines']) {
  await db
    .deleteFrom('purchasingBillLines')
    .where('tenantId', '=', op.tenantId)
    .where('billId', '=', op.entityId)
    .execute();
  if (lines.length === 0) return;
  await db
    .insertInto('purchasingBillLines')
    .values(
      lines.map((line, position) => ({
        billId: op.entityId,
        position,
        tenantId: op.tenantId,
        itemId: line.itemId,
        itemName: line.name,
        qty: line.qty,
        unitPrice: line.unitPrice,
        packName: line.pack?.name ?? null,
        packSize: line.pack?.size ?? 1,
      })),
    )
    .execute();
}

function detailColumns(payload: BillDetails) {
  return {
    supplierId: payload.supplierId,
    orderId: payload.orderId,
    supplierRef: payload.supplierRef,
    billedOn: payload.billedOn,
    dueOn: payload.dueOn,
    ...billAdds(payload.charges, payload.discount ?? 0),
    note: payload.note,
  };
}

/**
 * What a bill's row keeps beyond its parts. `charges` is everything the nota adds to them, its
 * ongkir and other charges less its discount, so it is below 0 when the discount is the larger:
 * every reader that sums a bill's parts and `charges` has what is owed, and spreads over the parts
 * what they really cost. `discount` is kept beside it only to show the two apart (`billOngkir`).
 */
export function billAdds(ongkir: number, discount: number) {
  return { charges: ongkir - discount, discount };
}

/** The ongkir and other charges a bill's row was written with, before its discount came off. */
export function billOngkir(row: { readonly charges: number; readonly discount: number }): number {
  return row.charges + row.discount;
}

export const billRecordedApplier: Applier = async (db, op) => {
  const payload = payloadOf<BillDetails & { readonly billNumber: string }>(op);
  await db
    .insertInto('purchasingBills')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      // Bill ops are store-scoped, so the store is always stamped.
      storeId: op.storeId ?? '',
      billNumber: payload.billNumber,
      ...detailColumns(payload),
      status: 'open',
      createdBy: op.userId,
      createdAt: op.timestamp,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
    })
    .execute();
  await writeBillLines(db, op, payload.lines);
};

/**
 * A nota owed from before Bolusi: a bill with no lines, its amount where a bill's charges are, so
 * every reader that sums a bill's parts and charges owes it in full.
 */
export const openingBillRecordedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    readonly supplierId: string;
    readonly supplierRef: string | null;
    readonly billedOn: number;
    readonly dueOn: number | null;
    readonly amount: number;
    readonly note: string | null;
    readonly billNumber: string;
  }>(op);
  await db
    .insertInto('purchasingBills')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      billNumber: payload.billNumber,
      supplierId: payload.supplierId,
      orderId: null,
      supplierRef: payload.supplierRef,
      billedOn: payload.billedOn,
      dueOn: payload.dueOn,
      ...billAdds(payload.amount, 0),
      note: payload.note,
      status: 'open',
      createdBy: op.userId,
      createdAt: op.timestamp,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
    })
    .execute();
};

export const billEditedApplier: Applier = async (db, op) => {
  const payload = payloadOf<BillDetails>(op);
  await db
    .updateTable('purchasingBills')
    .set({ ...detailColumns(payload), updatedBy: op.userId, updatedAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
  await writeBillLines(db, op, payload.lines);
};

export const billVoidedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ readonly reason: string }>(op);
  await db
    .updateTable('purchasingBills')
    .set({
      status: 'void',
      voidedBy: op.userId,
      voidedAt: op.timestamp,
      voidReason: payload.reason,
      updatedAt: op.timestamp,
      updatedBy: op.userId,
    })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};
