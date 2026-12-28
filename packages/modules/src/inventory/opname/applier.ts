// The opname projection appliers and table manifests. The opname's row and its recount asks are
// keyed to the opname, each sheet and each count to itself, so people counting on different devices
// never rewrite each other's rows. Appliers stay total: the rules refuse what must not be recorded.
import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';

import type { MediaRef } from '@bolusi/schemas';

import { insertMovement } from '../applier.js';
import {
  INVENTORY_OPNAME_COUNT_ENTITY,
  INVENTORY_OPNAME_ENTITY,
  INVENTORY_OPNAME_SHEET_ENTITY,
  OPNAME_USE_KIND,
  type OpnameStage,
  type StockPlace,
} from '../constants.js';
import type { InventoryDatabase } from '../schema.js';
import { canonicalJson } from '../../shared/canonical-json.js';

type Applier = ProjectionApplier<InventoryDatabase>;

export const inventoryOpnamesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    opname_number: 'text',
    category_ids: 'text',
    note: 'text',
    stage: 'text',
    started_by: 'text',
    started_at: 'integer',
    submitted_by: 'text',
    submitted_at: 'integer',
    closed_by: 'text',
    closed_at: 'integer',
    close_note: 'text',
    missing_as_zero: 'integer',
    adjusted: 'integer',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_OPNAME_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const inventoryOpnameRecountsTable: ProjectionTableManifest = {
  columns: {
    opname_id: 'text',
    item_id: 'text',
    tenant_id: 'text',
    asked_by: 'text',
    asked_at: 'integer',
    from_user: 'text',
  },
  primaryKey: ['opname_id', 'item_id'],
  entityType: INVENTORY_OPNAME_ENTITY,
  entityIdColumn: 'opname_id',
  projectionVersion: 1,
};

export const inventoryOpnameSheetsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    opname_id: 'text',
    printed_by: 'text',
    printed_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_OPNAME_SHEET_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const inventoryOpnameCountsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    opname_id: 'text',
    item_id: 'text',
    place: 'text',
    counted: 'integer',
    counted_at: 'integer',
    sheet_id: 'text',
    user_id: 'text',
    at: 'integer',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_OPNAME_COUNT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const inventoryOpnameSheetPhotosTable: ProjectionTableManifest = {
  columns: {
    media_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    opname_id: 'text',
    sheet_id: 'text',
    media_sha256: 'text',
    media_mime: 'text',
    captured_at: 'integer',
    added_by: 'text',
    added_at: 'integer',
  },
  primaryKey: ['media_id'],
  entityType: INVENTORY_OPNAME_SHEET_ENTITY,
  entityIdColumn: 'sheet_id',
  projectionVersion: 1,
};

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

/** The place a count or adjustment is of: Rusak when its payload says so. */
export function placeOf(payload: { readonly rusak?: true }): StockPlace {
  return payload.rusak === true ? 'rusak' : 'stock';
}

export const opnameStartedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    opnameNumber: string;
    categoryIds: readonly string[] | null;
    note: string | null;
  }>(op);
  await db
    .insertInto('inventoryOpnames')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      // Opname ops are store-scoped, so the store is always stamped.
      storeId: op.storeId ?? '',
      opnameNumber: payload.opnameNumber,
      categoryIds: payload.categoryIds === null ? null : canonicalJson(payload.categoryIds),
      note: payload.note,
      stage: 'counting' satisfies OpnameStage,
      startedBy: op.userId,
      startedAt: op.timestamp,
      submittedBy: null,
      submittedAt: null,
      closedBy: null,
      closedAt: null,
      closeNote: null,
      missingAsZero: 0,
      adjusted: null,
    })
    .execute();
};

export const opnameSheetPrintedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ opnameId: string }>(op);
  await db
    .insertInto('inventoryOpnameSheets')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      opnameId: payload.opnameId,
      printedBy: op.userId,
      printedAt: op.timestamp,
    })
    .execute();
};

export const opnameCountedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    opnameId: string;
    itemId: string;
    counted: number;
    sheetId: string | null;
    countedAt: number | null;
    rusak?: true;
  }>(op);
  await db
    .insertInto('inventoryOpnameCounts')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      opnameId: payload.opnameId,
      itemId: payload.itemId,
      place: placeOf(payload),
      counted: payload.counted,
      countedAt: payload.countedAt ?? op.timestamp,
      sheetId: payload.sheetId,
      userId: op.userId,
      at: op.timestamp,
    })
    .execute();
};

/** A sheet's photo is only ever added; the same photo twice keeps its first row. */
export const opnameSheetPhotographedApplier: Applier = async (db, op) => {
  const { opnameId, photo } = payloadOf<{ opnameId: string; photo: MediaRef }>(op);
  await db
    .insertInto('inventoryOpnameSheetPhotos')
    .values({
      mediaId: photo.mediaId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      opnameId,
      sheetId: op.entityId,
      mediaSha256: photo.sha256,
      mediaMime: photo.mime,
      capturedAt: photo.capturedAt,
      addedBy: op.userId,
      addedAt: op.timestamp,
    })
    .onConflict((oc) => oc.column('mediaId').doNothing())
    .execute();
};

/** Moves the opname to a stage, unless it is already closed (an approval or cancel is final). */
async function setStage(
  db: Parameters<Applier>[0],
  op: ProjectionOperation,
  stage: OpnameStage,
  extra: Partial<InventoryDatabase['inventoryOpnames']>,
): Promise<void> {
  await db
    .updateTable('inventoryOpnames')
    .set({ stage, ...extra })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('stage', 'in', ['counting', 'submitted'])
    .execute();
}

export const opnameSubmittedApplier: Applier = async (db, op) => {
  await setStage(db, op, 'submitted', { submittedBy: op.userId, submittedAt: op.timestamp });
};

export const opnameRecountAskedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    lines: readonly { itemId: string; fromUser: string | null }[];
    note: string | null;
  }>(op);
  for (const line of payload.lines) {
    await db
      .deleteFrom('inventoryOpnameRecounts')
      .where('opnameId', '=', op.entityId)
      .where('itemId', '=', line.itemId)
      .execute();
  }
  await db
    .insertInto('inventoryOpnameRecounts')
    .values(
      payload.lines.map((line) => ({
        opnameId: op.entityId,
        itemId: line.itemId,
        tenantId: op.tenantId,
        askedBy: op.userId,
        askedAt: op.timestamp,
        fromUser: line.fromUser,
      })),
    )
    .execute();
  // The note tells whoever counts again what to look at. A later ask without one keeps it.
  await setStage(db, op, 'counting', payload.note === null ? {} : { closeNote: payload.note });
};

export const opnameApprovedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ missingAsZero: boolean; note: string | null; adjusted: number }>(op);
  await setStage(db, op, 'approved', {
    closedBy: op.userId,
    closedAt: op.timestamp,
    closeNote: payload.note,
    missingAsZero: payload.missingAsZero ? 1 : 0,
    adjusted: payload.adjusted,
  });
};

export const opnameRejectedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ note: string | null }>(op);
  await setStage(db, op, 'rejected', {
    closedBy: op.userId,
    closedAt: op.timestamp,
    closeNote: payload.note,
  });
};

export const opnameStockAdjustedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    opnameId: string;
    label: string;
    counted: number;
    expected: number;
    countedAt: number;
    rusak?: true;
  }>(op);
  // A count like any other, as of when it was counted: what moved after it still comes off.
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'counted',
    place: placeOf(payload),
    qty: payload.counted - payload.expected,
    counted: payload.counted,
    use: { kind: OPNAME_USE_KIND, id: payload.opnameId, label: payload.label },
    note: null,
    at: payload.countedAt,
  });
};
