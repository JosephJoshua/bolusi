// Gudang payments: the table and its appliers. A payment is recorded once and cancelled by a second
// op on the same entity, so the history keeps both. Its op names the Gudang (`otherStore`), so the
// Gudang's devices hold it too.
import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';

import { PURCHASING_GUDANG_PAYMENT_ENTITY } from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';

type Applier = ProjectionApplier<PurchasingDatabase>;

export const purchasingGudangPaymentsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    gudang_id: 'text',
    amount: 'integer',
    source: 'text',
    reference: 'text',
    note: 'text',
    created_by: 'text',
    created_at: 'integer',
    voided_by: 'text',
    voided_at: 'integer',
    void_reason: 'text',
  },
  primaryKey: ['id'],
  entityType: PURCHASING_GUDANG_PAYMENT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

/** What a Gudang payment says, as its recorded payload carries it. */
export interface GudangPaymentDetails {
  readonly gudangId: string;
  readonly amount: number;
  readonly source: string;
  readonly reference: string | null;
  readonly note: string | null;
}

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

export const gudangPaidApplier: Applier = async (db, op) => {
  const payload = payloadOf<GudangPaymentDetails>(op);
  await db
    .insertInto('purchasingGudangPayments')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      gudangId: payload.gudangId,
      amount: payload.amount,
      source: payload.source,
      reference: payload.reference,
      note: payload.note,
      createdBy: op.userId,
      createdAt: op.timestamp,
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
    })
    .execute();
};

/** A second cancel of the same payment (two owners, offline) changes nothing: the first stands. */
export const gudangPaymentVoidedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ readonly reason: string }>(op);
  await db
    .updateTable('purchasingGudangPayments')
    .set({ voidedBy: op.userId, voidedAt: op.timestamp, voidReason: payload.reason })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('voidedAt', 'is', null)
    .execute();
};
