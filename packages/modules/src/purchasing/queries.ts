// The `purchasing` queries. Suppliers are read across the tenant; orders are always this store's.
// Every read is scoped to the runtime-minted tenant and store.
//
// What an order has received is the sum of its receipts, read here, never stored on the order.
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';

import {
  normalizeText,
  ReadNotHereError,
  type QueryContext,
  type QueryPage,
  shopSynonyms,
  tableInputShape,
  tablePage,
  type TablePage,
} from '@bolusi/core';
import type { MediaRefMime, ThumbnailRef } from '@bolusi/schemas';

import type { InventoryDatabase } from '../inventory/schema.js';
import { packOf, type ItemPack } from '../inventory/item-pack.js';
import { daysOverdue, type ArrivalDays } from '../inventory/reorder.js';
import { reorderSources } from '../inventory/reorder-plan.js';
import { deviceCode } from '../shared/device-code.js';
import { aiDraftedIds } from '../shared/ai-drafted.js';
import { userNames } from '../shared/user-names.js';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { isReversible } from '../inventory/rules.js';
import {
  MAX_ORDER_LINES,
  PURCHASING_OP,
  PURCHASING_PERMISSION,
  type OrderStage,
  type OrderStatus,
} from './constants.js';
import { MAX_NOTA_WORD } from './nota-match.js';
import { supplierOrderSupplies } from './reorder-supplies.js';
import { sentBackOf } from './returns/sent-back.js';
import { highestRefusedCounter } from '../shared/refused-numbers.js';
import type { PurchasingDatabase } from './schema.js';

type Qctx = QueryContext<PurchasingDatabase>;

// ── rows ─────────────────────────────────────────────────────────────────────────────────────

export interface SupplierRow {
  readonly id: string;
  readonly name: string;
  readonly phone: string | null;
  readonly note: string | null;
  readonly archived: boolean;
  /** "Garansi supplier": days it answers for what it delivers; null when it gives none. */
  readonly warrantyDays: number | null;
}

export interface OrderRow {
  readonly id: string;
  readonly orderNumber: string;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly status: OrderStatus;
  readonly stage: OrderStage;
  /** Parts on it, and how many of each were ordered and have arrived, summed. */
  readonly lineCount: number;
  readonly orderedQty: number;
  readonly receivedQty: number;
  readonly createdAt: number;
  readonly orderedAt: number | null;
  /**
   * Set when nothing has arrived and the supplier usually would have delivered by now: the whole
   * days since it was ordered. Null while it may still come on time, or read without `now`.
   */
  readonly overdueDays: number | null;
}

export interface OrderLineRow {
  readonly itemId: string;
  readonly name: string;
  /** Always pieces; 0 for a part that came without being ordered (`isUnordered`). */
  readonly qty: number;
  readonly received: number;
  /** Pieces sent back to the supplier from this order (returns/sent-back.ts). */
  readonly returned: number;
  /** The pack it was ordered in (`qty` is a whole number of them); null when ordered by the piece. */
  readonly inPack: ItemPack | null;
  /** The part's "Satuan beli" now, so a draft may switch the line to packs. */
  readonly itemPack: ItemPack | null;
}

export interface ReceiptRow {
  readonly id: string;
  readonly at: number;
  readonly userId: string;
  readonly userName: string | null;
  readonly note: string | null;
  readonly lines: readonly {
    readonly itemId: string;
    readonly name: string;
    readonly qty: number;
  }[];
  /** Set once an owner voided it: its parts left stock again and the order no longer counts it. */
  readonly voidedAt: number | null;
  /** Standing, and all its parts still in stock here, so an owner can void it. */
  readonly reversible: boolean;
  readonly voidedByName: string | null;
  readonly voidReason: string | null;
}

export interface OrderDetailRow extends OrderRow {
  readonly supplierPhone: string | null;
  readonly note: string | null;
  readonly createdBy: string;
  readonly createdByName: string | null;
  /** Saved from a form Tanya AI filled; the order says so. */
  readonly aiDrafted: boolean;
  readonly cancelledAt: number | null;
  readonly cancelReason: string | null;
  readonly lines: readonly OrderLineRow[];
  /**
   * Parts its deliveries brought that were never ordered, each with a `qty` of 0. Kept apart from
   * `lines`, so nothing that asks how the order stands counts them.
   */
  readonly unordered: readonly OrderLineRow[];
  /** Newest first. */
  readonly receipts: readonly ReceiptRow[];
  /** Photos of the supplier's nota taken while receiving it, newest first. */
  /** Photos of the supplier's nota, newest first; a signed ref shows one without trusting bytes. */
  readonly notaPhotos: readonly {
    readonly mediaId: string;
    readonly addedAt: number;
    readonly ref: ThumbnailRef;
  }[];
  /** The supplier's own words for the parts on this order, kept from earlier receipts. */
  readonly supplierWords: readonly { readonly word: string; readonly itemId: string }[];
}

/**
 * What one part of one delivery cost: the stock move it brought in (to price it) and a piece's
 * price, or null while nobody has typed it. Read apart from the order (`orderCosts`), so an order
 * opens on a device that holds no costs.
 */
export interface ReceiptCostRow {
  readonly receiptId: string;
  readonly at: number;
  readonly movementId: string;
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitCost: number | null;
  /** What all its pieces cost, when that is not `unitCost` times them (inventory `totalCost`). */
  readonly totalCost: number | null;
  /** When its price was set. A bill that set it carries the same time (bills/open-bill.tsx). */
  readonly pricedAt: number | null;
}

/**
 * Pieces of a line this store holds above what was ordered: what came, less what already went back
 * to the supplier. Below zero while some are still to come or were sent back.
 */
export function extraPieces(line: {
  readonly qty: number;
  readonly received: number;
  readonly returned?: number;
}): number {
  return line.received - (line.returned ?? 0) - line.qty;
}

/** Whether a part came with the order without being ordered: an ordered line is at least 1. */
export const isUnordered = (line: Pick<OrderLineRow, 'qty'>): boolean => line.qty === 0;

/** Every part of an order: what was ordered, then what came without being ordered. */
export const orderGoods = (
  order: Pick<OrderDetailRow, 'lines' | 'unordered'>,
): readonly OrderLineRow[] => [...order.lines, ...order.unordered];

/** How an order reads, from what it is and what has arrived on each of its lines. */
export function orderStage(
  status: OrderStatus,
  lines: readonly { readonly qty: number; readonly received: number; readonly returned?: number }[],
): OrderStage {
  return stageOf(status, totalsOf(lines));
}

/** An order's lines summed: how many, the pieces ordered and arrived, and the lines by how they stand. */
interface OrderTotals {
  readonly lines: number;
  readonly orderedQty: number;
  readonly receivedQty: number;
  /** Lines something arrived on. */
  readonly arrived: number;
  /** Lines with parts still to come. */
  readonly short: number;
  /** Lines holding more than was ordered (`extraPieces`). */
  readonly over: number;
}

function totalsOf(
  lines: readonly { readonly qty: number; readonly received: number; readonly returned?: number }[],
): OrderTotals {
  return {
    lines: lines.length,
    orderedQty: lines.reduce((sum, line) => sum + line.qty, 0),
    receivedQty: lines.reduce((sum, line) => sum + line.received, 0),
    arrived: lines.filter((line) => line.received !== 0).length,
    short: lines.filter((line) => line.received < line.qty).length,
    over: lines.filter((line) => extraPieces(line) > 0).length,
  };
}

function stageOf(status: OrderStatus, totals: OrderTotals): OrderStage {
  if (status === 'draft' || status === 'cancelled') return status;
  if (totals.arrived === 0) return 'ordered';
  // Anything still to come keeps it open, even when another line came over.
  if (totals.short > 0) return 'partial';
  return totals.over > 0 ? 'over' : 'received';
}

/** Whether some part came in above what was ordered, even while other parts are still to come. */
export function cameOver(
  lines: readonly { readonly qty: number; readonly received: number; readonly returned?: number }[],
) {
  return lines.some((line) => extraPieces(line) > 0);
}

/**
 * Whether the order's other deliveries still cover what went back to the supplier, so voiding this
 * one takes out only pieces that never left (stock-source.ts refuses the rest).
 */
export function voidCoversReturned(
  receiptLines: readonly { readonly itemId: string; readonly qty: number }[],
  orderLines: readonly Pick<OrderLineRow, 'itemId' | 'received' | 'returned'>[],
): boolean {
  return receiptLines.every((line) => {
    const of = orderLines.find((one) => one.itemId === line.itemId);
    return of === undefined || of.returned <= 0 || of.received - line.qty >= of.returned;
  });
}

/** What is still to come on each line: ordered minus arrived, never below zero. */
export function stillToCome(line: Pick<OrderLineRow, 'qty' | 'received'>): number {
  return Math.max(0, line.qty - line.received);
}

// ── shared pieces ──────────────────────────────────────────────────────────────────────────────

function storeOrders(qctx: Qctx) {
  return qctx.db
    .selectFrom('purchasingOrders as o')
    .innerJoin('purchasingSuppliers as s', 's.id', 'o.supplierId')
    .select([
      'o.id',
      'o.orderNumber',
      'o.supplierId',
      's.name as supplierName',
      's.phone as supplierPhone',
      'o.status',
      'o.note',
      'o.createdBy',
      'o.createdAt',
      'o.orderedAt',
      'o.cancelledAt',
      'o.cancelReason',
    ])
    .where('o.tenantId', '=', qctx.tenantId)
    .where('o.storeId', '=', qctx.storeId);
}

/**
 * Pieces sent back per order. Whoever receives goods but does not buy holds no returns on their
 * device: their orders still open and take a delivery, with nothing known to have gone back.
 */
async function sentBackHere(
  qctx: Qctx,
  orderIds: readonly string[],
): Promise<Awaited<ReturnType<typeof sentBackOf>>> {
  try {
    return await sentBackOf(qctx.db, qctx.tenantId, orderIds);
  } catch (cause) {
    if (cause instanceof ReadNotHereError) return new Map();
    throw cause;
  }
}

/**
 * Each order's lines with what has arrived on each, by order id, and apart from them the parts its
 * standing deliveries brought that it never asked for.
 */
export async function goodsOf(
  qctx: Qctx,
  orderIds: readonly string[],
): Promise<Map<string, { lines: OrderLineRow[]; unordered: OrderLineRow[] }>> {
  const byOrder = new Map<string, { lines: OrderLineRow[]; unordered: OrderLineRow[] }>();
  if (orderIds.length === 0) return byOrder;
  const lines = await qctx.db
    .selectFrom('purchasingOrderLines')
    .select(['orderId', 'itemId', 'itemName', 'qty', 'packName', 'packSize'])
    .where('tenantId', '=', qctx.tenantId)
    .where('orderId', 'in', orderIds)
    .orderBy('orderId')
    .orderBy('position')
    .execute();
  // A delivery an owner voided no longer counts: the order waits for its parts again.
  const received = await qctx.db
    .selectFrom('purchasingReceiptLines as l')
    .innerJoin('purchasingReceipts as r', 'r.id', 'l.receiptId')
    .select(['l.orderId', 'l.itemId', (eb) => eb.fn.sum<number | string>('l.qty').as('received')])
    .where('l.tenantId', '=', qctx.tenantId)
    .where('l.orderId', 'in', orderIds)
    .where('r.voidedAt', 'is', null)
    .groupBy(['l.orderId', 'l.itemId'])
    .execute();
  const arrived = new Map(
    received.map((row) => [`${row.orderId}:${row.itemId}`, Number(row.received)]),
  );
  const sentBack = await sentBackHere(qctx, orderIds);
  // In chunks: SQLite caps how many values one statement binds.
  const itemIds = [...new Set([...lines, ...received].map((line) => line.itemId))];
  const items = new Map<string, { readonly name: string; readonly pack: ItemPack | null }>();
  for (let i = 0; i < itemIds.length; i += 500) {
    const page = await orderItemsHandler({ itemIds: itemIds.slice(i, i + 500) }, qctx);
    for (const item of page.rows) items.set(item.id, item);
  }
  const goodsIn = (orderId: string) => {
    const goods = byOrder.get(orderId) ?? { lines: [], unordered: [] };
    byOrder.set(orderId, goods);
    return goods;
  };
  for (const line of lines) {
    goodsIn(line.orderId).lines.push({
      itemId: line.itemId,
      name: line.itemName,
      qty: Number(line.qty),
      received: arrived.get(`${line.orderId}:${line.itemId}`) ?? 0,
      returned: sentBack.get(line.orderId)?.get(line.itemId) ?? 0,
      inPack: packOf(line),
      itemPack: items.get(line.itemId)?.pack ?? null,
    });
  }
  const ordered = new Set(lines.map((line) => `${line.orderId}:${line.itemId}`));
  for (const row of received) {
    if (ordered.has(`${row.orderId}:${row.itemId}`)) continue;
    const item = items.get(row.itemId);
    goodsIn(row.orderId).unordered.push({
      itemId: row.itemId,
      name: item?.name ?? '',
      qty: 0,
      received: Number(row.received),
      returned: sentBack.get(row.orderId)?.get(row.itemId) ?? 0,
      inPack: null,
      itemPack: item?.pack ?? null,
    });
  }
  for (const goods of byOrder.values()) {
    goods.unordered.sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }
  return byOrder;
}

/**
 * `totalsOf` each order's lines, summed in the database: a list of a year's orders reads a few
 * numbers per order, not every line. A delivery an owner voided no longer counts, as in `goodsOf`.
 */
async function orderTotalsOf(
  qctx: Qctx,
  orderIds: readonly string[],
): Promise<Map<string, OrderTotals>> {
  const totals = new Map<string, OrderTotals>();
  // In chunks: SQLite caps how many values one statement binds.
  for (let at = 0; at < orderIds.length; at += 400) {
    const ids = orderIds.slice(at, at + 400);
    const received = qctx.db
      .selectFrom('purchasingReceiptLines as rl')
      .innerJoin('purchasingReceipts as r', 'r.id', 'rl.receiptId')
      .select(['rl.orderId', 'rl.itemId', (eb) => eb.fn.sum<number | string>('rl.qty').as('qty')])
      .where('rl.tenantId', '=', qctx.tenantId)
      .where('rl.orderId', 'in', ids)
      .where('r.voidedAt', 'is', null)
      .groupBy(['rl.orderId', 'rl.itemId']);
    const got = sql<number>`coalesce(${sql.ref('rc.qty')}, 0)`;
    const rows = await qctx.db
      .selectFrom('purchasingOrderLines as l')
      .leftJoin(received.as('rc'), (join) =>
        join.onRef('rc.orderId', '=', 'l.orderId').onRef('rc.itemId', '=', 'l.itemId'),
      )
      .select((eb) => [
        'l.orderId',
        eb.fn.countAll<number | string>().as('lines'),
        eb.fn.sum<number | string>('l.qty').as('orderedQty'),
        sql<number | string>`sum(${got})`.as('receivedQty'),
        sql<number | string>`sum(case when ${got} <> 0 then 1 else 0 end)`.as('arrived'),
        sql<number | string>`sum(case when ${got} < l.qty then 1 else 0 end)`.as('short'),
        sql<number | string>`sum(case when ${got} > l.qty then 1 else 0 end)`.as('over'),
      ])
      .where('l.tenantId', '=', qctx.tenantId)
      .where('l.orderId', 'in', ids)
      .groupBy('l.orderId')
      .execute();
    for (const row of rows) {
      totals.set(row.orderId, {
        lines: Number(row.lines),
        orderedQty: Number(row.orderedQty),
        receivedQty: Number(row.receivedQty),
        arrived: Number(row.arrived),
        short: Number(row.short),
        over: Number(row.over),
      });
    }
    // The few orders with pieces sent back count those too, from their lines.
    const returned = [...(await sentBackHere(qctx, ids)).keys()];
    for (const [orderId, { lines }] of await goodsOf(qctx, returned)) {
      totals.set(orderId, totalsOf(lines));
    }
  }
  return totals;
}

const NO_LINES = totalsOf([]);

type RawOrder = Awaited<ReturnType<ReturnType<typeof storeOrders>['execute']>>[number];

function toOrder(row: RawOrder, totals: OrderTotals): Omit<OrderRow, 'overdueDays'> {
  const status = row.status as OrderStatus;
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    supplierId: row.supplierId,
    supplierName: row.supplierName,
    status,
    stage: stageOf(status, totals),
    lineCount: totals.lines,
    orderedQty: totals.orderedQty,
    receivedQty: totals.receivedQty,
    createdAt: Number(row.createdAt),
    orderedAt: row.orderedAt === null ? null : Number(row.orderedAt),
  };
}

/**
 * Each order with how long it has been overdue at `now`, judged by the days its supplier takes to
 * deliver here: the same days Perlu dipesan counts with (the owner's, else learned).
 */
async function withOverdue(
  qctx: Qctx,
  orders: readonly Omit<OrderRow, 'overdueDays'>[],
  now: number | null,
): Promise<OrderRow[]> {
  const waits = orders.some((order) => order.stage === 'ordered' && order.orderedAt !== null);
  const arrival = new Map<string, ArrivalDays>();
  if (waits && now !== null && qctx.storeId !== null) {
    const { sources } = await reorderSources(
      {
        db: qctx.db as unknown as Kysely<InventoryDatabase>,
        tenantId: qctx.tenantId,
        storeId: qctx.storeId,
      },
      { now, supplies: [supplierOrderSupplies] },
    );
    for (const source of sources) {
      if (source.kind === 'supplier') arrival.set(source.id, source.arrival);
    }
  }
  return orders.map((order) => {
    const takes = arrival.get(order.supplierId);
    return {
      ...order,
      overdueDays:
        order.stage === 'ordered' && order.orderedAt !== null && now !== null && takes !== undefined
          ? daysOverdue(order.orderedAt, takes, now)
          : null,
    };
  });
}

// ── listSuppliers ──────────────────────────────────────────────────────────────────────────────

export const listSuppliersInput = z
  .object({
    text: z.string().trim().max(120).default(''),
    includeArchived: z.boolean().default(false),
  })
  .strict();

/** A supplier `text` names: part of their name, or of their number when only a number is typed. */
export function supplierMatches(
  supplier: { readonly name: string; readonly phone: string | null },
  text: string,
): boolean {
  const wanted = normalizeText(text);
  const digits = /^[\d\s+().-]+$/.test(text) ? text.replace(/\D/g, '') : '';
  return (
    wanted === '' ||
    normalizeText(supplier.name).includes(wanted) ||
    // One or two digits are in nearly every number.
    (digits.length >= 3 && (supplier.phone ?? '').replace(/\D/g, '').includes(digits))
  );
}

/** The business's suppliers by name; `text` narrows by name or number. */
export async function listSuppliersHandler(
  input: z.output<typeof listSuppliersInput>,
  qctx: Qctx,
): Promise<QueryPage<SupplierRow>> {
  let query = qctx.db
    .selectFrom('purchasingSuppliers')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId);
  if (!input.includeArchived) query = query.where('archived', '=', 0);
  const rows = (await query.execute()).map((row) => ({
    id: row.id,
    name: row.name,
    phone: row.phone,
    note: row.note,
    archived: Number(row.archived) === 1,
    warrantyDays: row.warrantyDays === null ? null : Number(row.warrantyDays),
  }));
  return {
    rows: rows
      .filter((row) => supplierMatches(row, input.text))
      .sort((a, b) => a.name.localeCompare(b.name, 'id')),
    nextCursor: null,
  };
}

export const listSuppliersQuery = {
  name: 'listSuppliers',
  permission: INVENTORY_PERMISSION.receive,
  input: listSuppliersInput,
  handler: listSuppliersHandler,
} as const;

// ── listOrders ─────────────────────────────────────────────────────────────────────────────────

/** `open`: drafts and orders still waiting on parts; `done`: all in, or cancelled. */
export const ORDER_FILTERS = ['open', 'done'] as const;
export type OrderFilter = (typeof ORDER_FILTERS)[number];

const OPEN_STAGES: ReadonlySet<OrderStage> = new Set(['draft', 'ordered', 'partial']);

/** The columns an orders table sorts by. */
export const ORDER_COLUMNS = ['supplier', 'order', 'parts'] as const;
export type OrderColumn = (typeof ORDER_COLUMNS)[number];

export const listOrdersInput = z
  .object({
    filter: z.enum(ORDER_FILTERS).default('open'),
    supplierId: z.string().min(1).nullable().default(null),
    /** Any of these suppliers. */
    supplierIds: z.array(z.string().min(1)).max(100).default([]),
    /** Any of these stages. */
    stages: z.array(z.string().min(1).max(20)).max(10).default([]),
    /** Ordered (or, for a draft, started) on or after this time. */
    orderedFrom: z.number().int().nullable().default(null),
    /** Ordered (or started) before this time. */
    orderedBefore: z.number().int().nullable().default(null),
    /** The time now, to say which orders are overdue. */
    now: z.number().int().nonnegative().nullable().default(null),
    ...tableInputShape(ORDER_COLUMNS),
  })
  .strict();

/**
 * This store's orders, overdue ones first, then newest first. Open ones are drafts and orders with parts still to come; an
 * order that received more than it asked for is done (the owner sees it flagged on the order).
 */
export async function listOrdersHandler(
  input: z.output<typeof listOrdersInput>,
  qctx: Qctx,
): Promise<TablePage<OrderRow>> {
  let query = storeOrders(qctx);
  if (input.supplierId !== null) query = query.where('o.supplierId', '=', input.supplierId);
  if (input.supplierIds.length > 0) query = query.where('o.supplierId', 'in', input.supplierIds);
  // Drafts and cancelled orders are decided by status alone; placed ones need their receipts.
  query =
    input.filter === 'open'
      ? query.where('o.status', 'in', ['draft', 'ordered'])
      : query.where('o.status', 'in', ['ordered', 'cancelled']);
  const raw = await query.orderBy('o.createdAt', 'desc').orderBy('o.id', 'desc').execute();
  const totals = await orderTotalsOf(
    qctx,
    raw.map((row) => row.id),
  );
  const orders = (
    await withOverdue(
      qctx,
      raw.map((row) => toOrder(row, totals.get(row.id) ?? NO_LINES)),
      input.now,
    )
  ).filter((order) => orderKept(order, input, qctx.hasPermission(PURCHASING_PERMISSION.buy)));
  return tablePage(overdueFirst(orders), input, ORDER_TABLE, await shopSynonyms(qctx));
}

/** Overdue orders lead, the longest waited for first: they are the ones to chase. */
export function overdueFirst(orders: readonly OrderRow[]): readonly OrderRow[] {
  return [...orders].sort((a, b) => (b.overdueDays ?? 0) - (a.overdueDays ?? 0));
}

/**
 * Whether an order is in the list's tab and its stage and date facets. A draft has not gone to the
 * supplier, so only whoever buys sees it: nothing is on its way for a receiver to count in.
 */
export function orderKept(
  order: OrderRow,
  input: z.output<typeof listOrdersInput>,
  buys: boolean,
): boolean {
  if (order.stage === 'draft' && !buys) return false;
  if (OPEN_STAGES.has(order.stage) !== (input.filter === 'open')) return false;
  if (input.stages.length > 0 && !input.stages.includes(order.stage)) return false;
  const at = order.orderedAt ?? order.createdAt;
  return (
    (input.orderedFrom === null || at >= input.orderedFrom) &&
    (input.orderedBefore === null || at < input.orderedBefore)
  );
}

/** How an orders table searches and sorts: by supplier and order number, newest first. */
export const ORDER_TABLE = {
  id: (order: OrderRow) => order.id,
  document: (order: OrderRow) => ({ text: [order.supplierName], codes: [order.orderNumber] }),
  value: (order: OrderRow, column: OrderColumn) =>
    column === 'supplier'
      ? order.supplierName
      : column === 'order'
        ? (order.orderedAt ?? order.createdAt)
        : order.lineCount,
};

export const listOrdersQuery = {
  name: 'listOrders',
  permission: INVENTORY_PERMISSION.receive,
  input: listOrdersInput,
  handler: listOrdersHandler,
} as const;

// ── getOrder ───────────────────────────────────────────────────────────────────────────────────

export const getOrderInput = z
  .object({
    orderId: z.string().min(1),
    now: z.number().int().nonnegative().nullable().default(null),
  })
  .strict();

export async function getOrderHandler(
  input: z.output<typeof getOrderInput>,
  qctx: Qctx,
): Promise<QueryPage<OrderDetailRow>> {
  const row = await storeOrders(qctx).where('o.id', '=', input.orderId).executeTakeFirst();
  if (row === undefined) return { rows: [], nextCursor: null };
  const { lines, unordered } = (await goodsOf(qctx, [row.id])).get(row.id) ?? {
    lines: [],
    unordered: [],
  };
  const goods = orderGoods({ lines, unordered });
  const [order] = await withOverdue(qctx, [toOrder(row, totalsOf(lines))], input.now);
  const receipts = await qctx.db
    .selectFrom('purchasingReceipts')
    .selectAll()
    .where('tenantId', '=', qctx.tenantId)
    .where('orderId', '=', row.id)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  const receiptLines =
    receipts.length === 0
      ? []
      : await qctx.db
          .selectFrom('purchasingReceiptLines')
          .select(['receiptId', 'itemId', 'qty'])
          .where('tenantId', '=', qctx.tenantId)
          .where('orderId', '=', row.id)
          .orderBy('receiptId')
          .orderBy('position')
          .execute();
  const names = new Map(goods.map((line) => [line.itemId, line.name]));
  // Goods never ordered whose every delivery was voided are on neither list.
  const gone = [...new Set(receiptLines.map((line) => line.itemId))].filter((id) => !names.has(id));
  for (let i = 0; i < gone.length; i += 500) {
    const page = await orderItemsHandler({ itemIds: gone.slice(i, i + 500) }, qctx);
    for (const item of page.rows) names.set(item.id, item.name);
  }
  const people = await userNames(qctx.db, [
    row.createdBy,
    ...receipts.flatMap((r) => (r.voidedBy === null ? [r.userId] : [r.userId, r.voidedBy])),
  ]);
  const notaPhotos = await qctx.db
    .selectFrom('purchasingNotaPhotos')
    .select(['mediaId', 'addedAt', 'mediaSha256', 'mediaMime'])
    .where('tenantId', '=', qctx.tenantId)
    .where('orderId', '=', row.id)
    .orderBy('addedAt', 'desc')
    .orderBy('mediaId', 'desc')
    .execute();
  const supplierWords =
    lines.length === 0
      ? []
      : await qctx.db
          .selectFrom('purchasingSupplierWords')
          .select(['word', 'itemId'])
          .where('tenantId', '=', qctx.tenantId)
          .where('supplierId', '=', row.supplierId)
          .where(
            'itemId',
            'in',
            lines.map((line) => line.itemId),
          )
          .orderBy('word')
          .execute();

  return {
    rows: [
      {
        ...order!,
        supplierPhone: row.supplierPhone,
        note: row.note,
        createdBy: row.createdBy,
        createdByName: people.get(row.createdBy) ?? null,
        aiDrafted: (await aiDraftedIds(qctx.db, [row.id])).has(row.id),
        cancelledAt: row.cancelledAt === null ? null : Number(row.cancelledAt),
        cancelReason: row.cancelReason,
        lines,
        unordered,
        receipts: await Promise.all(
          receipts.map(async (receipt) => {
            const lines = receiptLines
              .filter((line) => line.receiptId === receipt.id)
              .map((line) => ({
                itemId: line.itemId,
                name: names.get(line.itemId) ?? '',
                qty: Number(line.qty),
              }));
            return {
              id: receipt.id,
              at: Number(receipt.at),
              userId: receipt.userId,
              userName: people.get(receipt.userId) ?? null,
              note: receipt.note,
              lines,
              voidedAt: receipt.voidedAt === null ? null : Number(receipt.voidedAt),
              reversible:
                receipt.voidedAt === null &&
                voidCoversReturned(lines, goods) &&
                (await isReversible(
                  qctx.db as unknown as Kysely<InventoryDatabase>,
                  { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '', sourceId: receipt.id },
                  lines,
                )),
              voidedByName:
                receipt.voidedBy === null ? null : (people.get(receipt.voidedBy) ?? null),
              voidReason: receipt.voidReason,
            };
          }),
        ),
        notaPhotos: notaPhotos.map((photo) => ({
          mediaId: photo.mediaId,
          addedAt: Number(photo.addedAt),
          ref: {
            kind: 'signed' as const,
            mediaId: photo.mediaId,
            sha256: photo.mediaSha256,
            mime: photo.mediaMime as MediaRefMime,
          },
        })),
        supplierWords,
      },
    ],
    nextCursor: null,
  };
}

export const getOrderQuery = {
  name: 'getOrder',
  permission: INVENTORY_PERMISSION.receive,
  input: getOrderInput,
  handler: getOrderHandler,
} as const;

// ── orderCosts ─────────────────────────────────────────────────────────────────────────────────

export const orderCostsInput = z.object({ orderId: z.string().min(1) }).strict();

/** What each part of each delivery on an order cost a piece, newest delivery first. */
export async function orderCostsHandler(
  input: z.output<typeof orderCostsInput>,
  qctx: Qctx,
): Promise<QueryPage<ReceiptCostRow>> {
  const rows = await (qctx.db as unknown as Kysely<InventoryDatabase & PurchasingDatabase>)
    .selectFrom('purchasingReceipts as r')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'r.id')
        .on('m.useKind', '=', 'purchase_receipt')
        .on('m.kind', '=', 'received'),
    )
    // A part that came without being ordered has no line: it is named by the parts list.
    .leftJoin('purchasingOrderLines as l', (join) =>
      join.onRef('l.orderId', '=', 'r.orderId').onRef('l.itemId', '=', 'm.itemId'),
    )
    .innerJoin('inventoryItems as i', 'i.id', 'm.itemId')
    .leftJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .select([
      'r.id as receiptId',
      'r.at',
      'm.id as movementId',
      'm.itemId',
      'l.itemName',
      'i.name as listName',
      'm.qty',
      'c.unitCost',
      'c.totalCost',
      'c.at as pricedAt',
    ])
    .where('r.tenantId', '=', qctx.tenantId)
    .where('r.storeId', '=', qctx.storeId)
    .where('m.storeId', '=', qctx.storeId)
    .where('r.orderId', '=', input.orderId)
    .where('r.voidedAt', 'is', null)
    .orderBy('r.at', 'desc')
    .orderBy('r.id', 'desc')
    .orderBy((eb) => eb.case().when('l.position', 'is', null).then(1).else(0).end())
    .orderBy('l.position')
    .orderBy('i.name')
    .execute();
  return {
    rows: rows.map((row) => ({
      receiptId: row.receiptId,
      at: Number(row.at),
      movementId: row.movementId,
      itemId: row.itemId,
      name: row.itemName ?? row.listName,
      qty: Number(row.qty),
      unitCost: row.unitCost === null ? null : Number(row.unitCost),
      totalCost: row.totalCost === null ? null : Number(row.totalCost),
      pricedAt: row.pricedAt === null ? null : Number(row.pricedAt),
    })),
    nextCursor: null,
  };
}

export const orderCostsQuery = {
  name: 'orderCosts',
  permission: INVENTORY_PERMISSION.readCost,
  input: orderCostsInput,
  handler: orderCostsHandler,
} as const;

// ── repricedDeliveries ────────────────────────────────────────────────────────────────────────

export const repricedDeliveriesInput = z
  .object({ movementIds: z.array(z.string().min(1)).max(500) })
  .strict();

export interface RepricedDeliveryRow {
  readonly movementId: string;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly supplierName: string;
  readonly itemName: string;
  readonly qty: number;
  /** A piece at the bill's price, as it stands now. */
  readonly unitCost: number;
  /** The price typed at receiving that the bill replaced. */
  readonly typedCost: number;
  readonly typedBy: string | null;
  readonly receivedAt: number;
}

/**
 * Deliveries of this store the server repriced to their bill over the price typed at receiving, for
 * the owner's Perlu dicek: the part, both prices, who typed the price, and the order.
 */
export async function repricedDeliveriesHandler(
  input: z.output<typeof repricedDeliveriesInput>,
  qctx: Qctx,
): Promise<QueryPage<RepricedDeliveryRow>> {
  if (input.movementIds.length === 0) return { rows: [], nextCursor: null };
  const rows = await (qctx.db as unknown as Kysely<InventoryDatabase & PurchasingDatabase>)
    .selectFrom('inventoryCosts as c')
    .innerJoin('inventoryMovements as m', (join) =>
      join.onRef('m.id', '=', 'c.movementId').onRef('m.tenantId', '=', 'c.tenantId'),
    )
    .innerJoin('purchasingReceipts as r', (join) =>
      join.onRef('r.id', '=', 'm.useId').on('m.useKind', '=', 'purchase_receipt'),
    )
    .innerJoin('purchasingOrders as o', 'o.id', 'r.orderId')
    .innerJoin('purchasingSuppliers as s', 's.id', 'o.supplierId')
    .leftJoin('purchasingOrderLines as l', (join) =>
      join.onRef('l.orderId', '=', 'r.orderId').onRef('l.itemId', '=', 'm.itemId'),
    )
    .innerJoin('inventoryItems as i', 'i.id', 'm.itemId')
    .select([
      'c.movementId',
      'o.id as orderId',
      'o.orderNumber',
      's.name as supplierName',
      'l.itemName',
      'i.name as listName',
      'm.qty',
      'c.unitCost',
      'c.replacedCost',
      'c.replacedBy',
      'r.at',
    ])
    .where('c.tenantId', '=', qctx.tenantId)
    .where('m.storeId', '=', qctx.storeId)
    .where('c.movementId', 'in', input.movementIds)
    .where('c.replacedCost', 'is not', null)
    .execute();
  const people = await userNames(
    qctx.db,
    rows.map((row) => row.replacedBy),
  );
  return {
    rows: rows.map((row) => ({
      movementId: row.movementId,
      orderId: row.orderId,
      orderNumber: row.orderNumber,
      supplierName: row.supplierName,
      itemName: row.itemName ?? row.listName,
      qty: Number(row.qty),
      unitCost: Number(row.unitCost),
      typedCost: Number(row.replacedCost),
      typedBy: row.replacedBy === null ? null : (people.get(row.replacedBy) ?? null),
      receivedAt: Number(row.at),
    })),
    nextCursor: null,
  };
}

export const repricedDeliveriesQuery = {
  name: 'repricedDeliveries',
  permission: INVENTORY_PERMISSION.readCost,
  input: repricedDeliveriesInput,
  handler: repricedDeliveriesHandler,
} as const;

// ── supplierWords ("Dari foto nota") ──────────────────────────────────────────────────────────

export const supplierWordsInput = z
  .object({
    supplierId: z.string().min(1),
    /** Nota lines folded by `notaWord`, as the words are kept. */
    words: z.array(z.string().min(1).max(MAX_NOTA_WORD)).max(MAX_ORDER_LINES),
  })
  .strict();

/** The parts this supplier's own words named on earlier receipts, for the words asked about. */
export async function supplierWordsHandler(
  input: z.output<typeof supplierWordsInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly word: string; readonly itemId: string }>> {
  if (input.words.length === 0) return { rows: [], nextCursor: null };
  const rows = await qctx.db
    .selectFrom('purchasingSupplierWords')
    .select(['word', 'itemId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('supplierId', '=', input.supplierId)
    .where('word', 'in', input.words)
    .orderBy('word')
    .execute();
  return { rows, nextCursor: null };
}

export const supplierWordsQuery = {
  name: 'supplierWords',
  permission: PURCHASING_PERMISSION.buy,
  input: supplierWordsInput,
  handler: supplierWordsHandler,
} as const;

// ── orderItems (the commands' read of the parts list) ─────────────────────────────────────────

export const orderItemsInput = z.object({ itemIds: z.array(z.string().min(1)).max(500) }).strict();

/** The parts an order names, from the business's list: what each is called now. */
export async function orderItemsHandler(
  input: z.output<typeof orderItemsInput>,
  qctx: Qctx,
): Promise<
  QueryPage<{
    readonly id: string;
    readonly name: string;
    readonly archived: boolean;
    /** Its "Satuan beli", for a line written in packs. */
    readonly pack: ItemPack | null;
  }>
> {
  if (input.itemIds.length === 0) return { rows: [], nextCursor: null };
  const rows = await (qctx.db as unknown as Kysely<InventoryDatabase>)
    .selectFrom('inventoryItems')
    .select(['id', 'name', 'archived', 'packName', 'packSize'])
    .where('tenantId', '=', qctx.tenantId)
    .where('id', 'in', input.itemIds)
    .execute();
  return {
    rows: rows.map((row) => ({
      id: row.id,
      name: row.name,
      archived: Number(row.archived) === 1,
      pack: packOf(row),
    })),
    nextCursor: null,
  };
}

export const orderItemsQuery = {
  name: 'orderItems',
  permission: PURCHASING_PERMISSION.buy,
  input: orderItemsInput,
  handler: orderItemsHandler,
} as const;

// ── receiptOrders ──────────────────────────────────────────────────────────────────────────────

export const receiptOrdersInput = z
  .object({ receiptIds: z.array(z.string().min(1)).max(500) })
  .strict();

/** The order each delivery of this store was received on, for a flag that names the delivery. */
export async function receiptOrdersHandler(
  input: z.output<typeof receiptOrdersInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly receiptId: string; readonly orderId: string }>> {
  if (input.receiptIds.length === 0) return { rows: [], nextCursor: null };
  const rows = await qctx.db
    .selectFrom('purchasingReceipts as r')
    .innerJoin('purchasingOrders as o', 'o.id', 'r.orderId')
    .select(['r.id as receiptId', 'r.orderId'])
    .where('r.tenantId', '=', qctx.tenantId)
    .where('o.storeId', '=', qctx.storeId)
    .where('r.id', 'in', input.receiptIds)
    .execute();
  return { rows, nextCursor: null };
}

export const receiptOrdersQuery = {
  name: 'receiptOrders',
  permission: PURCHASING_PERMISSION.buy,
  input: receiptOrdersInput,
  handler: receiptOrdersHandler,
} as const;

// ── nextOrderNumber ────────────────────────────────────────────────────────────────────────────

export const nextOrderNumberInput = z.object({ deviceId: z.string().min(1) }).strict();

/**
 * The next `PO-<device code>-<counter>` for this device: one past the highest this store has with
 * the code, so two devices sharing a code still avoid a duplicate once they have synced.
 */
export async function nextOrderNumberHandler(
  input: z.output<typeof nextOrderNumberInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly orderNumber: string }>> {
  const prefix = `PO-${deviceCode(input.deviceId)}-`;
  const row = await qctx.db
    .selectFrom('purchasingOrders')
    .select(
      // As repair's ticket counter: only well-formed numbers (4 to 9 digits after the prefix) count.
      sql<
        number | null
      >`MAX(CASE WHEN length(order_number) BETWEEN 11 AND 16 AND substr(order_number, 8) NOT GLOB '*[^0-9]*' THEN CAST(substr(order_number, 8) AS INTEGER) END)`.as(
        'counter',
      ),
    )
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where(sql<string>`substr(order_number, 1, 7)`, '=', prefix)
    .executeTakeFirst();
  const refused = await highestRefusedCounter(
    qctx.db,
    [PURCHASING_OP.orderDrafted],
    'orderNumber',
    prefix,
  );
  const highest = Math.max(Number(row?.counter ?? 0), refused);
  return {
    rows: [{ orderNumber: `${prefix}${String(highest + 1).padStart(4, '0')}` }],
    nextCursor: null,
  };
}

export const nextOrderNumberQuery = {
  name: 'nextOrderNumber',
  permission: PURCHASING_PERMISSION.buy,
  input: nextOrderNumberInput,
  handler: nextOrderNumberHandler,
} as const;
