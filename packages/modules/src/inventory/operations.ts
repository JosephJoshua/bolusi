// The `inventory` op types. Parts are tenant-scoped (every store sees one list); movements are
// store-scoped. Payloads are `.strict()` and carry nulls rather than absent keys.
import { z } from 'zod';

import type { OperationDeclaration, OperationUnit } from '@bolusi/core';
import { zMediaRef, zUuidV7 } from '@bolusi/schemas';

import {
  categoryAddedApplier,
  categoryEditedApplier,
  itemAddedApplier,
  itemEditedApplier,
  itemPutBackApplier,
  itemTakenApplier,
  stockCostedApplier,
  stockCountedApplier,
  stockReceivedApplier,
  stockReturnedApplier,
  receiptReversedApplier,
  stockSentApplier,
  itemSoldApplier,
  itemSaleReversedApplier,
  itemWarrantySwappedApplier,
  movedFromRusakApplier,
  movedToRusakApplier,
  minimumSetApplier,
  rusakCauseChangedApplier,
} from './applier.js';
import { MAX_FIELD_VALUE, zCategoryShape, zCategoryShapeV1, zFieldValues } from './categories.js';
import {
  INVENTORY_CATEGORY_ENTITY,
  INVENTORY_COST_ENTITY,
  INVENTORY_MOVEMENT_ENTITY,
  INVENTORY_OP,
  MAX_PART_FITS,
  INVENTORY_ITEM_ENTITY,
  INVENTORY_PERMISSION,
  INVENTORY_MINIMUM_ENTITY,
  MAX_MINIMUM,
  MAX_COUNTED_QTY,
  MAX_ITEM_TAGS,
  MAX_MOVEMENT_QTY,
  MAX_UNIT_COST,
  RETURN_SINK_KINDS,
  RUSAK_CAUSES,
  SHOP_WORK_USE_KIND,
  TAKE_BACK_SINK_KINDS,
  PART_USE_KINDS,
  type PartUseKind,
  RECORDED_WITH_STOCK_SOURCE_KINDS,
  STOCK_PLACES,
  VOIDABLE_SOURCE_KINDS,
  STOCK_SOURCE_KINDS,
} from './constants.js';
import type { OutsidePartUseTargets, PartUseTargets } from './part-use.js';
import { shopWorkUseTarget } from './shop-work.js';
import {
  categoryAddedRule,
  categoryEditedRule,
  itemAddedRule,
  itemEditedRule,
  itemPutBackRule,
  itemTakenRule,
  stockCostedRule,
  openingCostSetRule,
  stockCountedRule,
  stockReceivedRule,
  stockReturnedRule,
  stockTakenBackRule,
  receiptReversedRule,
  stockSentRule,
  itemSoldRule,
  itemSaleReversedRule,
  itemWarrantySwappedRule,
  stockMovedRule,
  movedFromRusakRule,
  minimumSetRule,
  rusakCauseChangedRule,
} from './rules.js';
import type { InventoryDatabase } from './schema.js';
import type { StockSinkTargets, StockSourceTargets } from './stock-source.js';
import { OPNAME_OPERATIONS } from './opname/operations.js';
import { TRANSFER_OPERATIONS } from './transfers/operations.js';
import { REQUEST_OPERATIONS } from './transfers/requests.js';
import { BARCODE_OPERATIONS } from './barcode-assign.js';
import { ITEM_PACK_OPERATIONS } from './item-pack.js';
import { consignmentOperations, type ConsignorTarget } from './consignment.js';
import { TRACKING_OPERATIONS } from './transfers/tracking.js';
import { SHIPPING_PRICE_OPERATIONS } from './transfers/shipping-price.js';
import { REORDER_SETTING_OPERATIONS } from './reorder-settings.js';
import { TRANSFER_STOCK_SOURCES } from './transfers/sources.js';
import { zOptionalPayloadText } from '../shared/optional-text.js';
import { MONEY_PERMISSION } from '../money/constants.js';
import {
  SALE_PLACES,
  SALE_SINK_KIND,
  SALES_PERMISSION,
  WARRANTY_SINK_KIND,
} from '../sales/constants.js';

/** The receipt a reversal takes parts out of: its unit closes with that receipt's void. */
const receiptOfReversal: OperationUnit['key'] = (op) => {
  const id = (op.payload as { readonly source?: { readonly id?: unknown } }).source?.id;
  return typeof id === 'string' ? id : null;
};

/**
 * The sale a piece is sold under or comes back from: its unit closes with the sale settled, or with
 * its cancel or return.
 */
const saleOfPiece: OperationUnit['key'] = (op) => {
  const id = (op.payload as { readonly sink?: { readonly id?: unknown } }).sink?.id;
  return typeof id === 'string' ? id : null;
};

/** The new sale of an exchange, whose unit its pieces brought back are part of. */
const exchangeOf: OperationUnit['key'] = (op) => {
  const id = (op.payload as { readonly exchangeTo?: unknown }).exchangeTo;
  return typeof id === 'string' ? id : null;
};

/** The warranty claim a swap is made under: their unit closes with the claim. */
const claimOfSwap: OperationUnit['key'] = (op) => {
  const id = (op.payload as { readonly sink?: { readonly id?: unknown } }).sink?.id;
  return typeof id === 'string' ? id : null;
};

/**
 * The record parts come into stock with, when it stands only with them (a delivery, an arrival, a
 * cancelled Kiriman, a return's answer): their unit closes with it. Parts from any other source stand on their own.
 */
const recordOfReceipt: OperationUnit['key'] = (op) => {
  const kind = (op.payload as { readonly source?: { readonly kind?: unknown } }).source?.kind;
  return (RECORDED_WITH_STOCK_SOURCE_KINDS as readonly unknown[]).includes(kind)
    ? receiptOfReversal(op)
    : null;
};

export const MAX_PART_NAME = 200;
export const MAX_PART_CODE = 60;
export const MAX_BARCODE = 120;
export const MAX_NOTE = 500;

const zName = z.string().trim().min(1).max(MAX_PART_NAME);

/** A phone model a part fits: the catalog's brand and model, or a model typed with no brand.
 * Limits match the catalog's (repair/device-models.ts), so any catalog model can be picked. */
export const zPartFit = z
  .object({ brand: z.string().trim().max(100), model: z.string().trim().min(1).max(200) })
  .strict();

export const partDetailsPayload = z
  .object({
    name: zName,
    /** True when the name is the category's format filled in; a format change renames it. */
    nameAuto: z.boolean(),
    code: zOptionalPayloadText(MAX_PART_CODE),
    barcode: zOptionalPayloadText(MAX_BARCODE),
    categoryId: zUuidV7.nullable(),
    values: zFieldValues,
    tags: z.array(z.string().trim().min(1).max(MAX_FIELD_VALUE)).max(MAX_ITEM_TAGS),
    fits: z.array(zPartFit).max(MAX_PART_FITS),
  })
  .strict();

export const categoryAddedPayloadV1 = zCategoryShapeV1.extend({ isPart: z.boolean() }).strict();
/** v2: a field may hold stocked options. */
export const categoryAddedPayloadV2 = zCategoryShape.extend({ isPart: z.boolean() }).strict();
/**
 * v3: a Jasa category (`service`), whose items are sold with no stock. Set only when the category is
 * made: an edit carries no `service`, so an item never moves between stock and a service.
 */
export const categoryAddedPayload = categoryAddedPayloadV2
  .extend({ service: z.boolean() })
  .strict();

export const categoryEditedPayloadV1 = categoryAddedPayloadV1
  .extend({ archived: z.boolean() })
  .strict();
export const categoryEditedPayload = categoryAddedPayloadV2
  .extend({ archived: z.boolean() })
  .strict();

/** v2: an item may be one option of a product (`productId`), with its own stock. */
const optionDetails = { productId: zUuidV7.nullable() };

export const itemAddedPayloadV1 = partDetailsPayload;
export const itemAddedPayload = partDetailsPayload.extend(optionDetails).strict();

export const itemEditedPayloadV1 = partDetailsPayload.extend({ archived: z.boolean() }).strict();
export const itemEditedPayload = itemEditedPayloadV1.extend(optionDetails).strict();

const zQty = z.number().int().min(1).max(MAX_MOVEMENT_QTY);

/** This store's minimum stock of the part (the entity), or null for the suggested one. */
export const minimumSetPayload = z
  .object({ minimum: z.number().int().min(0).max(MAX_MINIMUM).nullable() })
  .strict();

export const stockCountedPayload = z
  .object({
    itemId: zUuidV7,
    counted: z.number().int().min(0).max(MAX_COUNTED_QTY),
    /** What the counting device showed, kept so the history can say how far off the record was.
     * Stock itself is the latest count plus what moved after it (queries.ts). */
    expected: z.number().int().min(-MAX_COUNTED_QTY).max(MAX_COUNTED_QTY),
    note: zOptionalPayloadText(MAX_NOTE),
  })
  .strict();

const zUseOf = <K extends readonly [PartUseKind, ...PartUseKind[]]>(kinds: K) =>
  z.object({ kind: z.enum(kinds), id: zUuidV7, label: z.string().min(1).max(60) }).strict();

/** v1: taken for a servisan only. */
export const itemTakenPayloadV1 = z
  .object({ itemId: zUuidV7, qty: zQty, use: zUseOf(['repair_ticket']) })
  .strict();

/** v2: also taken for work (`shop_work`), which an app from before it cannot count. */
export const itemTakenPayload = itemTakenPayloadV1.extend({ use: zUseOf(PART_USE_KINDS) }).strict();

/** v1: a part back off a use; `rusak` when it came back damaged and goes to Rusak, not stock. */
export const itemPutBackPayloadV1 = itemTakenPayloadV1
  .extend({ rusak: z.literal(true).optional() })
  .strict();

/**
 * v2: a damaged part comes back with what was wrong with it, a note or a photo or both (rules.ts
 * `itemPutBackRule`), which Perlu dicek shows the owner (owner decision 2026-12-09).
 */
export const itemPutBackPayloadV2 = itemPutBackPayloadV1
  .extend({
    note: z.string().trim().min(1).max(MAX_NOTE).optional(),
    photo: zMediaRef.optional(),
  })
  .strict();

/** Why parts went into Rusak: the supplier's fault, or the store's. */
export const zRusakCause = z.enum(RUSAK_CAUSES);

/**
 * v3: a damaged part also says why it broke (`cause`), and only a damaged one does (owner decision
 * 2026-12-16): a supplier's fault can be claimed back, the store's own cannot.
 */
const damagedSaysWhy = (payload: {
  readonly rusak?: true | undefined;
  readonly cause?: string | undefined;
}): boolean => (payload.rusak === true) === (payload.cause !== undefined);
const DAMAGED_SAYS_WHY = {
  message: 'a cause with a damaged part, and only then',
  path: ['cause'],
};

export const itemPutBackPayloadV3 = itemPutBackPayloadV2
  .extend({ cause: zRusakCause.optional() })
  .strict()
  .refine(damagedSaysWhy, DAMAGED_SAYS_WHY);

/** v4: also back off work, where it only ever comes back unused: what was used up stays used. */
export const itemPutBackPayload = itemPutBackPayloadV2
  .extend({ use: zUseOf(PART_USE_KINDS), cause: zRusakCause.optional() })
  .strict()
  .refine(damagedSaysWhy, DAMAGED_SAYS_WHY)
  .refine((payload) => payload.use.kind !== SHOP_WORK_USE_KIND || payload.rusak !== true, {
    message: 'taken for work comes back unused',
    path: ['rusak'],
  });

/** Parts moved between the store's stock and Rusak, and why. */
export const stockMovedPayload = z
  .object({ itemId: zUuidV7, qty: zQty, note: z.string().trim().min(1).max(MAX_NOTE) })
  .strict();

/** v2 of a move into Rusak: also whose fault the damage is. */
export const stockDamagedPayload = stockMovedPayload.extend({ cause: zRusakCause }).strict();

/** An owner's word on why a move into Rusak (the entity) broke. */
export const rusakCauseChangedPayload = z.object({ cause: zRusakCause }).strict();

export const zStockSource = z
  .object({ kind: z.enum(STOCK_SOURCE_KINDS), id: zUuidV7, label: z.string().min(1).max(60) })
  .strict();

/**
 * Parts that arrived, and the receipt or transfer that brought them. Broken parts come into Rusak
 * (`place`): refused by a supplier on a return that left from there, sent back to a Gudang, or
 * broken on a Kiriman. Everything else comes into stock.
 */
export const stockReceivedPayload = z
  .object({
    itemId: zUuidV7,
    qty: zQty,
    source: zStockSource,
    place: z.literal('rusak').optional(),
  })
  .strict();

const zSinkLabel = z.string().min(1).max(60);

/**
 * Where parts went. A transfer's names the store it went to: the receiving store pulls these
 * movements too, so what it may receive is what actually left the sender's stock.
 */
export const zStockSink = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('transfer'), id: zUuidV7, label: zSinkLabel, toStoreId: zUuidV7 })
    .strict(),
  z.object({ kind: z.literal('transfer_settlement'), id: zUuidV7, label: zSinkLabel }).strict(),
]);

/** Parts that left the store, and the transfer (or settlement) that took them. */
export const stockSentPayload = z
  .object({
    itemId: zUuidV7,
    qty: zQty,
    sink: zStockSink,
    /** Broken parts sent back to a Gudang leave Rusak; usable stock otherwise. */
    place: z.literal('rusak').optional(),
  })
  .strict();
/** Parts sent back to a supplier, from stock or Rusak, and the return that took them. */
export const stockReturnedPayload = z
  .object({
    itemId: zUuidV7,
    qty: zQty,
    place: z.enum(STOCK_PLACES),
    sink: z.object({ kind: z.enum(RETURN_SINK_KINDS), id: zUuidV7, label: zSinkLabel }).strict(),
  })
  .strict();

/** Titip jual pieces their supplier took back, from stock or Rusak, and the visit that took them. */
export const stockTakenBackPayload = z
  .object({
    itemId: zUuidV7,
    qty: zQty,
    place: z.enum(STOCK_PLACES),
    sink: z.object({ kind: z.enum(TAKE_BACK_SINK_KINDS), id: zUuidV7, label: zSinkLabel }).strict(),
  })
  .strict();

/** Pieces sold at the counter, and the sale (its number) that sold them. */
const zSaleSink = z
  .object({ kind: z.literal(SALE_SINK_KIND), id: zUuidV7, label: zSinkLabel })
  .strict();

export const itemSoldPayload = z
  .object({
    itemId: zUuidV7,
    qty: zQty,
    sink: zSaleSink,
  })
  .strict();

/**
 * Pieces of a cancelled or returned sale back, filed under the sale: into stock, or into Rusak when
 * they came back damaged (a cancel's never are).
 */
/** A warranty swap's pieces, filed under its claim (sales checks it). */
export const itemWarrantySwappedPayloadV1 = z
  .object({
    itemId: zUuidV7,
    qty: zQty,
    sink: z
      .object({ kind: z.literal(WARRANTY_SINK_KIND), id: zUuidV7, label: zSinkLabel })
      .strict(),
  })
  .strict();

/** v2: why the faulty pieces broke, since they land in Rusak. */
export const itemWarrantySwappedPayload = itemWarrantySwappedPayloadV1
  .extend({ cause: zRusakCause })
  .strict();

export const itemSaleReversedPayloadV1 = z
  .object({
    itemId: zUuidV7,
    qty: zQty,
    sink: zSaleSink,
    damaged: z.boolean().optional(),
  })
  .strict();

/** v2: pieces that came back damaged say why they broke, and only those do. */
export const itemSaleReversedPayload = itemSaleReversedPayloadV1
  .extend({ cause: zRusakCause.optional() })
  .strict()
  .refine((payload) => (payload.damaged === true) === (payload.cause !== undefined), {
    message: 'a cause with damaged pieces, and only then',
    path: ['cause'],
  });

/** As `itemSaleReversedPayload`, with the sale of the goods taken instead, which its unit shares. */
export const itemExchangedPayload = itemSaleReversedPayloadV1
  .extend({ cause: zRusakCause.optional(), exchangeTo: zUuidV7 })
  .strict()
  .refine((payload) => (payload.damaged === true) === (payload.cause !== undefined), {
    message: 'a cause with damaged pieces, and only then',
    path: ['cause'],
  });

/** A voided receipt's parts back out: as they came, from where they came into, filed under it. */
export const receiptReversedPayload = z
  .object({
    itemId: zUuidV7,
    qty: zQty,
    /** Only for parts that came into Rusak; usable stock otherwise. */
    place: z.literal('rusak').optional(),
    source: z
      .object({
        kind: z.enum(VOIDABLE_SOURCE_KINDS),
        id: zUuidV7,
        label: z.string().min(1).max(60),
      })
      .strict(),
  })
  .strict();

/** What a piece of a received movement cost to buy; the movement is the op's entity id. */
export const stockCostedPayloadV1 = z
  .object({ itemId: zUuidV7, unitCost: z.number().int().min(0).max(MAX_UNIT_COST) })
  .strict();

/**
 * Version 2: also what all its pieces cost, exactly, when a bill's ongkir does not split into whole
 * rupiah a piece (null: the price a piece times the pieces). The rule holds `unitCost` to it.
 */
export const stockCostedPayload = stockCostedPayloadV1
  .extend({ totalCost: z.number().int().min(0).nullable() })
  .strict();

/**
 * The op declarations. Rules that check a part's use, or where received parts came from, need the
 * targets the composition wires.
 */
export function inventoryOperations(
  outside: OutsidePartUseTargets,
  sources: StockSourceTargets,
  sinks: StockSinkTargets,
  consignors: ConsignorTarget,
): Readonly<Record<string, OperationDeclaration<InventoryDatabase>>> {
  const targets: PartUseTargets = { ...outside, [SHOP_WORK_USE_KIND]: shopWorkUseTarget };
  return {
    [INVENTORY_OP.categoryAdded]: {
      schemaVersion: 3,
      payload: categoryAddedPayload,
      payloadByVersion: { 1: categoryAddedPayloadV1, 2: categoryAddedPayloadV2 },
      scope: 'tenant',
      reversal: 'Taken off the list by inventory.category_edited with archived = true.',
      apply: categoryAddedApplier,
      rule: categoryAddedRule,
      permission: INVENTORY_PERMISSION.manageCategories,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_CATEGORY_ENTITY,
    },
    [INVENTORY_OP.categoryEdited]: {
      schemaVersion: 2,
      payload: categoryEditedPayload,
      payloadByVersion: { 1: categoryEditedPayloadV1 },
      scope: 'tenant',
      reversal: 'Reversed by another inventory.category_edited with the previous details.',
      apply: categoryEditedApplier,
      rule: categoryEditedRule,
      permission: INVENTORY_PERMISSION.manageCategories,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_CATEGORY_ENTITY,
      conflict: { key: 'inventory_category.details', severity: 'minor' },
    },
    [INVENTORY_OP.itemAdded]: {
      schemaVersion: 2,
      payload: itemAddedPayload,
      payloadByVersion: { 1: itemAddedPayloadV1 },
      scope: 'tenant',
      reversal: 'Taken off the list by inventory.item_edited with archived = true.',
      apply: itemAddedApplier,
      rule: itemAddedRule,
      permission: INVENTORY_PERMISSION.manageItems,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_ITEM_ENTITY,
    },
    [INVENTORY_OP.itemEdited]: {
      schemaVersion: 2,
      payload: itemEditedPayload,
      payloadByVersion: { 1: itemEditedPayloadV1 },
      scope: 'tenant',
      reversal: 'Reversed by another inventory.item_edited with the previous details.',
      apply: itemEditedApplier,
      rule: itemEditedRule,
      permission: INVENTORY_PERMISSION.manageItems,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_ITEM_ENTITY,
      conflict: { key: 'inventory_item.details', severity: 'minor' },
    },
    [INVENTORY_OP.stockCounted]: {
      schemaVersion: 1,
      payload: stockCountedPayload,
      reversal: 'Corrected by another count of the same part.',
      apply: stockCountedApplier,
      rule: stockCountedRule,
      permission: INVENTORY_PERMISSION.count,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
      audit: { fields: [{ field: 'stockCount', after: 'counted', before: { key: 'expected' } }] },
    },
    [INVENTORY_OP.itemTaken]: {
      schemaVersion: 2,
      payload: itemTakenPayload,
      payloadByVersion: { 1: itemTakenPayloadV1 },
      reversal: 'Reversed by inventory.item_put_back for the same use.',
      apply: itemTakenApplier,
      rule: itemTakenRule(targets),
      permission: INVENTORY_PERMISSION.useParts,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.itemPutBack]: {
      // v2: a damaged part names what was wrong; v1 could not, so none is taken again.
      // v3: and why it broke. v1 and v2 still fold, with no cause, so nothing of theirs is claimed;
      // none is taken again, so no part goes into Rusak without saying why.
      // v4: also off work (`shop_work`).
      schemaVersion: 4,
      payload: itemPutBackPayload,
      payloadByVersion: {
        1: itemPutBackPayloadV1,
        2: itemPutBackPayloadV2,
        3: itemPutBackPayloadV3,
      },
      minPushVersion: 3,
      reversal: 'Reversed by taking the part again with inventory.item_taken.',
      apply: itemPutBackApplier,
      rule: itemPutBackRule(targets),
      permission: INVENTORY_PERMISSION.useParts,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.stockReceived]: {
      schemaVersion: 1,
      // Comes into stock only beside the record it names, when that stands only with it.
      unit: { key: recordOfReceipt, role: 'part' },
      payload: stockReceivedPayload,
      reversal: 'Corrected by a count, or later by a return to the supplier.',
      apply: stockReceivedApplier,
      rule: stockReceivedRule({ ...sources, ...TRANSFER_STOCK_SOURCES }),
      permission: INVENTORY_PERMISSION.receive,
      // Staff see stock arrive; what it cost travels apart, to owners only.
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.stockSent]: {
      // v2: may name Rusak as its place, which a v1 app would read as usable stock.
      schemaVersion: 2,
      payloadByVersion: { 1: stockSentPayload },
      payload: stockSentPayload,
      otherStore: (payload) => {
        const { sink } = payload as z.infer<typeof stockSentPayload>;
        return sink.kind === 'transfer' ? sink.toStoreId : null;
      },
      reversal:
        'Brought back by inventory.stock_received from the transfer (a cancel or a settlement).',
      apply: stockSentApplier,
      rule: stockSentRule,
      permission: INVENTORY_PERMISSION.transfer,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.itemSold]: {
      schemaVersion: 1,
      // Leaves stock only beside its sale, charged and paid (core op-units.ts).
      unit: { key: saleOfPiece, role: 'part' },
      payload: itemSoldPayload,
      reversal: 'Brought back by a return of the sale (sales), never edited.',
      apply: itemSoldApplier,
      rule: itemSoldRule(sinks),
      permission: SALES_PERMISSION.sell,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
      places: SALE_PLACES,
    },
    [INVENTORY_OP.itemSaleReversed]: {
      schemaVersion: 2,
      payloadByVersion: { 1: itemSaleReversedPayloadV1 },
      // v1 could bring pieces back damaged without saying why: none is taken again.
      minPushVersion: 2,
      // Comes back only beside the cancel of the sale it names (core op-units.ts).
      unit: { key: saleOfPiece, role: 'part' },
      payload: itemSaleReversedPayload,
      reversal: 'Not reversible: the sale was cancelled. Selling the pieces again is a new sale.',
      apply: itemSaleReversedApplier,
      rule: itemSaleReversedRule(sinks),
      // With "Batalkan penjualan" or "Retur barang", which give the sale's money back.
      permission: MONEY_PERMISSION.refund,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
      places: SALE_PLACES,
    },
    [INVENTORY_OP.itemExchanged]: {
      schemaVersion: 1,
      // Comes back only with the whole exchange, the new goods sold and paid (core op-units.ts).
      unit: { key: exchangeOf, role: 'part' },
      payload: itemExchangedPayload,
      reversal: 'Not reversible: the pieces came back. Selling them again is a new sale.',
      apply: itemSaleReversedApplier,
      rule: itemSaleReversedRule(sinks),
      // No money leaves with it: whoever sells swaps goods.
      permission: SALES_PERMISSION.sell,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
      places: SALE_PLACES,
    },
    [INVENTORY_OP.itemWarrantySwapped]: {
      schemaVersion: 2,
      payloadByVersion: { 1: itemWarrantySwappedPayloadV1 },
      // v1 put faulty pieces into Rusak without saying why: none is taken again.
      minPushVersion: 2,
      // Moves only beside the claim it names (core op-units.ts).
      unit: { key: claimOfSwap, role: 'part' },
      payload: itemWarrantySwappedPayload,
      reversal: 'Not reversible: the customer has the new piece. An owner moves Rusak back.',
      apply: itemWarrantySwappedApplier,
      rule: itemWarrantySwappedRule(sinks),
      // No money moves; the faulty piece shows in Perlu dicek as Masuk Rusak.
      permission: SALES_PERMISSION.sell,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
      places: SALE_PLACES,
    },
    [INVENTORY_OP.movedToRusak]: {
      schemaVersion: 2,
      payload: stockDamagedPayload,
      payloadByVersion: { 1: stockMovedPayload },
      // v1 set parts aside without saying why: none is taken again.
      minPushVersion: 2,
      reversal: 'Reversed by inventory.rusak_restored, by an owner.',
      apply: movedToRusakApplier,
      rule: stockMovedRule,
      // Whoever counts the stock may set damaged parts aside; they stay in the store's count.
      permission: INVENTORY_PERMISSION.count,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.movedFromRusak]: {
      schemaVersion: 1,
      payload: stockMovedPayload,
      reversal: 'Reversed by inventory.stock_damaged.',
      apply: movedFromRusakApplier,
      rule: movedFromRusakRule,
      permission: INVENTORY_PERMISSION.restoreRusak,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.rusakCauseChanged]: {
      schemaVersion: 1,
      payload: rusakCauseChangedPayload,
      // An owner's decision from Perlu dicek, made for any of their stores.
      anyStore: true,
      reversal: 'Reversed by another inventory.rusak_cause_changed with the previous cause.',
      apply: rusakCauseChangedApplier,
      rule: rusakCauseChangedRule,
      // Whoever handled the part could call their own damage a supplier's fault: the owners decide.
      permission: INVENTORY_PERMISSION.restoreRusak,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.stockReturned]: {
      schemaVersion: 1,
      payload: stockReturnedPayload,
      reversal: 'Brought back by inventory.stock_received from the return (refused or replaced).',
      apply: stockReturnedApplier,
      rule: stockReturnedRule(sinks),
      // Who may send is the return's to say (purchasing returns/stock.ts): its buyers too.
      permission: INVENTORY_PERMISSION.read,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.stockTakenBack]: {
      schemaVersion: 1,
      // Leaves stock only beside the visit it names.
      unit: { key: saleOfPiece, role: 'part' },
      payload: stockTakenBackPayload,
      reversal: 'Brought back by receiving the pieces again as Titip jual.',
      apply: stockReturnedApplier,
      rule: stockTakenBackRule(sinks),
      // Whoever counts a supplier's goods in also hands back what did not sell.
      permission: INVENTORY_PERMISSION.receive,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    ...consignmentOperations(consignors),
    [INVENTORY_OP.receiptReversed]: {
      // v2: may name Rusak as its place, which a v1 app would read as usable stock.
      schemaVersion: 2,
      payloadByVersion: { 1: receiptReversedPayload },
      // Leaves stock only beside the void of the receipt it names (core op-units.ts).
      unit: { key: receiptOfReversal, role: 'part' },
      payload: receiptReversedPayload,
      reversal: 'Final: the parts are received again as a new delivery or arrival.',
      apply: receiptReversedApplier,
      rule: receiptReversedRule({ ...sources, ...TRANSFER_STOCK_SOURCES }),
      permission: INVENTORY_PERMISSION.voidReceipt,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MOVEMENT_ENTITY,
    },
    [INVENTORY_OP.minimumSet]: {
      schemaVersion: 1,
      payload: minimumSetPayload,
      reversal: 'Reversed by setting the previous minimum again, or none for the suggested one.',
      apply: minimumSetApplier,
      rule: minimumSetRule,
      permission: INVENTORY_PERMISSION.manageItems,
      read: INVENTORY_PERMISSION.read,
      entityType: INVENTORY_MINIMUM_ENTITY,
      audit: {
        fields: [
          { field: 'minimum', after: 'minimum', before: { previous: [INVENTORY_OP.minimumSet] } },
        ],
      },
    },
    ...REORDER_SETTING_OPERATIONS,
    ...TRANSFER_OPERATIONS,
    ...SHIPPING_PRICE_OPERATIONS,
    ...TRACKING_OPERATIONS,
    ...REQUEST_OPERATIONS,
    ...BARCODE_OPERATIONS,
    ...ITEM_PACK_OPERATIONS,
    ...OPNAME_OPERATIONS,
    [INVENTORY_OP.stockCosted]: {
      schemaVersion: 2,
      payload: stockCostedPayload,
      payloadByVersion: { 1: stockCostedPayloadV1 },
      reversal: 'Corrected by another inventory.stock_costed for the same movement.',
      apply: stockCostedApplier,
      rule: stockCostedRule(sources),
      // Whoever receives counts it in; the rule asks who may price it (buyers, or cost readers).
      permission: INVENTORY_PERMISSION.receive,
      read: INVENTORY_PERMISSION.readCost,
      // No conflict record: one would show a cost's change to people who may not read it.
      entityType: INVENTORY_COST_ENTITY,
    },
    [INVENTORY_OP.openingCostSet]: {
      schemaVersion: 1,
      payload: stockCostedPayloadV1,
      reversal: 'Corrected by another inventory.opening_cost_set for the same count.',
      // Kept beside a count's movement as a delivery's price is, so the average folds both alike.
      apply: stockCostedApplier,
      rule: openingCostSetRule,
      permission: INVENTORY_PERMISSION.readCost,
      read: INVENTORY_PERMISSION.readCost,
      entityType: INVENTORY_COST_ENTITY,
    },
  };
}
