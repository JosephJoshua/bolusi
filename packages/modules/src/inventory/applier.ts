// The `inventory` projection appliers and table manifests.
//
// A part's row is keyed to the part entity; each movement is its own entity and row, so stock never
// needs a re-fold of anything but the one movement that arrived late. Appliers stay total: the rules
// refuse what must not be recorded, and whatever the server accepted still folds.
import { sql } from 'kysely';
import type { ProjectionApplier, ProjectionOperation, ProjectionTableManifest } from '@bolusi/core';
import type { MediaRef } from '@bolusi/schemas';

import { shopBarcode } from './barcode-label.js';
import { valueKey, type CategoryField, type FieldValues } from './categories.js';
import {
  INVENTORY_CATEGORY_ENTITY,
  FAR_TIMES,
  INVENTORY_COST_ENTITY,
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_MINIMUM_ENTITY,
  INVENTORY_OP,
  TAG_FACET,
  type MovementKind,
  type RusakCause,
  type StockPlace,
} from './constants.js';
import { storedModelKey } from '../shared/model-key.js';
import type { InventoryDatabase } from './schema.js';
import { canonicalJson } from '../shared/canonical-json.js';

type Applier = ProjectionApplier<InventoryDatabase>;

export const inventoryItemsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    name: 'text',
    name_auto: 'integer',
    code: 'text',
    barcode: 'text',
    category_id: 'text',
    field_values: 'text',
    fits: 'text',
    archived: 'integer',
    created_by: 'text',
    created_at: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
    product_id: 'text',
    pack_name: 'text',
    pack_size: 'integer',
    consignment_supplier_id: 'text',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_ITEM_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

/** The phone models a part fits: child rows of the part entity, rewritten with each edit. */
export const inventoryItemFitsTable: ProjectionTableManifest = {
  columns: {
    item_id: 'text',
    position: 'integer',
    tenant_id: 'text',
    brand: 'text',
    model: 'text',
    model_key: 'text',
  },
  primaryKey: ['item_id', 'position'],
  entityType: INVENTORY_ITEM_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

/** What an item is filed under (tags, field values): child rows of the item, rewritten with each edit. */
export const inventoryItemFacetsTable: ProjectionTableManifest = {
  columns: {
    item_id: 'text',
    position: 'integer',
    tenant_id: 'text',
    facet: 'text',
    value: 'text',
    value_key: 'text',
  },
  primaryKey: ['item_id', 'position'],
  entityType: INVENTORY_ITEM_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

/** The category each write of an item's details filed it under, with the time it took effect. */
export const inventoryItemCategoriesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    item_id: 'text',
    category_id: 'text',
    set_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_ITEM_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

export const inventoryCategoriesTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    name: 'text',
    is_part: 'integer',
    service: 'integer',
    fields: 'text',
    name_format: 'text',
    archived: 'integer',
    created_by: 'text',
    created_at: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_CATEGORY_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const inventoryMovementsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    item_id: 'text',
    kind: 'text',
    qty: 'integer',
    place: 'text',
    from_place: 'text',
    counted: 'integer',
    use_kind: 'text',
    use_id: 'text',
    use_label: 'text',
    note: 'text',
    photo_json: 'text',
    rusak_cause: 'text',
    user_id: 'text',
    at: 'integer',
  },
  primaryKey: ['id'],
  entityType: INVENTORY_MOVEMENT_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

/**
 * What a received movement cost a piece, keyed to that movement (its own entity, read with
 * `inventory.read_cost`). A later price for the same movement replaces it.
 */
export const inventoryCostsTable: ProjectionTableManifest = {
  columns: {
    movement_id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    item_id: 'text',
    unit_cost: 'integer',
    total_cost: 'integer',
    user_id: 'text',
    at: 'integer',
    replaced_cost: 'integer',
    replaced_by: 'text',
  },
  primaryKey: ['movement_id'],
  entityType: INVENTORY_COST_ENTITY,
  entityIdColumn: 'movement_id',
  projectionVersion: 3,
};

export const inventoryMinimumsTable: ProjectionTableManifest = {
  columns: {
    store_id: 'text',
    item_id: 'text',
    tenant_id: 'text',
    minimum: 'integer',
    updated_by: 'text',
    updated_at: 'integer',
  },
  primaryKey: ['store_id', 'item_id'],
  entityType: INVENTORY_MINIMUM_ENTITY,
  entityIdColumn: 'item_id',
  projectionVersion: 1,
};

/** The owner's minimum for this store's part; none puts the part back on the suggested one. */
export const minimumSetApplier: ProjectionApplier<InventoryDatabase> = async (db, op) => {
  if (op.storeId === null) return;
  const { minimum } = payloadOf<{ minimum: number | null }>(op);
  if (minimum === null) {
    await db
      .deleteFrom('inventoryMinimums')
      .where('storeId', '=', op.storeId)
      .where('itemId', '=', op.entityId)
      .execute();
    return;
  }
  const values = { minimum, updatedBy: op.userId, updatedAt: op.timestamp };
  await db
    .insertInto('inventoryMinimums')
    .values({ storeId: op.storeId, itemId: op.entityId, tenantId: op.tenantId, ...values })
    .onConflict((oc) => oc.columns(['storeId', 'itemId']).doUpdateSet(values))
    .execute();
};

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

interface PartFit {
  readonly brand: string;
  readonly model: string;
}

interface PartDetails {
  readonly name: string;
  readonly nameAuto: boolean;
  readonly code: string | null;
  readonly barcode: string | null;
  readonly categoryId: string | null;
  readonly values: FieldValues;
  readonly tags: readonly string[];
  readonly fits: readonly PartFit[];
  readonly productId?: string | null;
}

/** The item's columns a details payload sets. */
function detailColumns(payload: PartDetails) {
  return {
    name: payload.name,
    nameAuto: payload.nameAuto ? 1 : 0,
    code: payload.code,
    barcode: payload.barcode,
    categoryId: payload.categoryId,
    fieldValues: canonicalJson(payload.values),
    fits: fitsLine(payload.fits),
    // Absent on schemaVersion 1 ops, from before options.
    productId: payload.productId ?? null,
  };
}

async function writeFacets(
  db: Parameters<Applier>[0],
  op: ProjectionOperation,
  payload: PartDetails,
) {
  await db.deleteFrom('inventoryItemFacets').where('itemId', '=', op.entityId).execute();
  const facets = [
    ...payload.tags.map((value) => ({ facet: TAG_FACET as string, value })),
    ...Object.entries(payload.values).flatMap(([facet, values]) =>
      values.map((value) => ({ facet, value })),
    ),
  ];
  if (facets.length === 0) return;
  await db
    .insertInto('inventoryItemFacets')
    .values(
      facets.map((facet, position) => ({
        itemId: op.entityId,
        position,
        tenantId: op.tenantId,
        facet: facet.facet,
        value: facet.value,
        valueKey: valueKey(facet.value),
      })),
    )
    .execute();
}

/** "Xiaomi Redmi Note 10, Poco M5s": the fits as one line, for lists and the search index. */
export function fitsLine(fits: readonly PartFit[]): string | null {
  return fits.length === 0 ? null : fits.map((f) => `${f.brand} ${f.model}`.trim()).join(', ');
}

async function writeFits(
  db: Parameters<Applier>[0],
  op: ProjectionOperation,
  fits: readonly PartFit[],
) {
  await db.deleteFrom('inventoryItemFits').where('itemId', '=', op.entityId).execute();
  if (fits.length === 0) return;
  await db
    .insertInto('inventoryItemFits')
    .values(
      fits.map((fit, position) => ({
        itemId: op.entityId,
        position,
        tenantId: op.tenantId,
        brand: fit.brand,
        model: fit.model,
        modelKey: storedModelKey(fit.brand, fit.model),
      })),
    )
    .execute();
}

async function writeCategory(
  db: Parameters<Applier>[0],
  op: ProjectionOperation,
  categoryId: string | null,
) {
  await db
    .insertInto('inventoryItemCategories')
    .values({
      id: op.id,
      tenantId: op.tenantId,
      itemId: op.entityId,
      categoryId,
      setAt: op.timestamp,
    })
    .execute();
}

export const itemAddedApplier: Applier = async (db, op) => {
  const payload = payloadOf<PartDetails>(op);
  await db
    .insertInto('inventoryItems')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      ...detailColumns(payload),
      archived: 0,
      createdBy: op.userId,
      createdAt: op.timestamp,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
    })
    .execute();
  await writeFits(db, op, payload.fits);
  await writeFacets(db, op, payload);
  await writeCategory(db, op, payload.categoryId);
};

export const itemEditedApplier: Applier = async (db, op) => {
  const payload = payloadOf<PartDetails & { readonly archived: boolean }>(op);
  // An edit from a device that had not yet heard of the shop's barcode keeps it: labels carrying it
  // are already on the parts.
  const kept =
    payload.barcode === null
      ? await db
          .selectFrom('inventoryItems')
          .select('barcode')
          .where('id', '=', op.entityId)
          .where('tenantId', '=', op.tenantId)
          .executeTakeFirst()
      : undefined;
  const barcode = kept?.barcode === shopBarcode(op.entityId) ? kept.barcode : payload.barcode;
  await db
    .updateTable('inventoryItems')
    .set({
      ...detailColumns(payload),
      barcode,
      archived: payload.archived ? 1 : 0,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
    })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
  await writeFits(db, op, payload.fits);
  await writeFacets(db, op, payload);
  await writeCategory(db, op, payload.categoryId);
};

interface CategoryDetails {
  readonly name: string;
  readonly isPart: boolean;
  readonly fields: readonly CategoryField[];
  readonly nameFormat: string;
}

function categoryColumns(payload: CategoryDetails) {
  return {
    name: payload.name,
    isPart: payload.isPart ? 1 : 0,
    fields: canonicalJson(payload.fields),
    nameFormat: payload.nameFormat,
  };
}

export const categoryAddedApplier: Applier = async (db, op) => {
  const payload = payloadOf<CategoryDetails & { readonly service?: boolean }>(op);
  await db
    .insertInto('inventoryCategories')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      ...categoryColumns(payload),
      // Before Jasa (v3) every category kept stock.
      service: payload.service === true ? 1 : 0,
      archived: 0,
      createdBy: op.userId,
      createdAt: op.timestamp,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
    })
    .execute();
};

export const categoryEditedApplier: Applier = async (db, op) => {
  const payload = payloadOf<CategoryDetails & { readonly archived: boolean }>(op);
  await db
    .updateTable('inventoryCategories')
    .set({
      ...categoryColumns(payload),
      archived: payload.archived ? 1 : 0,
      updatedBy: op.userId,
      updatedAt: op.timestamp,
    })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .execute();
};

interface Movement {
  readonly itemId: string;
  readonly kind: MovementKind;
  readonly qty: number;
  readonly place: StockPlace;
  /** For a move: the place the parts left. */
  readonly fromPlace?: StockPlace;
  readonly counted: number | null;
  readonly use: { readonly kind: string; readonly id: string; readonly label: string } | null;
  readonly note: string | null;
  /** A damaged part's photo (a put-back into Rusak). */
  readonly photo?: MediaRef | null;
  /** Why parts went into Rusak; absent on an op signed before the cause was asked. */
  readonly rusakCause?: RusakCause | undefined;
  /** When it happened, if not when the op was made: an opname's count, as of when it was counted. */
  readonly at?: number;
}

export async function insertMovement(
  db: Parameters<Applier>[0],
  op: ProjectionOperation,
  movement: Movement,
): Promise<void> {
  await db
    .insertInto('inventoryMovements')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      // Movement ops are store-scoped, so the store is always stamped.
      storeId: op.storeId ?? '',
      itemId: movement.itemId,
      kind: movement.kind,
      qty: movement.qty,
      place: movement.place,
      fromPlace: movement.fromPlace ?? null,
      counted: movement.counted,
      useKind: movement.use?.kind ?? null,
      useId: movement.use?.id ?? null,
      useLabel: movement.use?.label ?? null,
      note: movement.note,
      photoJson: movement.photo == null ? null : canonicalJson(movement.photo),
      // Only a move into Rusak has a cause, whatever its payload carries.
      rusakCause: movement.place === 'rusak' ? (movement.rusakCause ?? null) : null,
      userId: op.userId,
      at: movement.at ?? op.timestamp,
    })
    .execute();
}

export const stockCountedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    counted: number;
    expected: number;
    note: string | null;
  }>(op);
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'counted',
    place: 'stock',
    qty: payload.counted - payload.expected,
    counted: payload.counted,
    use: null,
    note: payload.note,
  });
};

interface UsePayload {
  readonly itemId: string;
  readonly qty: number;
  readonly use: { readonly kind: string; readonly id: string; readonly label: string };
}

export const itemTakenApplier: Applier = async (db, op) => {
  const payload = payloadOf<UsePayload>(op);
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'taken',
    place: 'stock',
    qty: -payload.qty,
    counted: null,
    use: payload.use,
    note: null,
  });
};

export const itemPutBackApplier: Applier = async (db, op) => {
  const payload = payloadOf<
    UsePayload & {
      readonly rusak?: boolean;
      readonly note?: string;
      readonly photo?: MediaRef;
      readonly cause?: RusakCause;
    }
  >(op);
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'put_back',
    // Put back damaged, the part goes to Rusak: still the store's, never usable stock.
    place: payload.rusak === true ? 'rusak' : 'stock',
    qty: payload.qty,
    counted: null,
    use: payload.use,
    // v2: what was wrong with a damaged part, said or photographed.
    note: payload.note ?? null,
    photo: payload.photo ?? null,
    rusakCause: payload.cause,
  });
};

export const stockReceivedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    qty: number;
    source: { kind: string; id: string; label: string };
    place?: 'rusak';
  }>(op);
  // The source is filed where a use is: one movement names what it was for or where it came from.
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'received',
    place: payload.place ?? 'stock',
    qty: payload.qty,
    counted: null,
    use: payload.source,
    note: null,
  });
};

/** A voided receipt's parts back out of where they came into, filed under the same source. */
export const receiptReversedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    qty: number;
    place?: 'rusak';
    source: { kind: string; id: string; label: string };
  }>(op);
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'reversed',
    place: payload.place ?? 'stock',
    qty: -payload.qty,
    counted: null,
    use: payload.source,
    note: null,
  });
};

export const stockCostedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{ itemId: string; unitCost: number; totalCost?: number | null }>(op);
  // The latest price stands: the fold runs a movement's prices in order, so a fix replaces a typo.
  // It keeps the price it replaced, and who gave it, so the owner sees a bill's price that replaced
  // one typed at receiving.
  // One statement: an owner's phone folds a year of these after every sign-in.
  // A Modal awal has no earlier delivery to stand beside, so one far from what it replaced keeps
  // that older price through the next fixes: a small one does not make a zero too many look right.
  const now = sql.ref('inventoryCosts.unitCost');
  const older = sql.ref('inventoryCosts.replacedCost');
  const far =
    op.type === INVENTORY_OP.openingCostSet
      ? sql`${older} > 0 AND (${now} >= ${older} * ${sql.lit(FAR_TIMES)} OR ${now} * ${sql.lit(FAR_TIMES)} <= ${older})`
      : sql`1 = 0`;
  const kept = (column: 'unitCost' | 'userId') =>
    sql<never>`CASE WHEN ${far}
      THEN ${sql.ref(column === 'unitCost' ? 'inventoryCosts.replacedCost' : 'inventoryCosts.replacedBy')}
      WHEN ${now} = ${sql.ref('excluded.unitCost')}
      THEN NULL ELSE ${sql.ref(`inventoryCosts.${column}`)} END`;
  await db
    .insertInto('inventoryCosts')
    .values({
      movementId: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId ?? '',
      itemId: payload.itemId,
      unitCost: payload.unitCost,
      totalCost: payload.totalCost ?? null,
      userId: op.userId,
      at: op.timestamp,
      replacedCost: null,
      replacedBy: null,
    })
    .onConflict((conflict) =>
      conflict
        .column('movementId')
        .doUpdateSet((eb) => ({
          storeId: eb.ref('excluded.storeId'),
          itemId: eb.ref('excluded.itemId'),
          unitCost: eb.ref('excluded.unitCost'),
          totalCost: eb.ref('excluded.totalCost'),
          userId: eb.ref('excluded.userId'),
          at: eb.ref('excluded.at'),
          replacedCost: kept('unitCost'),
          replacedBy: kept('userId'),
        }))
        .where('inventoryCosts.tenantId', '=', op.tenantId),
    )
    .execute();
};

export const stockSentApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    qty: number;
    sink: { kind: string; id: string; label: string };
    place?: 'rusak';
  }>(op);
  // Where the parts went is filed where a use is, as a receipt's source is.
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'sent',
    place: payload.place ?? 'stock',
    qty: -payload.qty,
    counted: null,
    use: payload.sink,
    note: null,
  });
};

/** Parts sent back to a supplier: they leave the place they were kept in, as a send does. */
export const stockReturnedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    qty: number;
    place: StockPlace;
    sink: { kind: string; id: string; label: string };
  }>(op);
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'sent',
    place: payload.place,
    qty: -payload.qty,
    counted: null,
    use: payload.sink,
    note: null,
  });
};

/** Pieces sold at the counter: they leave the store's stock, filed under the sale. */
export const itemSoldApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    qty: number;
    sink: { kind: string; id: string; label: string };
  }>(op);
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'sold',
    place: 'stock',
    qty: -payload.qty,
    counted: null,
    use: payload.sink,
    note: null,
  });
};

/** Pieces of a cancelled sale back in stock, filed under the sale: a sale's movement undone. */
export const itemSaleReversedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    qty: number;
    sink: { kind: string; id: string; label: string };
    damaged?: boolean;
    cause?: RusakCause;
  }>(op);
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'sold',
    place: payload.damaged === true ? 'rusak' : 'stock',
    qty: payload.qty,
    counted: null,
    use: payload.sink,
    note: null,
    rusakCause: payload.cause,
  });
};

/** A warranty swap: the pieces move from stock to Rusak in one, filed under the claim. */
export const itemWarrantySwappedApplier: Applier = async (db, op) => {
  const payload = payloadOf<{
    itemId: string;
    qty: number;
    sink: { kind: string; id: string; label: string };
    cause?: RusakCause;
  }>(op);
  await insertMovement(db, op, {
    itemId: payload.itemId,
    kind: 'sold',
    place: 'rusak',
    fromPlace: 'stock',
    qty: payload.qty,
    counted: null,
    use: payload.sink,
    note: null,
    rusakCause: payload.cause,
  });
};

interface MovePayload {
  readonly itemId: string;
  readonly qty: number;
  readonly note: string | null;
  readonly cause?: RusakCause;
}

/**
 * Parts moved between two places in the store, as one movement: `qty` into `place`, the same out
 * of `fromPlace` (constants.ts `placeQty`). One row per op, so a refused or re-folded op takes the
 * whole move with it.
 */
function moveApplier(from: StockPlace, to: StockPlace): Applier {
  return async (db, op) => {
    const payload = payloadOf<MovePayload>(op);
    await insertMovement(db, op, {
      itemId: payload.itemId,
      kind: 'moved',
      qty: payload.qty,
      place: to,
      fromPlace: from,
      counted: null,
      use: null,
      note: payload.note,
      rusakCause: payload.cause,
    });
  };
}

export const movedToRusakApplier = moveApplier('stock', 'rusak');
export const movedFromRusakApplier = moveApplier('rusak', 'stock');

/**
 * An owner's word on why a move into Rusak broke replaces the one it was recorded with. It writes
 * the movement's own row (the op's entity), so a re-fold replays the move and then this.
 */
export const rusakCauseChangedApplier: Applier = async (db, op) => {
  const { cause } = payloadOf<{ cause: RusakCause }>(op);
  await db
    .updateTable('inventoryMovements')
    .set({ rusakCause: cause })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('place', '=', 'rusak')
    .execute();
};
