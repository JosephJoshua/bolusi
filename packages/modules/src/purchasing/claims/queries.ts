// The supplier claim queries: what this store can still claim ("Siap diklaim"), a part's own
// warranty days, and how a return travels. Claimable pieces are worked out on every read by
// claimable.ts from stock's movements; nothing here is stored.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import type { QueryContext, QueryPage } from '@bolusi/core';
import { zMediaRef, type MediaRef } from '@bolusi/schemas';

import { supplierFaultStock, type MovementRow } from '../../inventory/queries.js';
import type { InventoryDatabase } from '../../inventory/schema.js';
import { MONEY_PERMISSION } from '../../money/constants.js';
import { SALES_PERMISSION } from '../../sales/constants.js';
import type { SalesDatabase } from '../../sales/schema.js';
import { PURCHASING_PERMISSION } from '../constants.js';
import type { PurchasingDatabase } from '../schema.js';
import { claimableLots } from './claimable.js';
import { standingShipping } from './operations.js';

type Qctx = QueryContext<PurchasingDatabase>;

/** Where a claimable piece came from: the servisan it was put back from, or the sale it came back on. */
export interface ClaimSource {
  readonly kind: 'repair_ticket' | 'sale';
  /** The servisan's or the sale's id, to open it. */
  readonly id: string;
  /** Its number. */
  readonly label: string;
}

/** Claimable pieces of one part from one move into Rusak. */
export interface ClaimLotRow {
  readonly movementId: string;
  readonly itemId: string;
  readonly itemName: string;
  readonly qty: number;
  /** When they went into Rusak, and who put them there. */
  readonly at: number;
  readonly userName: string | null;
  /** Who delivered the part last before that; null when no delivery is on record. */
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly deliveredAt: number | null;
  /** The last moment the supplier's warranty covers; null when unknown. */
  readonly deadline: number | null;
  readonly source: ClaimSource | null;
  readonly note: string | null;
  readonly photo: MediaRef | null;
}

/** The sale each warranty swap was made on, for whoever reads sales; empty otherwise. */
async function salesOfClaims(qctx: Qctx, lots: readonly MovementRow[]) {
  const claimIds = lots.flatMap((lot) =>
    lot.useKind === 'warranty' && lot.useId !== null ? [lot.useId] : [],
  );
  if (claimIds.length === 0 || !qctx.hasPermission(SALES_PERMISSION.read)) {
    return new Map<string, string>();
  }
  const rows = await (qctx.db as unknown as Kysely<SalesDatabase>)
    .selectFrom('salesWarrantyClaims')
    .select(['id', 'saleId'])
    .where('tenantId', '=', qctx.tenantId)
    .where('id', 'in', claimIds)
    .execute();
  return new Map(rows.map((row) => [row.id, row.saleId]));
}

function sourceOf(lot: MovementRow, sales: ReadonlyMap<string, string>): ClaimSource | null {
  if (lot.useId === null || lot.useLabel === null) return null;
  if (lot.useKind === 'repair_ticket') {
    return { kind: 'repair_ticket', id: lot.useId, label: lot.useLabel };
  }
  if (lot.useKind === 'sale') return { kind: 'sale', id: lot.useId, label: lot.useLabel };
  if (lot.useKind === 'warranty') {
    const saleId = sales.get(lot.useId);
    return saleId === undefined ? null : { kind: 'sale', id: saleId, label: lot.useLabel };
  }
  return null;
}

/**
 * Every claimable lot at this store, soonest deadline first (those with none last). The lists and
 * Perlu dicek both read this one answer.
 */
export async function claimableHandler(
  _input: Record<string, never>,
  qctx: Qctx,
): Promise<QueryPage<ClaimLotRow>> {
  const stock = await supplierFaultStock(qctx as unknown as QueryContext<InventoryDatabase>);
  if (stock.length === 0) return { rows: [], nextCursor: null };
  const receiptIds = [...new Set(stock.flatMap((part) => part.deliveries.map((d) => d.receiptId)))];
  const [receipts, suppliers, itemDays] = await Promise.all([
    receiptIds.length === 0
      ? []
      : qctx.db
          .selectFrom('purchasingReceipts as r')
          .innerJoin('purchasingOrders as o', 'o.id', 'r.orderId')
          .select(['r.id', 'o.supplierId'])
          .where('r.tenantId', '=', qctx.tenantId)
          .where('r.storeId', '=', qctx.storeId)
          .where('r.voidedAt', 'is', null)
          .where('r.id', 'in', receiptIds)
          .execute(),
    qctx.db
      .selectFrom('purchasingSuppliers')
      .select(['id', 'name', 'warrantyDays'])
      .where('tenantId', '=', qctx.tenantId)
      .execute(),
    qctx.db
      .selectFrom('purchasingItemWarranties')
      .select(['itemId', 'days'])
      .where('tenantId', '=', qctx.tenantId)
      .where(
        'itemId',
        'in',
        stock.map((part) => part.item.id),
      )
      .execute(),
  ]);
  const supplierOfReceipt = new Map(receipts.map((row) => [row.id, row.supplierId]));
  const supplierById = new Map(suppliers.map((row) => [row.id, row]));
  const daysOfItem = new Map(itemDays.map((row) => [row.itemId, row.days]));
  const sales = await salesOfClaims(
    qctx,
    stock.flatMap((part) => part.lots),
  );
  const rows = stock.flatMap((part) => {
    const own = daysOfItem.get(part.item.id) ?? null;
    const lots = claimableLots({
      rusak: part.item.rusak,
      lots: part.lots,
      sent: part.sent,
      // A voided delivery never happened: its receipt is not among those read.
      deliveries: part.deliveries.flatMap((delivery) => {
        const supplierId = supplierOfReceipt.get(delivery.receiptId);
        return supplierId === undefined ? [] : [{ at: delivery.at, supplierId }];
      }),
      daysOf: (supplierId) =>
        own ?? (supplierById.get(supplierId)?.warrantyDays as number | null | undefined) ?? null,
    });
    return lots.map((lot): ClaimLotRow => {
      const movement = part.lots.find((row) => row.id === lot.movementId)!;
      return {
        movementId: lot.movementId,
        itemId: part.item.id,
        itemName: part.item.name,
        qty: lot.qty,
        at: lot.at,
        userName: movement.userName,
        supplierId: lot.supplierId,
        supplierName:
          lot.supplierId === null ? null : (supplierById.get(lot.supplierId)?.name ?? null),
        deliveredAt: lot.deliveredAt,
        deadline: lot.deadline,
        source: sourceOf(movement, sales),
        note: movement.note,
        photo: movement.photo,
      };
    });
  });
  const last = Number.MAX_SAFE_INTEGER;
  rows.sort(
    (a, b) =>
      (a.deadline ?? last) - (b.deadline ?? last) ||
      a.itemName.localeCompare(b.itemName) ||
      a.at - b.at,
  );
  return { rows, nextCursor: null };
}

export const claimableQuery = {
  name: 'claimable',
  permission: PURCHASING_PERMISSION.buy,
  input: z.object({}).strict(),
  handler: claimableHandler,
} as const;

// ── a part's own days ──────────────────────────────────────────────────────────────────────────

export const itemWarrantyInput = z.object({ itemId: z.string().min(1) }).strict();

/** A part's own supplier warranty days; null while it follows its supplier's. */
export async function itemWarrantyHandler(
  input: z.output<typeof itemWarrantyInput>,
  qctx: Qctx,
): Promise<QueryPage<{ readonly days: number | null }>> {
  const row = await qctx.db
    .selectFrom('purchasingItemWarranties')
    .select('days')
    .where('tenantId', '=', qctx.tenantId)
    .where('itemId', '=', input.itemId)
    .executeTakeFirst();
  const days = row?.days ?? null;
  return { rows: [{ days: days === null ? null : Number(days) }], nextCursor: null };
}

export const itemWarrantyQuery = {
  name: 'itemWarranty',
  permission: PURCHASING_PERMISSION.buy,
  input: itemWarrantyInput,
  handler: itemWarrantyHandler,
} as const;

// ── how a return travels ───────────────────────────────────────────────────────────────────────

export interface ReturnShippingRow {
  readonly courier: string | null;
  readonly resi: string | null;
  readonly photo: MediaRef | null;
  /** Shipping paid from a drawer, as Kas holds it; null when none stands. */
  readonly paid: { readonly entryId: string; readonly amount: number } | null;
}

function photoOf(json: string | null): MediaRef | null {
  if (json === null) return null;
  try {
    const parsed = zMediaRef.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const returnShippingInput = z.object({ returnId: z.string().min(1) }).strict();

/**
 * A return's courier, resi and shipping cost. Whoever reads Kas sees a cost cancelled there drop
 * off; anyone else sees it as recorded.
 */
export async function returnShippingHandler(
  input: z.output<typeof returnShippingInput>,
  qctx: Qctx,
): Promise<QueryPage<ReturnShippingRow>> {
  const tracking = await qctx.db
    .selectFrom('purchasingReturnTracking')
    .select(['courier', 'resi', 'photoJson'])
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId)
    .where('returnId', '=', input.returnId)
    .executeTakeFirst();
  const scope = { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' };
  const paid = qctx.hasPermission(MONEY_PERMISSION.read)
    ? await standingShipping(qctx.db, scope, input.returnId)
    : (
        await qctx.db
          .selectFrom('purchasingReturnShipping')
          .select(['id', 'amount'])
          .where('tenantId', '=', qctx.tenantId)
          .where('storeId', '=', qctx.storeId)
          .where('returnId', '=', input.returnId)
          .orderBy('paidAt', 'desc')
          .execute()
      ).map((row) => ({ id: row.id, amount: Number(row.amount) }));
  const last = paid.at(-1) ?? null;
  return {
    rows: [
      {
        courier: tracking?.courier ?? null,
        resi: tracking?.resi ?? null,
        photo: photoOf(tracking?.photoJson ?? null),
        paid: last === null ? null : { entryId: last.id, amount: last.amount },
      },
    ],
    nextCursor: null,
  };
}

export const returnShippingQuery = {
  name: 'returnShipping',
  permission: PURCHASING_PERMISSION.buy,
  input: returnShippingInput,
  handler: returnShippingHandler,
} as const;
