// The `inventory` queries. Parts are read across the tenant; stock is always this store's, the sum
// of its movements. Every read is scoped to the runtime-minted tenant and store.
import { sql } from 'kysely';
import { z } from 'zod';

import {
  readStores,
  ReadNotHereError,
  type QueryContext,
  type QueryPage,
  type ReadonlyProjectionDb,
  searchIndexFor,
  shopSynonyms,
} from '@bolusi/core';
import { zMediaRef, type MediaRef } from '@bolusi/schemas';

import { ticketsWaitingForParts } from '../repair/awaited-part.js';
import { bookingsNeedingParts, type WaitingBooking } from '../repair/booking-part.js';
import { REPAIR_PERMISSION } from '../repair/constants.js';
import type { RepairDatabase } from '../repair/schema.js';
import { compactModel, modelLookupKeys } from '../shared/model-key.js';
import {
  MAX_FIELD_LABEL,
  parseFields,
  parseValues,
  valueKey,
  type CategoryField,
  type FieldValues,
} from './categories.js';
import { userNames } from '../shared/user-names.js';
import type { OPNAME_USE_KIND } from './constants.js';
import {
  INVENTORY_PERMISSION,
  PART_USE_KINDS,
  placeQty,
  RUSAK_CAUSES,
  type RusakCause,
  TAG_FACET,
  type MovementKind,
  type PartUseKind,
  type StockPlace,
  type OutsideStockSinkKind,
  type StockSinkKind,
  type StockSourceKind,
} from './constants.js';
import { costOnUse, openingCount, openingPriced } from './cost.js';
import { loadTransferStates, unanswered } from './transfers/state.js';
import type { InventoryDatabase } from './schema.js';
import { itemSearchSource } from './search.js';
import { costedItems } from './use-costs.js';
import { packOf, type ItemPack } from './item-pack.js';
import { cameBackReasons } from '../sales/came-back-reasons.js';
import type { SalesDatabase } from '../sales/schema.js';
import { slowItems, type SlowItem } from './slow-items.js';
import { stockByPart } from './stock-sql.js';
import { DAY_MS, REORDER_USE_DAYS } from './reorder.js';
import {
  reorderPlan,
  reorderSources,
  type ReorderRow,
  type ReorderSourcesView,
  type SourceArrival,
  gudangsOf,
  waitingPieces,
} from './reorder-plan.js';
import { transferSupplies, type ReorderSupplySource } from './reorder-supplies.js';

type Qctx = QueryContext<InventoryDatabase>;

// ── rows ─────────────────────────────────────────────────────────────────────────────────────

export interface ItemRow {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly categoryId: string | null;
  readonly fits: string | null;
  readonly archived: boolean;
  /** The product this item is one option of; null for an item on its own. */
  readonly productId: string | null;
  /** What this store has: the sum of its movements. Below zero when more was taken than counted. */
  readonly onHand: number;
  /** Damaged pieces the store keeps apart ("Rusak"): never usable stock. */
  readonly rusak: number;
  /** Jasa ("Pasang tempered glass", "Ongkir"): sold with no stock, so `onHand` means nothing. */
  readonly service: boolean;
  /** How the supplier sells it ("Dus" of 12), or null when it is bought by the piece. */
  readonly pack: ItemPack | null;
  /** Titip jual: the supplier whose goods it is, paid only as pieces are gone; null for the business's own. */
  readonly consignedBy: string | null;
}

export interface MovementRow {
  readonly id: string;
  readonly itemId: string;
  readonly kind: MovementKind;
  /** Signed change to `place` (and, for a move, the same off `fromPlace`). */
  readonly qty: number;
  readonly place: StockPlace;
  readonly fromPlace: StockPlace | null;
  readonly counted: number | null;
  /** What it was for (a part use) or where it came from (a stock source). */
  readonly useKind:
    | PartUseKind
    | StockSourceKind
    | StockSinkKind
    | OutsideStockSinkKind
    | typeof OPNAME_USE_KIND
    | null;
  readonly useId: string | null;
  readonly useLabel: string | null;
  /** The Kiriman an arrival or settlement belongs to (its own id is the arrival's or settlement's). */
  readonly transferId?: string | null | undefined;
  readonly note: string | null;
  /** A damaged part's photo (a put-back into Rusak); null otherwise. */
  readonly photo: MediaRef | null;
  /** Why the parts went into Rusak; null for any other movement, or a move never asked. */
  readonly rusakCause: RusakCause | null;
  readonly userId: string;
  readonly userName: string | null;
  readonly at: number;
}

/** A phone model a part fits. */
export interface ItemFitRow {
  readonly brand: string;
  readonly model: string;
}

export interface CategoryRow {
  readonly id: string;
  readonly name: string;
  readonly isPart: boolean;
  /** Jasa: its items are sold with no stock. Fixed once the category is made. */
  readonly service: boolean;
  readonly fields: readonly CategoryField[];
  readonly nameFormat: string;
  readonly archived: boolean;
}

/** What a category's items are, in words on its list; an archived one is that first. */
export const CATEGORY_KINDS = ['part', 'other', 'service', 'archived'] as const;
export type CategoryKind = (typeof CATEGORY_KINDS)[number];
export const categoryKind = (row: CategoryRow): CategoryKind =>
  row.archived ? 'archived' : row.isPart ? 'part' : row.service ? 'service' : 'other';

export interface ItemDetailRow extends ItemRow {
  readonly nameAuto: boolean;
  readonly barcode: string | null;
  /** Its category, archived or not; null when it has none. */
  readonly category: CategoryRow | null;
  readonly values: FieldValues;
  readonly tags: readonly string[];
  /** The phone models it fits, in the order picked. */
  readonly models: readonly ItemFitRow[];
  /** Newest first, at most as many as asked. */
  readonly movements: readonly MovementRow[];
}

/**
 * An item's details as `editItem` takes them, so an edit of one thing (archiving it) sends the rest
 * unchanged: a detail left out would be cleared.
 */
export function itemDetails(part: ItemDetailRow) {
  return {
    name: part.nameAuto ? '' : part.name,
    nameAuto: part.nameAuto,
    code: part.code,
    barcode: part.barcode,
    categoryId: part.categoryId,
    values: Object.fromEntries(Object.entries(part.values).map(([id, v]) => [id, [...v]])),
    tags: [...part.tags],
    fits: part.models.map((fit) => ({ ...fit })),
  };
}

/** One part a use has drawn on. */
export interface UsedPartRow {
  readonly itemId: string;
  readonly name: string;
  readonly code: string | null;
  /** Taken minus put back: what is still on the use. */
  readonly out: number;
  /** What this store has now, for the take step's "Stok: 3". */
  readonly onHand: number;
}

export interface PartsForUseRow {
  readonly parts: readonly UsedPartRow[];
  /** Every take and put-back on the use, newest first. */
  readonly movements: readonly MovementRow[];
}

export const MOVEMENTS_SHOWN = 100;

/** The most fuzzy hits one search reads, however many the filter drops. */
const MAX_SEARCH_WINDOW = 2000;

// ── shared pieces ──────────────────────────────────────────────────────────────────────────────

/** 1 when item `p` is in a Jasa category, else 0. */
function serviceOf(qctx: Qctx) {
  return sql<number>`coalesce((${qctx.db
    .selectFrom('inventoryCategories as sc')
    .select('sc.service')
    .where('sc.id', '=', sql.ref<string>('p.categoryId'))}), 0)`;
}

/**
 * Parts with this store's stock and its Rusak; `partIds` narrows the sums to those parts. With
 * `'later'` the stock is left empty for `withStockOf` to read for just the rows the query keeps: a
 * whole store's stock is a sum over every movement it ever made, and the database cannot narrow it
 * to the parts the outer query picks.
 */
function partsWithStock(qctx: Qctx, partIds?: readonly string[] | 'later') {
  const sums = partIds === 'later' ? 'none' : partIds;
  let query = qctx.db
    .selectFrom('inventoryItems as p')
    .leftJoin(stockByPart(qctx, 'stock', sums).as('s'), 's.itemId', 'p.id')
    .leftJoin(stockByPart(qctx, 'rusak', sums).as('r'), 'r.itemId', 'p.id')
    .select([
      'p.id',
      'p.name',
      'p.code',
      'p.categoryId',
      'p.fits',
      'p.archived',
      'p.productId',
      'p.packName',
      'p.packSize',
      'p.consignmentSupplierId',
      's.onHand',
      'r.onHand as rusak',
      serviceOf(qctx).as('service'),
    ])
    .where('p.tenantId', '=', qctx.tenantId);

  if (partIds !== undefined && partIds !== 'later') query = query.where('p.id', 'in', partIds);
  return query;
}

type RawPart = Awaited<ReturnType<ReturnType<typeof partsWithStock>['execute']>>[number];

/** Rows read with `partsWithStock(qctx, 'later')`, with their stock and Rusak filled in. */
async function withStockOf<Row extends RawPart>(qctx: Qctx, rows: readonly Row[]): Promise<Row[]> {
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.map((row) => row.id))];
  const onHand = async (place: StockPlace) =>
    new Map((await stockByPart(qctx, place, ids).execute()).map((row) => [row.itemId, row.onHand]));
  const stock = await onHand('stock');
  const rusak = await onHand('rusak');
  return rows.map((row) => ({
    ...row,
    onHand: stock.get(row.id) ?? null,
    rusak: rusak.get(row.id) ?? null,
  }));
}

function toPart(row: RawPart): ItemRow {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    categoryId: row.categoryId,
    fits: row.fits,
    archived: Number(row.archived) === 1,
    productId: row.productId,
    onHand: Number(row.onHand ?? 0),
    rusak: Number(row.rusak ?? 0),
    service: Number(row.service) === 1,
    pack: packOf(row),
    consignedBy: row.consignmentSupplierId,
  };
}

/** A stored photo ref, or null when there is none or it no longer reads as one. */
function photoOf(json: string | null | undefined): MediaRef | null {
  if (typeof json !== 'string') return null;
  try {
    const parsed = zMediaRef.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** A stored cause, or null when there is none. */
export function causeOf(value: string | null | undefined): RusakCause | null {
  return (RUSAK_CAUSES as readonly string[]).includes(value ?? '') ? (value as RusakCause) : null;
}

/** The Kiriman each arrival or settlement movement belongs to, by the arrival's or settlement's id. */
async function transfersOf(
  qctx: Qctx,
  rows: readonly InventoryDatabase['inventoryMovements'][],
): Promise<ReadonlyMap<string, string>> {
  const ids = (kind: string): string[] => [
    ...new Set(
      rows.flatMap((row) => (row.useKind === kind && row.useId !== null ? [row.useId] : [])),
    ),
  ];
  const arrivals = ids('transfer_arrival');
  const settlements = ids('transfer_settlement');
  const found = [
    ...(arrivals.length === 0
      ? []
      : await qctx.db
          .selectFrom('inventoryTransferArrivals')
          .select(['id', 'transferId'])
          .where('tenantId', '=', qctx.tenantId)
          .where('id', 'in', arrivals)
          .execute()),
    ...(settlements.length === 0
      ? []
      : await qctx.db
          .selectFrom('inventoryTransferSettlements')
          .select(['id', 'transferId'])
          .where('tenantId', '=', qctx.tenantId)
          .where('id', 'in', settlements)
          .execute()),
  ];
  return new Map(found.map((row) => [row.id, row.transferId]));
}

async function toMovements(
  qctx: Qctx,
  rows: readonly InventoryDatabase['inventoryMovements'][],
): Promise<MovementRow[]> {
  const names = await userNames(
    qctx.db,
    rows.map((row) => row.userId),
  );
  const transfers = await transfersOf(qctx, rows);
  const reasons = await cameBackReasons(qctx as unknown as QueryContext<never>, rows);
  return rows.map((row) => ({
    id: row.id,
    itemId: row.itemId,
    kind: row.kind as MovementKind,
    qty: Number(row.qty),
    place: row.place as StockPlace,
    fromPlace: row.fromPlace as StockPlace | null,
    counted: row.counted === null ? null : Number(row.counted),
    useKind: row.useKind as MovementRow['useKind'],
    useId: row.useId,
    useLabel: row.useLabel,
    transferId: row.useId === null ? null : (transfers.get(row.useId) ?? null),
    note: row.note ?? reasons.get(row.id) ?? null,
    photo: photoOf(row.photoJson),
    rusakCause: causeOf(row.rusakCause),
    userId: row.userId,
    userName: names.get(row.userId) ?? null,
    at: Number(row.at),
  }));
}

function categories(qctx: Qctx) {
  return qctx.db
    .selectFrom('inventoryCategories')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId);
}

function toCategory(row: InventoryDatabase['inventoryCategories']): CategoryRow {
  return {
    id: row.id,
    name: row.name,
    isPart: Number(row.isPart) === 1,
    service: Number(row.service) === 1,
    fields: parseFields(row.fields),
    nameFormat: row.nameFormat,
    archived: Number(row.archived) === 1,
  };
}

function storeMovements(qctx: Qctx) {
  return qctx.db
    .selectFrom('inventoryMovements')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId);
}

// ── supplier-fault Rusak ───────────────────────────────────────────────────────────────────────

/** What purchasing's claims are worked out from, for one part with supplier-fault pieces in Rusak. */
export interface SupplierFaultStock {
  readonly item: ItemRow;
  /** Every move into Rusak whose cause is the supplier's, with its proof. */
  readonly lots: readonly MovementRow[];
  /**
   * Every movement that changed what Rusak holds of the part, by how much (`qty`, negative out):
   * a supplier-fault `lot`, a `return` to a supplier, or any `other` (store damage, refused pieces
   * back, a count, a move back to stock).
   */
  readonly moves: readonly {
    readonly id: string;
    readonly at: number;
    readonly qty: number;
    readonly kind: 'lot' | 'return' | 'other';
  }[];
  /** The part's deliveries from suppliers at this store, by the receipt that brought them. */
  readonly deliveries: readonly { readonly receiptId: string; readonly at: number }[];
  /**
   * Its deliveries from suppliers at the stores that sent it here by Kiriman, where this reader
   * holds them: who to claim from when the part was never delivered to this store itself.
   */
  readonly elsewhere: readonly { readonly receiptId: string; readonly at: number }[];
}

type MovementRecord = InventoryDatabase['inventoryMovements'];

const isDelivery = (row: MovementRecord) =>
  row.kind === 'received' && row.useKind === 'purchase_receipt' && row.useId !== null;

/** The stores that sent each part here, from the Kiriman arrivals among `rows`. */
async function sendersOf(
  qctx: Qctx,
  rows: readonly MovementRecord[],
): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const arrivals = rows.filter(
    (row) => row.kind === 'received' && row.useKind === 'transfer_arrival' && row.useId !== null,
  );
  if (arrivals.length === 0) return new Map();
  const sent = await qctx.db
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .select(['a.id', 't.storeId'])
    .where('a.tenantId', '=', qctx.tenantId)
    .where('a.voidedAt', 'is', null)
    .where('a.id', 'in', [...new Set(arrivals.map((row) => row.useId!))])
    .execute();
  const storeOfArrival = new Map(sent.map((row) => [row.id, row.storeId]));
  const senders = new Map<string, Set<string>>();
  for (const row of arrivals) {
    const storeId = storeOfArrival.get(row.useId!);
    if (storeId === undefined) continue;
    senders.set(row.itemId, (senders.get(row.itemId) ?? new Set()).add(storeId));
  }
  return senders;
}

/**
 * This store's own parts that ever went into Rusak as a supplier's fault, each with what its claims are
 * worked out from. A read for purchasing's claim queries, which hold the suppliers and receipts.
 */
export async function supplierFaultStock(qctx: Qctx): Promise<readonly SupplierFaultStock[]> {
  const lots = await storeMovements(qctx)
    .where('place', '=', 'rusak')
    .where('rusakCause', '=', 'supplier' satisfies RusakCause)
    .where('qty', '>', 0)
    .orderBy('at')
    .orderBy('id')
    .execute();
  const itemIds = [...new Set(lots.map((row) => row.itemId))];
  if (itemIds.length === 0) return [];
  const [items, moved, named] = await Promise.all([
    // Titip jual is the supplier's own: it goes back with "Ambil kembali", never on a return.
    partsWithStock(qctx, itemIds).where('p.consignmentSupplierId', 'is', null).execute(),
    storeMovements(qctx)
      .where('itemId', 'in', itemIds)
      .where((eb) =>
        eb.or([
          eb('place', '=', 'rusak'),
          eb('fromPlace', '=', 'rusak'),
          eb.and([
            eb('kind', '=', 'received'),
            eb('useKind', 'in', ['purchase_receipt', 'transfer_arrival']),
          ]),
        ]),
      )
      .execute(),
    toMovements(qctx, lots),
  ]);
  const senders = await sendersOf(qctx, moved);
  const senderIds = [...new Set([...senders.values()].flatMap((stores) => [...stores]))];
  const elsewhere =
    senderIds.length === 0
      ? []
      : await qctx.db
          .selectFrom('inventoryMovements')
          .selectAll()
          .where('tenantId', '=', qctx.tenantId)
          .where('storeId', 'in', senderIds)
          .where('itemId', 'in', [...senders.keys()])
          .where('kind', '=', 'received')
          .where('useKind', '=', 'purchase_receipt')
          .execute();
  const lotIds = new Set(lots.map((row) => row.id));
  const delivery = (row: MovementRecord) => ({ receiptId: row.useId!, at: Number(row.at) });
  // Pieces a supplier was wrongly said to refuse never came back to Rusak, and those of a cancelled
  // Kiriman never left it.
  const undone = new Set(
    moved.flatMap((row) =>
      row.kind === 'reversed' || (row.kind === 'received' && row.useKind === 'transfer_cancel')
        ? [row.useId]
        : [],
    ),
  );
  // Those of a cancelled return never left it either: both its moves name the return's number.
  const cancelled = new Set(
    moved.flatMap((row) =>
      row.kind === 'received' && row.useKind === 'return_cancelled' ? [row.useLabel] : [],
    ),
  );
  const neverLeft = (row: MovementRecord): boolean =>
    (row.useId !== null && undone.has(row.useId)) ||
    ((row.useKind === 'supplier_return' || row.useKind === 'return_cancelled') &&
      cancelled.has(row.useLabel));
  return items.map(toPart).map((item) => {
    const own = moved.filter((row) => row.itemId === item.id);
    return {
      item,
      lots: named.filter((row) => row.itemId === item.id),
      moves: own.flatMap((row) => {
        const qty = placeQty({ ...row, qty: Number(row.qty) }, 'rusak');
        if (qty === 0 || neverLeft(row)) return [];
        const kind = lotIds.has(row.id)
          ? ('lot' as const)
          : row.kind === 'sent' && row.useKind === 'supplier_return'
            ? ('return' as const)
            : ('other' as const);
        return [{ id: row.id, at: Number(row.at), qty, kind }];
      }),
      deliveries: own.filter(isDelivery).map(delivery),
      elsewhere: elsewhere
        .filter(
          (row) =>
            row.itemId === item.id &&
            isDelivery(row) &&
            senders.get(item.id)?.has(row.storeId) === true,
        )
        .map(delivery),
    };
  });
}

// ── listItems ──────────────────────────────────────────────────────────────────────────────────

/**
 * `active`: on the list; `low`: "Perlu dipesan", to order now (`now` needed); `belowZero`: more
 * taken than the store had, for the owner to sort out; `outOfStock`: none here (below zero
 * included); `archived`: taken off the list; `slow`: on the shelf and not moved for `SLOW_DAYS`
 * (slow-items.ts, `now` needed); `notOrdered`: set to "Jangan dipesan lagi" at this store;
 * `unpriced`: no Umum price here, so Jual cannot sell it.
 */
export const PART_FILTERS = [
  'active',
  'low',
  'belowZero',
  'outOfStock',
  'archived',
  'slow',
  'notOrdered',
  'unpriced',
] as const;
export type PartFilter = (typeof PART_FILTERS)[number];

/** `owner` 'own' means the business's own goods, not a supplier's Titip jual. */
export const OWN_GOODS = 'own' as const;
/** `owner` 'consigned' means any supplier's Titip jual. */
export const CONSIGNED_GOODS = 'consigned' as const;

/** `categoryId` 'none' means items filed under no category. */
export const NO_CATEGORY = 'none' as const;

const zFacetValues = z.array(z.string().trim().min(1).max(60)).max(50);

/** The orders a parts table can ask for; without one, by name (or by best match when searching). */
export const ITEM_SORTS = ['name.asc', 'name.desc', 'stock.asc', 'stock.desc'] as const;
export type ItemSort = (typeof ITEM_SORTS)[number];

const itemsNarrowing = z
  .object({
    text: z.string().trim().max(200).default(''),
    filter: z.enum(PART_FILTERS).default('active'),
    categoryId: z.string().min(1).nullable().default(null),
    /** Every tag listed (all of them, not any). */
    tags: zFacetValues.default([]),
    /** By field id: any of the values listed, for every field listed. */
    values: z.record(z.string().min(1).max(40), zFacetValues).default({}),
    /** Only spareparts: items in a sparepart category, or in none (the take step). */
    partsOnly: z.boolean().default(false),
    /** Only items that keep stock, leaving Jasa out (Kiriman, Belanja, labels). */
    stockOnly: z.boolean().default(false),
    /** Only items with pieces in Rusak here (broken parts going back to a Gudang). */
    inRusak: z.boolean().default(false),
    /**
     * Whose goods: `own` for the business's (what an order or a bill may list), `consigned` for any
     * supplier's Titip jual, or a supplier's id for that supplier's. Null lists both.
     */
    owner: z.string().min(1).nullable().default(null),
    /** The clock "Perlu dipesan" and the slow view count back from. */
    now: z.number().int().nonnegative().nullable().default(null),
  })
  .strict();

/** The views that count days back from `now`. */
const CLOCKED_FILTERS: ReadonlySet<PartFilter> = new Set(['low', 'slow']);

const lowNeedsNow = {
  check: (input: { filter: PartFilter; now: number | null }) =>
    !CLOCKED_FILTERS.has(input.filter) || input.now !== null,
  message: 'the low and slow filters need now',
};

export const listItemsInput = itemsNarrowing
  .extend({
    sort: z.enum(ITEM_SORTS).nullable().default(null),
    limit: z.number().int().min(1).max(200).default(50),
    offset: z.number().int().min(0).default(0),
    /**
     * With nothing typed and no sort asked: what sold most in the `REORDER_USE_DAYS` before this
     * time first, the rest by name. Null lists by name alone.
     */
    bestSellersAt: z.number().int().nonnegative().nullable().default(null),
  })
  .strict()
  .refine(lowNeedsNow.check, { message: lowNeedsNow.message });
export type ListPartsInput = z.input<typeof listItemsInput>;
export const countItemsInput = itemsNarrowing.refine(lowNeedsNow.check, {
  message: lowNeedsNow.message,
});

type ItemQuery = ReturnType<typeof partsWithStock>;

/** Narrow to items filed under one of `values` for `facet`. Values match whatever their case. */
function withFacet(query: ItemQuery, qctx: Qctx, facet: string, values: readonly string[]) {
  const keys = [...new Set(values.map(valueKey))].filter((key) => key !== '');
  if (keys.length === 0) return query;
  return query.where(({ exists, selectFrom }) =>
    exists(
      selectFrom('inventoryItemFacets as f')
        .select('f.itemId')
        .whereRef('f.itemId', '=', 'p.id')
        .where('f.tenantId', '=', qctx.tenantId)
        .where('f.facet', '=', facet)
        .where('f.valueKey', 'in', keys),
    ),
  );
}

/** Spareparts: items in a sparepart category, or in none. Accessories and goods are for the POS. */
function onlyParts(query: ItemQuery): ItemQuery {
  return query.where(({ or, eb, exists, selectFrom }) =>
    or([
      eb('p.categoryId', 'is', null),
      exists(
        selectFrom('inventoryCategories as c')
          .select('c.id')
          .whereRef('c.id', '=', 'p.categoryId')
          .where('c.isPart', '=', 1),
      ),
    ]),
  );
}

/** This store's stock of each of `itemIds` now, for another module's screen (a sale's cart). */
export async function stockHere<DB>(
  qctx: QueryContext<DB>,
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (itemIds.length === 0) return new Map();
  const rows = await stockByPart(qctx as unknown as Qctx, 'stock', itemIds).execute();
  return new Map(rows.map((row) => [row.itemId, Number(row.onHand)]));
}

/** This store's stock of every item it ever held, for a reseller's order page (sales/order-page.ts). */
export async function stockAllHere<DB>(
  qctx: QueryContext<DB>,
): Promise<ReadonlyMap<string, number>> {
  const rows = await stockByPart(qctx as unknown as Qctx, 'stock').execute();
  return new Map(rows.map((row) => [row.itemId, Number(row.onHand)]));
}

/** This store's usable stock and Rusak of each of `itemIds` now, for another module's screen. */
export async function heldHere<DB>(
  qctx: QueryContext<DB>,
  itemIds: readonly string[],
): Promise<ReadonlyMap<string, { readonly onHand: number; readonly rusak: number }>> {
  if (itemIds.length === 0) return new Map();
  const [stock, rusak] = await Promise.all([
    stockByPart(qctx as unknown as Qctx, 'stock', itemIds).execute(),
    stockByPart(qctx as unknown as Qctx, 'rusak', itemIds).execute(),
  ]);
  const damaged = new Map(rusak.map((row) => [row.itemId, Number(row.onHand)]));
  const held = new Map(
    stock.map((row) => [
      row.itemId,
      { onHand: Number(row.onHand), rusak: damaged.get(row.itemId) ?? 0 },
    ]),
  );
  return held;
}

/**
 * What is on its way to this store, by part: sent to it on Kiriman still in transit, less what
 * already arrived or was settled. It counts against Perlu dipesan: the part is coming.
 */
export async function onTheWay(qctx: Qctx): Promise<ReadonlyMap<string, number>> {
  const heads = await qctx.db
    .selectFrom('inventoryTransfers')
    .select('id')
    .where('tenantId', '=', qctx.tenantId)
    .where('toStoreId', '=', qctx.storeId)
    .execute();
  const states = await loadTransferStates(
    qctx.db,
    qctx.tenantId,
    heads.map((row) => row.id),
  );
  const out = new Map<string, number>();
  for (const state of states.values()) {
    if (state.stage !== 'sent' && state.stage !== 'partial') continue;
    // Broken parts sent back to a Gudang never count as coming, nor pieces that arrived broken.
    if (state.place === 'rusak') continue;
    for (const line of state.lines) {
      const coming = unanswered(line);
      if (coming > 0) out.set(line.itemId, (out.get(line.itemId) ?? 0) + coming);
    }
  }
  return out;
}

/**
 * The narrowing's query. For "Perlu dipesan" (the low filter), this store's reorder plan is read
 * first: the parts it says to order, with how many days each lasts, for the default order. For the
 * slow view, the store's slow items (slow-items.ts), longest still first.
 */
async function filteredFor(
  qctx: Qctx,
  input: z.output<typeof itemsNarrowing>,
  supplies: ReorderSupplies,
  sumStock: boolean,
): Promise<{ readonly query: ItemQuery; readonly rank: ReadonlyMap<string, number> | null }> {
  const sum = sumStock || STOCK_FILTERS.has(input.filter);
  if (input.now === null || !CLOCKED_FILTERS.has(input.filter)) {
    return { query: filtered(qctx, input, null, sum), rank: null };
  }
  if (input.filter === 'slow') {
    const slow = await slowHere(qctx, input.now);
    // Never moved first, then the longest still: the same "lasts" order as Perlu dipesan.
    const still = new Map([...slow].map(([id, row]) => [id, row.lastMovedAt ?? 0]));
    return { query: filtered(qctx, input, still, sum), rank: still };
  }
  const plan = await planHere(qctx, supplies, input.now);
  const needed = new Map<string, number>();
  for (const row of plan.values()) {
    if (row.needed) needed.set(row.itemId, row.daysLeft ?? NEVER_RUNS_OUT);
  }
  return { query: filtered(qctx, input, needed, sum), rank: needed };
}

/** Days left of a part that does not move, to order it last. */
const NEVER_RUNS_OUT = 1_000_000;

/** How many of the best sellers lead the list; past them the order says little. */
const BEST_SELLERS_MAX = 100;

/** This store's best sellers over the counter before `at`, most sold first. */
async function bestSellers(qctx: Qctx, at: number): Promise<ReadonlyMap<string, number>> {
  const rows = await qctx.db
    .selectFrom('inventoryMovements')
    .select('itemId')
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .where('kind', '=', 'sold')
    .where('at', '>=', at - REORDER_USE_DAYS * DAY_MS)
    .where('at', '<', at)
    .groupBy('itemId')
    // Sold less what came back: a sale's pieces leave stock, a return's come in.
    .having(sql<number>`sum(qty)`, '<', 0)
    .orderBy(sql`sum(qty)`)
    .orderBy('itemId')
    .limit(BEST_SELLERS_MAX)
    .execute();
  return new Map(rows.map((row, place) => [row.itemId, place]));
}

/** Ids as literals in SQL (they are uuids): a list of any length, past SQLite's bound values. */
function idList(ids: Iterable<string>) {
  return sql.join([...ids].map((id) => sql.lit(id)));
}

/** The row's part (`p`) ranked by `rank` in SQL (days left, or when it last moved), low first. */
function rankOf(rank: ReadonlyMap<string, number>) {
  const cases = [...rank].map(
    ([itemId, days]) => sql`when ${sql.lit(itemId)} then ${sql.lit(days)}`,
  );
  return sql<number>`(case ${sql.ref('p.id')} ${sql.join(cases, sql` `)} else ${sql.lit(NEVER_RUNS_OUT)} end)`;
}

/**
 * The filters that judge a part by its own stock, so need every part's stock summed first. Perlu
 * dipesan narrows by the reorder plan's ids, so its rows' stock is read after, by `withStockOf`.
 */
const STOCK_FILTERS: ReadonlySet<PartFilter> = new Set(['belowZero', 'outOfStock']);

function filtered(
  qctx: Qctx,
  input: z.output<typeof itemsNarrowing>,
  needed: ReadonlyMap<string, number> | null,
  sumStock: boolean,
): ItemQuery {
  let query = partsWithStock(qctx, sumStock ? undefined : 'later');
  // Below zero is wrong whether or not the part is still on the list: a phone that had not heard may
  // have sold one off it.
  if (input.filter !== 'belowZero') {
    query = query.where('p.archived', '=', input.filter === 'archived' ? 1 : 0);
  }
  // A part never moved here has no stock row, so it is never below zero.
  if (input.filter === 'belowZero') query = query.where('s.onHand', '<', 0);
  if (CLOCKED_FILTERS.has(input.filter)) {
    query =
      needed === null || needed.size === 0
        ? query.where(sql<boolean>`1 = 0`)
        : query.where(sql<boolean>`${sql.ref('p.id')} in (${idList(needed.keys())})`);
  }
  if (input.filter === 'outOfStock') {
    query = query.where((eb) => eb.or([eb('s.onHand', 'is', null), eb('s.onHand', '<=', 0)]));
  }
  if (input.filter === 'notOrdered') {
    query = query.where(({ exists, selectFrom }) =>
      exists(
        selectFrom('inventoryMinimums as m')
          .select('m.itemId')
          .whereRef('m.itemId', '=', 'p.id')
          .where('m.tenantId', '=', qctx.tenantId)
          .where('m.storeId', '=', qctx.storeId)
          .where('m.minimum', '=', 0),
      ),
    );
  }
  if (input.filter === 'unpriced') {
    // As sales/pricing.ts: its own price or its product's, here or on the business's list.
    const sales = qctx.db as unknown as ReadonlyProjectionDb<SalesDatabase>;
    const onList = sales
      .selectFrom('salesPrices')
      .select('itemId')
      .where('tenantId', '=', qctx.tenantId)
      .where('categoryId', '=', qctx.tenantId);
    const here = sales
      .selectFrom('salesStorePrices')
      .select('itemId')
      .where('tenantId', '=', qctx.tenantId)
      .where('storeId', '=', qctx.storeId ?? '')
      .where('categoryId', '=', qctx.tenantId);
    query = query.where((eb) =>
      eb.and(
        [onList, here].flatMap((priced) => [
          eb('p.id', 'not in', priced),
          eb(eb.fn.coalesce('p.productId', 'p.id'), 'not in', priced),
        ]),
      ),
    );
  }
  if (input.categoryId === NO_CATEGORY) query = query.where('p.categoryId', 'is', null);
  else if (input.categoryId !== null) query = query.where('p.categoryId', '=', input.categoryId);
  if (input.partsOnly) query = onlyParts(query);
  if (input.owner === OWN_GOODS) query = query.where('p.consignmentSupplierId', 'is', null);
  else if (input.owner === CONSIGNED_GOODS) {
    query = query.where('p.consignmentSupplierId', 'is not', null);
  } else if (input.owner !== null) {
    query = query.where('p.consignmentSupplierId', '=', input.owner);
  }
  if (input.inRusak) {
    query = query.where('p.id', 'in', (eb) =>
      eb
        .selectFrom(stockByPart(qctx, 'rusak').as('d'))
        .select('d.itemId')
        .where('d.onHand', '>', 0),
    );
  }
  // Jasa never runs low, out or below zero: it keeps no stock.
  if (
    input.stockOnly ||
    input.filter === 'low' ||
    input.filter === 'notOrdered' ||
    input.filter === 'outOfStock' ||
    input.filter === 'belowZero'
  ) {
    query = query.where(serviceOf(qctx), '=', 0);
  }
  for (const tag of input.tags) query = withFacet(query, qctx, TAG_FACET, [tag]);
  for (const [fieldId, values] of Object.entries(input.values)) {
    query = withFacet(query, qctx, fieldId, values);
  }
  return query;
}

/** Sorts parts in memory the way `ITEM_SORTS` orders them in the query. */
function sortParts(rows: readonly ItemRow[], sort: ItemSort): ItemRow[] {
  const [column, direction] = sort.split('.') as ['name' | 'stock', 'asc' | 'desc'];
  const sign = direction === 'desc' ? -1 : 1;
  return [...rows].sort(
    (a, b) =>
      sign *
      (column === 'name'
        ? a.name.localeCompare(b.name, 'id', { sensitivity: 'base', numeric: true })
        : a.onHand - b.onHand),
  );
}

/**
 * Every part matching `text` that the filters keep, best match first. Ranked by the shared fuzzy
 * index; the filters then narrow the hits it ranked. Hits they drop leave gaps, so the window widens
 * until it holds `wanted` (or everything, for a count).
 */
async function rankedParts(
  qctx: Qctx,
  input: z.output<typeof itemsNarrowing>,
  wanted: number,
  supplies: ReorderSupplies,
): Promise<ItemRow[]> {
  const index = await searchIndexFor(qctx, itemSearchSource);
  const synonyms = await shopSynonyms(qctx);
  const { query } = await filteredFor(qctx, input, supplies, false);
  const summed = STOCK_FILTERS.has(input.filter);
  let window = Math.min(wanted, MAX_SEARCH_WINDOW);
  for (;;) {
    const ids = index.search(input.text, window, synonyms).map((hit) => hit.id);
    if (ids.length === 0) return [];
    const rows = await query.where('p.id', 'in', ids).execute();
    const found = new Map(
      (summed ? rows : await withStockOf(qctx, rows)).map((row) => [row.id, toPart(row)]),
    );
    const ranked = ids.map((id) => found.get(id)).filter((row) => row !== undefined);
    if (ranked.length >= wanted || ids.length < window || window >= MAX_SEARCH_WINDOW) {
      return ranked;
    }
    window = Math.min(window * 4, MAX_SEARCH_WINDOW);
  }
}

/**
 * A page of parts: by name (or `sort`), or by fuzzy match when `text` is given (best match first,
 * or sorted by `sort` among the matches). `nextCursor` is the next offset while more remain.
 */
export async function listItemsHandler(
  input: z.output<typeof listItemsInput>,
  qctx: Qctx,
  supplies: ReorderSupplies = [],
): Promise<QueryPage<ItemRow>> {
  if (input.text !== '') {
    // A sorted search needs every match before it can say which come first.
    const ranked = await rankedParts(
      qctx,
      input,
      input.sort === null ? input.offset + input.limit + 1 : MAX_SEARCH_WINDOW,
      supplies,
    );
    const ordered = input.sort === null ? ranked : sortParts(ranked, input.sort);
    const page = ordered.slice(input.offset, input.offset + input.limit);
    const more = ordered.length > input.offset + input.limit;
    return { rows: page, nextCursor: more ? String(input.offset + input.limit) : null };
  }

  const [column, direction] = (input.sort ?? 'name.asc').split('.') as [
    'name' | 'stock',
    'asc' | 'desc',
  ];
  const byStock = column === 'stock';
  const { query, rank: filterRank } = await filteredFor(qctx, input, supplies, byStock);
  const rank =
    filterRank ??
    (input.bestSellersAt === null ? null : await bestSellers(qctx, input.bestSellersAt));
  // "Perlu dipesan" lists what runs out first at the top, the slow view what sat longest and Jual
  // what sells most, unless asked for another order.
  const ordered =
    rank !== null && rank.size > 0 && input.sort === null ? query.orderBy(rankOf(rank)) : query;
  const rows = await ordered
    .orderBy(
      column === 'name' ? sql`lower(p.name)` : sql`coalesce(${sql.ref('s.onHand')}, 0)`,
      direction,
    )
    .orderBy('p.id')
    .limit(input.limit + 1)
    .offset(input.offset)
    .execute();
  const more = rows.length > input.limit;
  const page = rows.slice(0, input.limit);
  const summed = byStock || STOCK_FILTERS.has(input.filter);
  return {
    rows: (summed ? page : await withStockOf(qctx, page)).map(toPart),
    nextCursor: more ? String(input.offset + input.limit) : null,
  };
}

/** `listItems`, reading supplies from every source wired in (reorder-supplies.ts). */
export function listItemsQuery(supplies: ReorderSupplies) {
  return {
    name: 'listItems',
    permission: INVENTORY_PERMISSION.read,
    input: listItemsInput,
    handler: (input: z.output<typeof listItemsInput>, qctx: Qctx) =>
      listItemsHandler(input, qctx, supplies),
  } as const;
}

// ── countItems ─────────────────────────────────────────────────────────────────────────────────

/** How many parts `listItems` lists for the same search and filters, across every page. */
export async function countItemsHandler(
  input: z.output<typeof countItemsInput>,
  qctx: Qctx,
  supplies: ReorderSupplies = [],
): Promise<QueryPage<{ readonly count: number }>> {
  if (input.text !== '') {
    const ranked = await rankedParts(qctx, input, MAX_SEARCH_WINDOW, supplies);
    return { rows: [{ count: ranked.length }], nextCursor: null };
  }
  const row = await qctx.db
    .selectFrom((await filteredFor(qctx, input, supplies, false)).query.as('f'))
    .select((eb) => eb.fn.countAll<number | string>().as('count'))
    .executeTakeFirst();
  return { rows: [{ count: Number(row?.count ?? 0) }], nextCursor: null };
}

export function countItemsQuery(supplies: ReorderSupplies) {
  return {
    name: 'countItems',
    permission: INVENTORY_PERMISSION.read,
    input: countItemsInput,
    handler: (input: z.output<typeof countItemsInput>, qctx: Qctx) =>
      countItemsHandler(input, qctx, supplies),
  } as const;
}

// ── countBelowZero ─────────────────────────────────────────────────────────────────────────────

export const countBelowZeroInput = z.object({}).strict();

/** How many parts this store has below zero, on the list or off it: the owner's "needs a look" badge. */
export async function countBelowZeroHandler(
  _input: z.output<typeof countBelowZeroInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly count: number }>> {
  const row = await qctx.db
    .selectFrom(stockByPart(qctx, 'stock').as('s'))
    .innerJoin('inventoryItems as p', 'p.id', 's.itemId')
    .select((eb) => eb.fn.countAll<number | string>().as('count'))
    .where('s.onHand', '<', 0)
    .executeTakeFirst();
  return { rows: [{ count: Number(row?.count ?? 0) }], nextCursor: null };
}

export const countBelowZeroQuery = {
  name: 'countBelowZero',
  permission: INVENTORY_PERMISSION.read,
  input: countBelowZeroInput,
  handler: countBelowZeroHandler,
} as const;

// ── getItem ────────────────────────────────────────────────────────────────────────────────────

export const getItemInput = z
  .object({
    itemId: z.string().min(1),
    /** Its movements from / before these times. */
    movedFrom: z.number().int().optional(),
    movedBefore: z.number().int().optional(),
    /** The most movements read, newest first. */
    movements: z.number().int().min(1).max(2000).optional(),
  })
  .strict();

export async function getItemHandler(
  input: z.output<typeof getItemInput>,
  qctx: Qctx,
): Promise<QueryPage<ItemDetailRow>> {
  const row = await partsWithStock(qctx, [input.itemId])
    .select(['p.nameAuto', 'p.barcode', 'p.fieldValues'])
    .executeTakeFirst();
  if (row === undefined) return { rows: [], nextCursor: null };
  const category =
    row.categoryId === null
      ? undefined
      : await categories(qctx).where('id', '=', row.categoryId).executeTakeFirst();
  const tags = await qctx.db
    .selectFrom('inventoryItemFacets')
    .select('value')
    .where('tenantId', '=', qctx.tenantId)
    .where('itemId', '=', input.itemId)
    .where('facet', '=', TAG_FACET)
    .orderBy('position')
    .execute();
  const models = await qctx.db
    .selectFrom('inventoryItemFits')
    .select(['brand', 'model'])
    .where('tenantId', '=', qctx.tenantId)
    .where('itemId', '=', input.itemId)
    .orderBy('position')
    .execute();
  let moved = storeMovements(qctx).where('itemId', '=', input.itemId);
  if (input.movedFrom !== undefined) moved = moved.where('at', '>=', input.movedFrom);
  if (input.movedBefore !== undefined) moved = moved.where('at', '<', input.movedBefore);
  const movements = await moved
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .limit(input.movements ?? MOVEMENTS_SHOWN)
    .execute();
  return {
    rows: [
      {
        ...toPart(row),
        nameAuto: Number(row.nameAuto) === 1,
        barcode: row.barcode,
        category: category === undefined ? null : toCategory(category),
        values: parseValues(row.fieldValues),
        tags: tags.map((tag) => tag.value),
        models,
        movements: await toMovements(qctx, movements),
      },
    ],
    nextCursor: null,
  };
}

export const getItemQuery = {
  name: 'getItem',
  permission: INVENTORY_PERMISSION.read,
  input: getItemInput,
  handler: getItemHandler,
} as const;

// ── productOptions ─────────────────────────────────────────────────────────────────────────────

/** The most products one `productOptions` read asks for: a page of a list. */
const MAX_PRODUCTS_ASKED = 200;

export const productOptionsInput = z
  .object({ productIds: z.array(z.string().min(1)).min(1).max(MAX_PRODUCTS_ASKED) })
  .strict();

/** One option of a product, with its field values: which of the stocked field's values it holds. */
export interface OptionRow extends ItemRow {
  readonly values: FieldValues;
}

/** Every option of the products asked for, archived ones too, by name, with this store's stock. */
export async function productOptionsHandler(
  input: z.output<typeof productOptionsInput>,
  qctx: Qctx,
): Promise<QueryPage<OptionRow>> {
  const read = await partsWithStock(qctx, 'later')
    .select('p.fieldValues')
    .where('p.productId', 'in', input.productIds)
    .orderBy(sql`lower(p.name)`)
    .orderBy('p.id')
    .execute();
  const rows = await withStockOf(qctx, read);
  return {
    rows: rows.map((row) => ({ ...toPart(row), values: parseValues(row.fieldValues) })),
    nextCursor: null,
  };
}

export const productOptionsQuery = {
  name: 'productOptions',
  permission: INVENTORY_PERMISSION.read,
  input: productOptionsInput,
  handler: productOptionsHandler,
} as const;

// ── importMatches ──────────────────────────────────────────────────────────────────────────────

export const importMatchesInput = z.object({}).strict();

/** An item an import could match: its name, barcode and option, and whether this store held it. */
export interface ImportMatchRow {
  readonly id: string;
  readonly name: string;
  readonly barcode: string | null;
  readonly productId: string | null;
  readonly categoryId: string | null;
  readonly values: FieldValues;
  /** True once this store has any movement of it (a count, a delivery, a use). */
  readonly stockedHere: boolean;
  readonly archived: boolean;
}

/** Every item of the business, archived ones too, for an import's preview to match against. */
export async function importMatchesHandler(
  _input: z.output<typeof importMatchesInput>,
  qctx: Qctx,
): Promise<QueryPage<ImportMatchRow>> {
  const rows = await qctx.db
    .selectFrom('inventoryItems as p')
    .select((eb) => [
      'p.id',
      'p.name',
      'p.barcode',
      'p.productId',
      'p.categoryId',
      'p.fieldValues',
      'p.archived',
      // One index lookup per part: whether it ever moved in this store.
      eb
        .exists(
          eb
            .selectFrom('inventoryMovements as m')
            .select('m.id')
            .where('m.storeId', '=', qctx.storeId)
            .whereRef('m.itemId', '=', 'p.id')
            .where('m.tenantId', '=', qctx.tenantId),
        )
        .as('moved'),
    ])
    .where('p.tenantId', '=', qctx.tenantId)
    .orderBy('p.id')
    .execute();
  return {
    rows: rows.map((row) => ({
      id: row.id,
      name: row.name,
      barcode: row.barcode,
      productId: row.productId,
      categoryId: row.categoryId,
      values: parseValues(row.fieldValues),
      stockedHere: Boolean(row.moved),
      archived: Number(row.archived) === 1,
    })),
    nextCursor: null,
  };
}

export const importMatchesQuery = {
  name: 'importMatches',
  permission: INVENTORY_PERMISSION.manageItems,
  input: importMatchesInput,
  handler: importMatchesHandler,
} as const;

// ── sameItems ─────────────────────────────────────────────────────────────────────────────────

export const sameItemsInput = z
  .object({
    names: z.array(z.string().trim().min(1)).max(400),
    barcodes: z.array(z.string().trim().min(1)).max(400),
  })
  .strict();

/** An active item that already has one of the names or barcodes asked about. */
export interface SameItemRow {
  readonly id: string;
  readonly name: string;
  readonly barcode: string | null;
}

/** Items already on the list under these names or barcodes, whatever their letters' case. */
export async function sameItemsHandler(
  input: z.output<typeof sameItemsInput>,
  qctx: Qctx,
): Promise<QueryPage<SameItemRow>> {
  if (input.names.length === 0 && input.barcodes.length === 0)
    return { rows: [], nextCursor: null };
  const lower = (values: readonly string[]) => values.map((value) => value.toLowerCase());
  const rows = await qctx.db
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'barcode'])
    .where('tenantId', '=', qctx.tenantId)
    .where('archived', '=', 0)
    .where((eb) =>
      eb.or([
        ...(input.names.length === 0
          ? []
          : [eb(eb.fn<string>('lower', ['name']), 'in', lower(input.names))]),
        ...(input.barcodes.length === 0
          ? []
          : [eb(eb.fn<string>('lower', ['barcode']), 'in', lower(input.barcodes))]),
      ]),
    )
    .orderBy('id')
    .execute();
  return { rows, nextCursor: null };
}

export const sameItemsQuery = {
  name: 'sameItems',
  permission: INVENTORY_PERMISSION.read,
  input: sameItemsInput,
  handler: sameItemsHandler,
} as const;

// ── itemReorders ──────────────────────────────────────────────────────────────────────────────

/** The reorder sources wired into the module (purchasing's supplier orders); Kiriman are its own. */
export type ReorderSupplies = readonly ReorderSupplySource[];

/**
 * What servisan here wait for. Nothing for someone who may not read servisan, or on a device that
 * does not hold them: the parts are then planned by their use alone.
 */
async function waitingHere(
  qctx: Qctx,
  storeId: string,
  now: number,
): Promise<{ readonly waiting?: Awaited<ReturnType<typeof waitingPieces>> }> {
  if (!qctx.hasPermission(REPAIR_PERMISSION.read)) return {};
  try {
    const db = qctx.db as unknown as ReadonlyProjectionDb<RepairDatabase>;
    return { waiting: await waitingPieces(db, { tenantId: qctx.tenantId, storeId }, now) };
  } catch (cause) {
    if (cause instanceof ReadNotHereError) return {};
    throw cause;
  }
}

/** This store's reorder plan (reorder-plan.ts), for every part that may need ordering or `itemIds`. */
async function planHere(
  qctx: Qctx,
  supplies: ReorderSupplies,
  now: number,
  itemIds?: readonly string[],
): Promise<ReadonlyMap<string, ReorderRow>> {
  if (qctx.storeId === null) return new Map();
  const stores = await readStores(qctx.db);
  const plan = await reorderPlan(
    {
      db: qctx.db,
      tenantId: qctx.tenantId,
      storeId: qctx.storeId,
      gudangs: gudangsOf(stores),
    },
    {
      now,
      ...(await waitingHere(qctx, qctx.storeId, now)),
      ...(itemIds === undefined ? {} : { itemIds }),
      supplies: [transferSupplies, ...supplies],
    },
  );
  // A store a part comes from is named from the device's store list.
  const names = new Map(stores.map((store) => [store.id, store.name]));
  const named = <T extends { kind: string; id: string; name: string | null }>(
    source: T | null,
  ): T | null =>
    source !== null && source.kind === 'store'
      ? { ...source, name: names.get(source.id) ?? null }
      : source;
  return new Map(
    [...plan].map(([id, row]) => [
      id,
      {
        ...row,
        source: named(row.source),
        lastSource: named(row.lastSource),
      },
    ]),
  );
}

export const itemReordersInput = z
  .object({
    itemIds: z.array(z.string().min(1)).min(1).max(200),
    now: z.number().int().nonnegative(),
  })
  .strict();
export type { ReorderRow };

/** Each part's reorder numbers in this store (reorder.ts), in the order asked. */
export async function itemReordersHandler(
  input: z.output<typeof itemReordersInput>,
  qctx: Qctx,
  supplies: ReorderSupplies,
): Promise<QueryPage<ReorderRow>> {
  const plan = await planHere(qctx, supplies, input.now, input.itemIds);
  return {
    rows: input.itemIds.flatMap((id) => {
      const row = plan.get(id);
      return row === undefined ? [] : [row];
    }),
    nextCursor: null,
  };
}

export function itemReordersQuery(supplies: ReorderSupplies) {
  return {
    name: 'itemReorders',
    permission: INVENTORY_PERMISSION.read,
    input: itemReordersInput,
    handler: (input: z.output<typeof itemReordersInput>, qctx: Qctx) =>
      itemReordersHandler(input, qctx, supplies),
  } as const;
}

// ── slowParts ─────────────────────────────────────────────────────────────────────────────────

export const slowPartsInput = z
  .object({
    itemIds: z.array(z.string().min(1)).min(1).max(200),
    now: z.number().int().nonnegative(),
  })
  .strict();
export type { SlowItem };

/** Which of the parts asked for sit still on this store's shelf (slow-items.ts), in that order. */
export async function slowPartsHandler(
  input: z.output<typeof slowPartsInput>,
  qctx: Qctx,
): Promise<QueryPage<SlowItem>> {
  const slow = await slowHere(qctx, input.now);
  return {
    rows: input.itemIds.flatMap((id) => {
      const row = slow.get(id);
      return row === undefined ? [] : [row];
    }),
    nextCursor: null,
  };
}

/** This store's slow items (none for a device with no store). */
function slowHere(qctx: Qctx, now: number): Promise<ReadonlyMap<string, SlowItem>> {
  const { storeId } = qctx;
  if (storeId === null) return Promise.resolve(new Map());
  return slowItems({ db: qctx.db, tenantId: qctx.tenantId, storeId }, now);
}

export const slowPartsQuery = {
  name: 'slowParts',
  permission: INVENTORY_PERMISSION.read,
  input: slowPartsInput,
  handler: slowPartsHandler,
} as const;

// ── reorderSources ────────────────────────────────────────────────────────────────────────────

export const reorderSourcesInput = z.object({ now: z.number().int().nonnegative() }).strict();
export type { ReorderSourcesView, SourceArrival };

/** This store's "Pesan tiap" and each source's arrival days, as the reorder form changes them. */
export async function reorderSourcesHandler(
  input: z.output<typeof reorderSourcesInput>,
  qctx: Qctx,
  supplies: ReorderSupplies,
): Promise<QueryPage<ReorderSourcesView>> {
  if (qctx.storeId === null) return { rows: [], nextCursor: null };
  const view = await reorderSources(
    { db: qctx.db, tenantId: qctx.tenantId, storeId: qctx.storeId },
    { now: input.now, supplies: [transferSupplies, ...supplies] },
  );
  // A store is named from the device's store list.
  const names = new Map((await readStores(qctx.db)).map((store) => [store.id, store.name]));
  return {
    rows: [
      {
        ...view,
        sources: view.sources.map((source) =>
          source.kind === 'store' ? { ...source, name: names.get(source.id) ?? null } : source,
        ),
      },
    ],
    nextCursor: null,
  };
}

export function reorderSourcesQuery(supplies: ReorderSupplies) {
  return {
    name: 'reorderSources',
    permission: INVENTORY_PERMISSION.read,
    input: reorderSourcesInput,
    handler: (input: z.output<typeof reorderSourcesInput>, qctx: Qctx) =>
      reorderSourcesHandler(input, qctx, supplies),
  } as const;
}

// ── waitedItems (parts a customer here waits for) ───────────────────────────────────────────

export const waitedItemsInput = z.object({ now: z.number().int().nonnegative() }).strict();

/**
 * A part that servisan still in this store wait for, oldest first, or that bookings still to come
 * need, the next to come first.
 */
export interface WaitedItemRow extends ItemRow {
  readonly tickets: readonly { readonly ticketId: string; readonly ticketNumber: string }[];
  readonly bookings: readonly Pick<WaitingBooking, 'bookingId' | 'at'>[];
  /** On its way here on Kiriman still in transit. */
  readonly onTheWay: number;
}

/**
 * The parts this store's servisan wait for ("Tunggu sparepart" naming a part) and its bookings
 * need, each with those waiting: Belanja's order list and Minta barang take them first, since a
 * customer waits.
 */
export async function waitedItemsHandler(
  { now }: z.output<typeof waitedItemsInput>,
  qctx: Qctx,
): Promise<QueryPage<WaitedItemRow>> {
  // Someone who may not read servisan does not hold them on this device.
  if (!qctx.hasPermission(REPAIR_PERMISSION.read)) return { rows: [], nextCursor: null };
  const db = qctx.db as unknown as ReadonlyProjectionDb<RepairDatabase>;
  const scope = { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' };
  type Waiting = { tickets: WaitedItemRow['tickets']; bookings: WaitedItemRow['bookings'] };
  const byItem = new Map<string, Waiting>();
  const waitingFor = (itemId: string): Waiting =>
    byItem.get(itemId) ?? { tickets: [], bookings: [] };
  for (const { itemId, ticketId, ticketNumber } of await ticketsWaitingForParts(db, scope)) {
    const waiting = waitingFor(itemId);
    byItem.set(itemId, { ...waiting, tickets: [...waiting.tickets, { ticketId, ticketNumber }] });
  }
  for (const { itemId, bookingId, at } of await bookingsNeedingParts(db, scope, now)) {
    const waiting = waitingFor(itemId);
    byItem.set(itemId, { ...waiting, bookings: [...waiting.bookings, { bookingId, at }] });
  }
  if (byItem.size === 0) return { rows: [], nextCursor: null };
  const parts = new Map(
    (await partsWithStock(qctx, [...byItem.keys()]).execute()).map((row) => [row.id, toPart(row)]),
  );
  const coming = await onTheWay(qctx);
  return {
    rows: [...byItem.entries()].flatMap(([itemId, waiting]) => {
      const part = parts.get(itemId);
      return part === undefined || part.archived
        ? []
        : [{ ...part, ...waiting, onTheWay: coming.get(itemId) ?? 0 }];
    }),
    nextCursor: null,
  };
}

export const waitedItemsQuery = {
  name: 'waitedItems',
  permission: INVENTORY_PERMISSION.read,
  input: waitedItemsInput,
  handler: waitedItemsHandler,
} as const;

// ── movementsById (Perlu dicek's read of the counts it flags) ─────────────────────────────────

/** The most movements one read returns: what Perlu dicek lists at once. */
export const MOVEMENTS_BY_ID_MAX = 50;

export const movementsByIdInput = z
  .object({ ids: z.array(z.string().min(1)).min(1).max(MOVEMENTS_BY_ID_MAX) })
  .strict();

export interface NamedMovementRow extends MovementRow {
  readonly itemName: string;
}

/** This store's movements among `ids`, each with its part's name, newest first. */
export async function movementsByIdHandler(
  input: z.output<typeof movementsByIdInput>,
  qctx: Qctx,
): Promise<QueryPage<NamedMovementRow>> {
  const rows = await storeMovements(qctx)
    .where('id', 'in', input.ids)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  if (rows.length === 0) return { rows: [], nextCursor: null };
  const names = new Map(
    (
      await qctx.db
        .selectFrom('inventoryItems')
        .select(['id', 'name'])
        .where('tenantId', '=', qctx.tenantId)
        .where(
          'id',
          'in',
          rows.map((row) => row.itemId),
        )
        .execute()
    ).map((item) => [item.id, item.name]),
  );
  return {
    rows: (await toMovements(qctx, rows)).map((row) => ({
      ...row,
      itemName: names.get(row.itemId) ?? '',
    })),
    nextCursor: null,
  };
}

export const movementsByIdQuery = {
  name: 'movementsById',
  permission: INVENTORY_PERMISSION.read,
  input: movementsByIdInput,
  handler: movementsByIdHandler,
} as const;

// ── partsForUse ────────────────────────────────────────────────────────────────────────────────

export const partsForUseInput = z
  .object({ useKind: z.enum(PART_USE_KINDS), useId: z.string().min(1) })
  .strict();

/** The parts one use (a servisan) has drawn on, and its takes and put-backs. */
export async function partsForUseHandler(
  input: z.output<typeof partsForUseInput>,
  qctx: Qctx,
): Promise<QueryPage<PartsForUseRow>> {
  const raw = await storeMovements(qctx)
    .where('useKind', '=', input.useKind)
    .where('useId', '=', input.useId)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const movements = await toMovements(qctx, raw);
  const partIds = [...new Set(movements.map((movement) => movement.itemId))];
  const parts =
    partIds.length === 0 ? [] : (await partsWithStock(qctx, partIds).execute()).map(toPart);
  const out = new Map<string, number>();
  for (const movement of movements) {
    out.set(movement.itemId, (out.get(movement.itemId) ?? 0) - movement.qty);
  }
  return {
    rows: [
      {
        parts: parts
          .map((part) => ({
            itemId: part.id,
            name: part.name,
            code: part.code,
            out: out.get(part.id) ?? 0,
            onHand: part.onHand,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        movements,
      },
    ],
    nextCursor: null,
  };
}

export const partsForUseQuery = {
  name: 'partsForUse',
  permission: INVENTORY_PERMISSION.read,
  input: partsForUseInput,
  handler: partsForUseHandler,
} as const;

// ── partsFromPhone ─────────────────────────────────────────────────────────────────────────────

/** A dead phone as stock names it: its servisan and that servisan's number. */
export interface DonorPhone {
  readonly id: string;
  readonly label: string;
}

export const partsFromPhoneInput = z.object({ phoneId: z.string().min(1) }).strict();

export interface PartFromPhoneRow {
  readonly itemId: string;
  readonly name: string;
  readonly at: number;
}

/** The parts taken out of a dead phone into stock, in the order they came. */
export async function partsFromPhoneHandler(
  input: z.output<typeof partsFromPhoneInput>,
  qctx: Qctx,
): Promise<QueryPage<PartFromPhoneRow>> {
  const rows = await qctx.db
    .selectFrom('inventoryMovements as m')
    .innerJoin('inventoryItems as i', 'i.id', 'm.itemId')
    .select(['m.itemId', 'i.name', 'm.at'])
    .where('m.tenantId', '=', qctx.tenantId)
    .where('m.storeId', '=', qctx.storeId)
    .where('m.kind', '=', 'received')
    .where('m.useKind', '=', 'donor_phone')
    .where('m.useId', '=', input.phoneId)
    .orderBy('m.at')
    .orderBy('m.id')
    .execute();
  return { rows: rows.map((row) => ({ ...row, at: Number(row.at) })), nextCursor: null };
}

export const partsFromPhoneQuery = {
  name: 'partsFromPhone',
  permission: INVENTORY_PERMISSION.read,
  input: partsFromPhoneInput,
  handler: partsFromPhoneHandler,
} as const;

// ── takenFieldValues ─────────────────────────────────────────────────────────────────────────────

export const takenFieldValuesInput = z
  .object({
    useKind: z.enum(PART_USE_KINDS),
    /** The category field to read, by its label as the owner named it (`Kualitas`). */
    fieldLabel: z.string().trim().min(1).max(MAX_FIELD_LABEL),
    /** Only uses that took a part at or after this time. */
    since: z.number().int().min(0),
    /** Only this use (one servisan). */
    useId: z.string().min(1).optional(),
  })
  .strict();

export interface TakenFieldValueRow {
  readonly useId: string;
  readonly useLabel: string | null;
  readonly itemId: string;
  readonly name: string;
  /** The item's values in that field; empty when its category has no such field or it is blank. */
  readonly values: readonly string[];
  /** How many the use still holds: taken less put back. */
  readonly out: number;
  readonly lastTakenAt: number;
}

/**
 * The parts each use still holds, for uses that took one recently, with each part's value in one
 * category field: what a module that owns the use checks against what it promised (a servisan's
 * agreed part grade against the part's Kualitas).
 */
export async function takenFieldValuesHandler(
  input: z.output<typeof takenFieldValuesInput>,
  qctx: Qctx,
): Promise<QueryPage<TakenFieldValueRow>> {
  let recentQuery = storeMovements(qctx)
    .select('useId')
    .distinct()
    .where('useKind', '=', input.useKind)
    .where('kind', '=', 'taken')
    .where('at', '>=', input.since);
  if (input.useId !== undefined) recentQuery = recentQuery.where('useId', '=', input.useId);
  const recent = await recentQuery.execute();
  const useIds = recent.map((row) => row.useId).filter((id): id is string => id !== null);
  if (useIds.length === 0) return { rows: [], nextCursor: null };
  const movements = await storeMovements(qctx)
    .where('useKind', '=', input.useKind)
    .where('useId', 'in', useIds)
    .orderBy('at')
    .orderBy('id')
    .execute();
  const held = new Map<
    string,
    { useId: string; useLabel: string | null; itemId: string; out: number; lastTakenAt: number }
  >();
  for (const movement of movements) {
    const key = `${movement.useId ?? ''}|${movement.itemId}`;
    const entry = held.get(key) ?? {
      useId: movement.useId ?? '',
      useLabel: null,
      itemId: movement.itemId,
      out: 0,
      lastTakenAt: 0,
    };
    entry.out -= Number(movement.qty);
    if (movement.kind === 'taken') {
      entry.lastTakenAt = Math.max(entry.lastTakenAt, Number(movement.at));
      entry.useLabel = movement.useLabel;
    }
    held.set(key, entry);
  }
  const kept = [...held.values()].filter((entry) => entry.out > 0);
  if (kept.length === 0) return { rows: [], nextCursor: null };
  const itemIds = [...new Set(kept.map((entry) => entry.itemId))];
  const items = await qctx.db
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'categoryId', 'fieldValues'])
    .where('tenantId', '=', qctx.tenantId)
    .where('id', 'in', itemIds)
    .execute();
  const categoryIds = [
    ...new Set(items.map((item) => item.categoryId).filter((id): id is string => id !== null)),
  ];
  const wanted = valueKey(input.fieldLabel);
  const fieldOf = new Map<string, string>();
  if (categoryIds.length > 0) {
    for (const row of await categories(qctx).where('id', 'in', categoryIds).execute()) {
      const field = parseFields(row.fields).find((f) => valueKey(f.label) === wanted);
      if (field !== undefined) fieldOf.set(row.id, field.id);
    }
  }
  const byId = new Map(items.map((item) => [item.id, item]));
  return {
    rows: kept.flatMap((entry) => {
      const item = byId.get(entry.itemId);
      if (item === undefined) return [];
      const fieldId = item.categoryId === null ? undefined : fieldOf.get(item.categoryId);
      const values = fieldId === undefined ? [] : (parseValues(item.fieldValues)[fieldId] ?? []);
      return [{ ...entry, name: item.name, values }];
    }),
    nextCursor: null,
  };
}

export const takenFieldValuesQuery = {
  name: 'takenFieldValues',
  permission: INVENTORY_PERMISSION.read,
  input: takenFieldValuesInput,
  handler: takenFieldValuesHandler,
} as const;

// ── itemsFitting ───────────────────────────────────────────────────────────────────────────────

export const itemsFittingInput = z
  .object({
    brand: z.string().trim().max(100),
    model: z.string().trim().min(1).max(200),
    limit: z.number().int().min(1).max(50).default(20),
  })
  .strict();

/**
 * The spareparts on the list that fit one phone model, for the take step to offer first: a servisan for
 * an Oppo A57 shows the A57 parts before anyone types. Matched on the compacted spelling, so
 * "OPPO A-57" finds parts picked as "Oppo A57"; a part listed by model alone matches on the model.
 */
export async function itemsFittingHandler(
  input: z.output<typeof itemsFittingInput>,
  qctx: Qctx,
): Promise<QueryPage<ItemRow>> {
  const keys = [compactModel(input.brand, input.model), compactModel(input.model)].filter(
    (key) => key !== '',
  );
  if (keys.length === 0) return { rows: [], nextCursor: null };
  const fits = await qctx.db
    .selectFrom('inventoryItemFits')
    .select(['itemId', 'brand', 'model'])
    .where('tenantId', '=', qctx.tenantId)
    .where('modelKey', 'in', [
      ...modelLookupKeys(input.brand, input.model),
      ...modelLookupKeys(input.model),
    ])
    .execute();
  // The stored key takes an S10+ for the S10; the names do not.
  const ids = [
    ...new Set(
      fits
        .filter((fit) => keys.includes(compactModel(fit.brand, fit.model)))
        .map((fit) => fit.itemId),
    ),
  ];
  if (ids.length === 0) return { rows: [], nextCursor: null };
  const rows = await onlyParts(partsWithStock(qctx, ids))
    .where('p.archived', '=', 0)
    .orderBy(sql`lower(p.name)`)
    .limit(input.limit)
    .execute();
  return { rows: rows.map(toPart), nextCursor: null };
}

export const itemsFittingQuery = {
  name: 'itemsFitting',
  permission: INVENTORY_PERMISSION.read,
  input: itemsFittingInput,
  handler: itemsFittingHandler,
} as const;

// ── listCategories ─────────────────────────────────────────────────────────────────────────────

export const listCategoriesInput = z
  .object({ includeArchived: z.boolean().default(false) })
  .strict();

/** The business's categories by name. A short list: a shop has tens, not thousands. */
export async function listCategoriesHandler(
  input: z.output<typeof listCategoriesInput>,
  qctx: Qctx,
): Promise<QueryPage<CategoryRow>> {
  let query = categories(qctx);
  if (!input.includeArchived) query = query.where('archived', '=', 0);
  const rows = await query
    .orderBy(sql`lower(name)`)
    .orderBy('id')
    .execute();
  return { rows: rows.map(toCategory), nextCursor: null };
}

export const listCategoriesQuery = {
  name: 'listCategories',
  permission: INVENTORY_PERMISSION.read,
  input: listCategoriesInput,
  handler: listCategoriesHandler,
} as const;

// ── facetValues ────────────────────────────────────────────────────────────────────────────────

export const facetValuesInput = z
  .object({ categoryId: z.string().min(1).nullable().default(null) })
  .strict();

export interface FacetValueRow {
  /** 'tag', or a field's id. */
  readonly facet: string;
  /** As most items spell it. */
  readonly value: string;
  /** How many items on the list have it. */
  readonly count: number;
}

/**
 * Every tag and field value in use on the list (of one category, when given), most used first:
 * the filter's choices, and a field's choices beyond the ones its category lists.
 */
export async function facetValuesHandler(
  input: z.output<typeof facetValuesInput>,
  qctx: Qctx,
): Promise<QueryPage<FacetValueRow>> {
  let query = qctx.db
    .selectFrom('inventoryItemFacets as f')
    .innerJoin('inventoryItems as p', 'p.id', 'f.itemId')
    .select([
      'f.facet',
      'f.valueKey',
      (eb) => eb.fn.min('f.value').as('value'),
      (eb) => eb.fn.count<number | string>('f.itemId').distinct().as('count'),
    ])
    .where('f.tenantId', '=', qctx.tenantId)
    .where('p.archived', '=', 0)
    .groupBy(['f.facet', 'f.valueKey']);
  if (input.categoryId !== null) query = query.where('p.categoryId', '=', input.categoryId);
  const rows = await query.execute();
  return {
    rows: rows
      .map((row) => ({ facet: row.facet, value: String(row.value), count: Number(row.count) }))
      .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)),
    nextCursor: null,
  };
}

export const facetValuesQuery = {
  name: 'facetValues',
  permission: INVENTORY_PERMISSION.read,
  input: facetValuesInput,
  handler: facetValuesHandler,
} as const;

// ── findByCode ─────────────────────────────────────────────────────────────────────────────────

export const findByCodeInput = z.object({ code: z.string().trim().min(1).max(120) }).strict();

/**
 * The items a scanned barcode or QR code names. Deliberately exact (ignoring case and spaces): a
 * scanner reads machine codes without typos, and a near miss would open the wrong item. Typed
 * text goes through `listItems`' fuzzy search instead, which also matches codes.
 */
export async function findByCodeHandler(
  input: z.output<typeof findByCodeInput>,
  qctx: Qctx,
): Promise<QueryPage<ItemRow>> {
  const code = input.code.replace(/\s+/g, '').toLowerCase();
  const rows = await partsWithStock(qctx, 'later')
    .where((eb) =>
      eb.or([
        eb(sql`lower(replace(p.barcode, ' ', ''))`, '=', code),
        eb(sql`lower(replace(p.code, ' ', ''))`, '=', code),
      ]),
    )
    .orderBy('p.archived')
    .orderBy(sql`lower(p.name)`)
    .limit(20)
    .execute();
  return { rows: (await withStockOf(qctx, rows)).map(toPart), nextCursor: null };
}

export const findByCodeQuery = {
  name: 'findByCode',
  permission: INVENTORY_PERMISSION.read,
  input: findByCodeInput,
  handler: findByCodeHandler,
} as const;

// ── itemsInCategory ────────────────────────────────────────────────────────────────────────────

export const itemsInCategoryInput = z.object({ categoryId: z.string().min(1) }).strict();

export interface CategoryItemRow {
  readonly id: string;
  readonly name: string;
  readonly nameAuto: boolean;
  readonly code: string | null;
  readonly barcode: string | null;
  readonly values: FieldValues;
  readonly tags: readonly string[];
  readonly models: readonly ItemFitRow[];
  readonly archived: boolean;
  readonly productId: string | null;
}

/** Every item of a category with what a rename needs: a format change renames them together. */
export async function itemsInCategoryHandler(
  input: z.output<typeof itemsInCategoryInput>,
  qctx: Qctx,
): Promise<QueryPage<CategoryItemRow>> {
  const items = await qctx.db
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'nameAuto', 'code', 'barcode', 'fieldValues', 'archived', 'productId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('categoryId', '=', input.categoryId)
    .orderBy('id')
    .execute();
  const ids = items.map((item) => item.id);
  const tags = new Map<string, string[]>();
  const models = new Map<string, ItemFitRow[]>();
  // In chunks: SQLite caps how many values one statement binds.
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const tagRows = await qctx.db
      .selectFrom('inventoryItemFacets')
      .select(['itemId', 'value'])
      .where('tenantId', '=', qctx.tenantId)
      .where('facet', '=', TAG_FACET)
      .where('itemId', 'in', chunk)
      .orderBy('itemId')
      .orderBy('position')
      .execute();
    for (const row of tagRows) tags.set(row.itemId, [...(tags.get(row.itemId) ?? []), row.value]);
    const fitRows = await qctx.db
      .selectFrom('inventoryItemFits')
      .select(['itemId', 'brand', 'model'])
      .where('tenantId', '=', qctx.tenantId)
      .where('itemId', 'in', chunk)
      .orderBy('itemId')
      .orderBy('position')
      .execute();
    for (const row of fitRows) {
      models.set(row.itemId, [
        ...(models.get(row.itemId) ?? []),
        { brand: row.brand, model: row.model },
      ]);
    }
  }
  return {
    rows: items.map((item) => ({
      id: item.id,
      name: item.name,
      nameAuto: Number(item.nameAuto) === 1,
      code: item.code,
      barcode: item.barcode,
      values: parseValues(item.fieldValues),
      tags: tags.get(item.id) ?? [],
      models: models.get(item.id) ?? [],
      archived: Number(item.archived) === 1,
      productId: item.productId,
    })),
    nextCursor: null,
  };
}

export const itemsInCategoryQuery = {
  name: 'itemsInCategory',
  permission: INVENTORY_PERMISSION.read,
  input: itemsInCategoryInput,
  handler: itemsInCategoryHandler,
} as const;

// ── receivedStock (the price command's read of a received movement) ────────────────────────────

export const receivedStockInput = z.object({ movementId: z.string().min(1) }).strict();

/** A movement that brought stock into this store, if `movementId` is one. */
export async function receivedStockHandler(
  input: z.output<typeof receivedStockInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly movementId: string; readonly itemId: string }>> {
  const row = await storeMovements(qctx)
    .where('id', '=', input.movementId)
    .where('kind', '=', 'received')
    .executeTakeFirst();
  return {
    rows: row === undefined ? [] : [{ movementId: row.id, itemId: row.itemId }],
    nextCursor: null,
  };
}

export const receivedStockQuery = {
  name: 'receivedStock',
  permission: INVENTORY_PERMISSION.read,
  input: receivedStockInput,
  handler: receivedStockHandler,
} as const;

// ── itemCost ───────────────────────────────────────────────────────────────────────────────────

/** How many of a part's latest receipts its cost shows. */
export const COST_RECEIPTS_SHOWN = 20;

export interface CostReceiptRow {
  readonly movementId: string;
  readonly at: number;
  readonly qty: number;
  /** Rupiah per piece, or null while nobody has typed it. */
  readonly unitCost: number | null;
  /** Where it came from (`PO-K7Q-0001`). */
  readonly label: string | null;
}

export interface ItemCostRow {
  /** This store's average cost per piece, or null before any priced receipt. */
  readonly average: number | null;
  /** Receipts here with no price yet: the average leaves them out. */
  readonly unpriced: number;
  /** Newest first. */
  readonly receipts: readonly CostReceiptRow[];
  /**
   * The count Modal awal can go on: the first count that found stock, while nothing here has
   * a cost yet. Null once there is one, or with no counted stock.
   */
  readonly openingFrom: string | null;
  /** The Modal awal typed for it, and the count it stands on, to correct a mistyped one. */
  readonly opening: { readonly movementId: string; readonly unitCost: number } | null;
  /**
   * Titip jual: the supplier whose goods it is and what a piece pays them now ("harga setor"),
   * since when. Null for the business's own; `average` is then its buy cost.
   */
  readonly consignment: {
    readonly supplierId: string;
    readonly payout: number;
    readonly since: number;
  } | null;
}

export const itemCostInput = z.object({ itemId: z.string().min(1) }).strict();

function costScope(qctx: Qctx) {
  return { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' };
}

/** A part's movements in this store with the prices typed for its receipts, and their fold. */
async function costedMovements(qctx: Qctx, itemId: string) {
  return (await costedItems(qctx.db, costScope(qctx), [itemId])).get(itemId)!;
}

/** What a part costs this store: the average now, and what each delivery cost a piece. */
export async function itemCostHandler(
  input: z.output<typeof itemCostInput>,
  qctx: Qctx,
): Promise<QueryPage<ItemCostRow>> {
  const { rows, fold, terms } = await costedMovements(qctx, input.itemId);
  // A receipt an owner voided is no longer what the part cost.
  const voided = new Set(rows.flatMap((row) => (row.kind === 'reversed' ? [row.useId] : [])));
  const receipts = rows
    .filter((row) => row.kind === 'received' && !voided.has(row.useId))
    .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
    .slice(0, COST_RECEIPTS_SHOWN)
    .map((row) => ({
      movementId: row.id,
      at: row.at,
      qty: row.qty,
      unitCost: row.unitCost,
      label: row.label,
    }));
  const firstCount = openingCount(rows, fold);
  const opened = openingPriced(rows);
  const current = [...terms].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).at(-1);
  const consignment =
    current === undefined || current.supplierId === null || current.payout === null
      ? null
      : { supplierId: current.supplierId, payout: current.payout, since: current.at };
  return {
    rows: [
      {
        average: fold.average,
        unpriced: consignment === null ? fold.unpriced : 0,
        // Titip jual has no deliveries with a buy price.
        receipts: consignment === null ? receipts : [],
        openingFrom: consignment === null ? (firstCount?.id ?? null) : null,
        opening:
          consignment !== null || opened === undefined || opened.unitCost === null
            ? null
            : { movementId: opened.id, unitCost: opened.unitCost },
        consignment,
      },
    ],
    nextCursor: null,
  };
}

export const itemCostQuery = {
  name: 'itemCost',
  permission: INVENTORY_PERMISSION.readCost,
  input: itemCostInput,
  handler: itemCostHandler,
} as const;

// ── averageCosts ───────────────────────────────────────────────────────────────────────────────

export const averageCostsInput = z
  .object({ itemIds: z.array(z.string().min(1)).min(1).max(200) })
  .strict();

/** A part's average cost here per piece, as `itemCost` says it; null before any priced receipt. */
export interface AverageCostRow {
  readonly itemId: string;
  readonly average: number | null;
}

/** What each of many parts costs this store now, beside the sell prices being typed for them. */
export async function averageCostsHandler(
  input: z.output<typeof averageCostsInput>,
  qctx: Qctx,
): Promise<QueryPage<AverageCostRow>> {
  const costed = await costedItems(qctx.db, costScope(qctx), input.itemIds);
  return {
    rows: [...costed].map(([itemId, { fold }]) => ({ itemId, average: fold.average })),
    nextCursor: null,
  };
}

export const averageCostsQuery = {
  name: 'averageCosts',
  permission: INVENTORY_PERMISSION.readCost,
  input: averageCostsInput,
  handler: averageCostsHandler,
} as const;

// ── useCost ────────────────────────────────────────────────────────────────────────────────────

/** What the parts still on one use (a servisan) cost the store, each at its average when taken. */
export interface UseCostRow {
  readonly itemId: string;
  readonly name: string;
  /** Taken minus put back. */
  readonly out: number;
  /** Rupiah for all `out` pieces, or null while a price it depends on is not typed yet. */
  readonly cost: number | null;
}

/**
 * Each part a use still has out, costed at the store's average when it was taken; a put-back
 * returns pieces at the average when it came back. Read with `inventory.read_cost`, apart from the
 * parts themselves, so a servisan opens on a store device and only this says it needs internet.
 */
export async function useCostHandler(
  input: z.output<typeof partsForUseInput>,
  qctx: Qctx,
): Promise<QueryPage<UseCostRow>> {
  const itemIds = (
    await storeMovements(qctx)
      .clearSelect()
      .select('itemId')
      .distinct()
      .where('useKind', '=', input.useKind)
      .where('useId', '=', input.useId)
      .execute()
  ).map((row) => row.itemId);
  if (itemIds.length === 0) return { rows: [], nextCursor: null };
  const names = new Map(
    (
      await qctx.db
        .selectFrom('inventoryItems')
        .select(['id', 'name'])
        .where('tenantId', '=', qctx.tenantId)
        .where('id', 'in', itemIds)
        .execute()
    ).map((row) => [row.id, row.name]),
  );
  const costed = await costedItems(qctx.db, costScope(qctx), itemIds);
  const rows: UseCostRow[] = [];
  for (const itemId of itemIds) {
    const { rows: movements, fold } = costed.get(itemId)!;
    const onUse = movements.filter((movement) => movement.useKind === input.useKind);
    const { out, cost } = costOnUse(onUse, fold, input.useId);
    if (out > 0) rows.push({ itemId, name: names.get(itemId) ?? '', out, cost });
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return { rows, nextCursor: null };
}

export const useCostQuery = {
  name: 'useCost',
  permission: INVENTORY_PERMISSION.readCost,
  input: partsForUseInput,
  handler: useCostHandler,
} as const;

/** These parts with this store's stock, by id (a request's lines, a draft's). */
export async function partsHere(
  qctx: Qctx,
  partIds: readonly string[],
): Promise<ReadonlyMap<string, ItemRow>> {
  if (partIds.length === 0) return new Map();
  const rows = await partsWithStock(qctx, partIds).execute();
  return new Map(rows.map((row) => [row.id, toPart(row)]));
}
