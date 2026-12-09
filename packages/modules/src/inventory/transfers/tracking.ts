// Kiriman tracking (product-scope.md, "Gudang"; owner decision 2026-12-09): how a Kiriman travels,
// as its sender notes it: the carrier, the resi, how many boxes, and the day it should arrive. Every
// part is optional and the sender may change it while the Kiriman is on its way. Both stores see it
// (`otherStore`), and a Kiriman still on its way after its day is late (view.ts `transferLate`).
import { z } from 'zod';

import type {
  OperationDeclaration,
  OpRule,
  ProjectionApplier,
  ProjectionTableManifest,
} from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';
import { storeDayBounds, zUuidV7 } from '@bolusi/schemas';

import { zOptionalPayloadText } from '../../shared/optional-text.js';
import {
  INVENTORY_OP,
  INVENTORY_PERMISSION,
  INVENTORY_TRANSFER_ENTITY,
  INVENTORY_TRANSFER_TRACKING_ENTITY,
} from '../constants.js';
import { INVENTORY_REFUSALS } from '../refusals.js';
import type { InventoryDatabase } from '../schema.js';
import { loadTransferState } from './state.js';

const { refuse } = INVENTORY_REFUSALS;

export const MAX_CARRIER = 60;
export const MAX_RESI = 60;
export const MAX_BOXES = 999;

/** A store day, as its first ms: a Kiriman expected 2020 to 2100. */
export const zTrackingDay = z
  .number()
  .int()
  .min(Date.UTC(2019, 11, 31))
  .max(Date.UTC(2101, 0, 2));

/** How the Kiriman (the entity) travels; each part null when not noted. */
export const transferTrackedPayload = z
  .object({
    /** The receiving store, so it sees when to expect the parts. */
    toStoreId: zUuidV7,
    carrier: zOptionalPayloadText(MAX_CARRIER),
    resi: zOptionalPayloadText(MAX_RESI),
    boxes: z.number().int().min(1).max(MAX_BOXES).nullable(),
    expectedOn: zTrackingDay.nullable(),
  })
  .strict();
export type TransferTrackedPayload = z.output<typeof transferTrackedPayload>;

export const inventoryTransferTrackingTable: ProjectionTableManifest = {
  columns: {
    transfer_id: 'text',
    tenant_id: 'text',
    carrier: 'text',
    resi: 'text',
    boxes: 'integer',
    expected_on: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['transfer_id'],
  entityType: INVENTORY_TRANSFER_TRACKING_ENTITY,
  entityIdColumn: 'transfer_id',
  projectionVersion: 1,
};

function payloadOf(op: SignedOperation | { readonly payload: unknown }): TransferTrackedPayload {
  return op.payload as unknown as TransferTrackedPayload;
}

export const transferTrackedApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  const { carrier, resi, boxes, expectedOn } = payloadOf(op);
  const values = {
    carrier,
    resi,
    boxes,
    expectedOn,
    updatedBy: op.userId,
    updatedAt: op.timestamp,
  };
  await db
    .insertInto('inventoryTransferTracking')
    .values({ transferId: op.entityId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.column('transferId').doUpdateSet(values))
    .execute();
};

/** Noted by the store that sent it, to the store it went to, while it is not cancelled. */
export const transferTrackedRule: OpRule<InventoryDatabase> = async (op, { db }) => {
  const state = await loadTransferState(db, op.tenantId, op.entityId);
  if (state === undefined || state.fromStoreId !== op.storeId) {
    throw refuse('transferNotFound', {
      code: 'ENTITY_NOT_FOUND',
      details: { entityType: INVENTORY_TRANSFER_ENTITY, entityId: op.entityId },
    });
  }
  if (state.toStoreId !== payloadOf(op).toStoreId) {
    throw refuse('transferMismatch', {
      code: 'VALIDATION_FAILED',
      details: { field: 'toStoreId', issue: 'not the store it was sent to' },
    });
  }
  if (state.cancelled) {
    throw refuse('transferCancelled', { details: { entityId: state.id } });
  }
  const { expectedOn } = payloadOf(op);
  if (expectedOn !== null && expectedOn < storeDayBounds(state.sentAt).start) {
    throw refuse('arrivalBeforeSent', {
      code: 'VALIDATION_FAILED',
      details: { field: 'expectedOn', issue: 'before the day it was sent' },
    });
  }
};

export const TRACKING_OPERATIONS: Readonly<
  Record<string, OperationDeclaration<InventoryDatabase>>
> = {
  [INVENTORY_OP.transferTracked]: {
    schemaVersion: 1,
    payload: transferTrackedPayload,
    otherStore: (payload) => (payload as TransferTrackedPayload).toStoreId,
    reversal: 'Corrected by noting it again.',
    apply: transferTrackedApplier,
    rule: transferTrackedRule,
    permission: INVENTORY_PERMISSION.transfer,
    read: INVENTORY_PERMISSION.read,
    entityType: INVENTORY_TRANSFER_TRACKING_ENTITY,
  },
};
