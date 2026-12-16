// What a part bought on an order cost a piece, by its bills: the price on the nota plus its share
// of the nota's ongkir and other charges, spread by value (ERPNext's landed cost default). Several
// standing bills for one order count together, weighted by how many each billed. The bill and
// receive commands write it to the order's deliveries as their price (`inventory.stock_costed`), so
// the store's average cost (inventory/cost.ts) takes in what the parts really cost.
import type { Kysely } from 'kysely';
import { z } from 'zod';

import {
  DomainError,
  isNotHereCode,
  type CommandContext,
  type OpDraft,
  type QueryContext,
  type QueryPage,
} from '@bolusi/core';

import { stockCostedOp } from '../../inventory/commands.js';
import { INVENTORY_PERMISSION, MAX_UNIT_COST } from '../../inventory/constants.js';
import { costOfPieces, shareOf } from '../../inventory/cost.js';
import { PURCHASING_PERMISSION } from '../constants.js';
import { orderCostsQuery } from '../queries.js';
import type { InventoryDatabase } from '../../inventory/schema.js';
import type { PurchasingDatabase } from '../schema.js';
import { billOngkir } from './applier.js';

export interface LandedLine {
  readonly itemId: string;
  /** In `pack`s when the line has one, else in pieces. */
  readonly qty: number;
  /** Whole rupiah for one of `qty`. */
  readonly unitPrice: number;
  /** The pack the nota was written in, as the bill payload carries it; absent or null = pieces. */
  readonly pack?: { readonly size: number } | null | undefined;
}

/** How many pieces a bill line brings: its count times what each pack holds. */
export function linePieces(line: Pick<LandedLine, 'qty' | 'pack'>): number {
  return line.qty * (line.pack?.size ?? 1);
}

export interface LandedBill {
  /** Ongkir and other charges on the nota, as a bill's payload carries them. */
  readonly charges: number;
  /** The discount taken off the whole nota, as a bill's payload carries it; absent is none. */
  readonly discount?: number | undefined;
  readonly lines: readonly LandedLine[];
}

/** What the bills charged for one part in all, for how many pieces, and so a piece. */
export interface LandedCost {
  /** Whole rupiah for all the pieces billed: the nota's price plus their share of the charges. */
  readonly cost: number;
  readonly pieces: number;
  /** `cost ÷ pieces`, half up: what a piece shows at. */
  readonly unitCost: number;
}

/** Each part's cost from `bills`, leaving out a cost no stock price can hold. */
export function storableCosts(bills: readonly LandedBill[]): ReadonlyMap<string, LandedCost> {
  return new Map([...landedTotals(bills)].filter(([, cost]) => cost.unitCost <= MAX_UNIT_COST));
}

/**
 * What one delivery of a part cost in all, when `before` of its pieces came in earlier deliveries:
 * its pieces' share of what the bills charged, each delivery taking its share in turn, so the
 * deliveries add up to the bills to the rupiah. Pieces past what was billed come at a piece's price.
 */
export function deliveryCost(landed: LandedCost, before: number, qty: number): number {
  const upTo = (pieces: number): number =>
    pieces <= 0
      ? 0
      : pieces >= landed.pieces
        ? landed.cost + (pieces - landed.pieces) * landed.unitCost
        : shareOf(landed.cost, pieces, landed.pieces);
  return upTo(before + qty) - upTo(before);
}

/**
 * Each part's cost a piece across `bills`: what the nota charged for it plus its share of the
 * charges less the discount. They go by each line's value; on a bill whose parts are all free they
 * go by how many pieces.
 */
export function landedCosts(bills: readonly LandedBill[]): ReadonlyMap<string, number> {
  return new Map([...landedTotals(bills)].map(([itemId, cost]) => [itemId, cost.unitCost]));
}

/** Each part's cost across `bills`, in all and a piece (`landedCosts`). */
export function landedTotals(bills: readonly LandedBill[]): ReadonlyMap<string, LandedCost> {
  // Per part, rupiah and pieces summed over the bills: costs in whole rupiah until the last step.
  const totals = new Map<string, { cost: number; pieces: number }>();
  for (const bill of bills) {
    const value = bill.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
    const pieces = bill.lines.reduce((sum, line) => sum + linePieces(line), 0);
    // What the nota adds to its parts in all; below 0 when its discount is the larger.
    const adds = bill.charges - (bill.discount ?? 0);
    for (const line of bill.lines) {
      const share =
        adds === 0
          ? 0
          : value > 0
            ? (adds * line.qty * line.unitPrice) / value
            : (adds * linePieces(line)) / pieces;
      const sum = totals.get(line.itemId) ?? { cost: 0, pieces: 0 };
      totals.set(line.itemId, {
        cost: sum.cost + line.qty * line.unitPrice + share,
        pieces: sum.pieces + linePieces(line),
      });
    }
  }
  return new Map(
    [...totals].map(([itemId, sum]) => {
      const cost = Math.round(sum.cost);
      return [
        itemId,
        { cost, pieces: sum.pieces, unitCost: costOfPieces(cost, sum.pieces).unitCost },
      ];
    }),
  );
}

// ── the order's standing bills ─────────────────────────────────────────────────────────────────

export const orderBillsInput = z
  .object({
    orderId: z.string().min(1),
    /** A bill being replaced (an edit) or withdrawn (a void): left out of what stands. */
    except: z.string().min(1).nullable().default(null),
  })
  .strict();

export interface OrderBillRow extends LandedBill {
  readonly billId: string;
}

/**
 * The order's standing bills in one store, each with its lines; `except` is a bill being replaced
 * or withdrawn. Takes any reader, so the server pricing a delivery reads them as a device does.
 */
export async function loadOrderBills(
  db: Kysely<PurchasingDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  orderId: string,
  except: string | null = null,
): Promise<OrderBillRow[]> {
  let bills = db
    .selectFrom('purchasingBills')
    .select(['id', 'charges', 'discount'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('orderId', '=', orderId)
    .where('status', '=', 'open');
  if (except !== null) bills = bills.where('id', '!=', except);
  const rows = await bills.orderBy('id').execute();
  if (rows.length === 0) return [];
  const lines = await db
    .selectFrom('purchasingBillLines')
    .select(['billId', 'itemId', 'qty', 'unitPrice', 'packSize'])
    .where('tenantId', '=', scope.tenantId)
    .where(
      'billId',
      'in',
      rows.map((row) => row.id),
    )
    .orderBy('billId')
    .orderBy('position')
    .execute();
  return rows.map((row) => ({
    billId: row.id,
    // The row's `charges` has the discount taken off (applier.ts `billAdds`): apart again here.
    charges: billOngkir({ charges: Number(row.charges), discount: Number(row.discount) }),
    discount: Number(row.discount),
    lines: lines
      .filter((line) => line.billId === row.id)
      .map((line) => ({
        itemId: line.itemId,
        qty: Number(line.qty),
        unitPrice: Number(line.unitPrice),
        pack: { size: Number(line.packSize) },
      })),
  }));
}

/** One delivery of a part on an order: its stock movement and how many came. */
export interface OrderDelivery {
  readonly movementId: string;
  readonly receiptId: string;
  readonly at: number;
  readonly itemId: string;
  readonly qty: number;
}

/**
 * What each delivery cost in all by `landed`, the order's deliveries taking their share of each part
 * in the order they came (`deliveryCost`); a part no bill names is left out.
 */
export function deliveryCosts(
  landed: ReadonlyMap<string, LandedCost>,
  deliveries: readonly OrderDelivery[],
): ReadonlyMap<string, { readonly itemId: string; readonly qty: number; readonly total: number }> {
  const ordered = [...deliveries].sort((a, b) =>
    a.at === b.at
      ? a.receiptId < b.receiptId
        ? -1
        : a.receiptId > b.receiptId
          ? 1
          : 0
      : a.at - b.at,
  );
  const before = new Map<string, number>();
  const out = new Map<string, { itemId: string; qty: number; total: number }>();
  for (const delivery of ordered) {
    const cost = landed.get(delivery.itemId);
    const earlier = before.get(delivery.itemId) ?? 0;
    before.set(delivery.itemId, earlier + delivery.qty);
    if (cost === undefined) continue;
    out.set(delivery.movementId, {
      itemId: delivery.itemId,
      qty: delivery.qty,
      total: deliveryCost(cost, earlier, delivery.qty),
    });
  }
  return out;
}

/**
 * What the order's standing bills say one delivery of a part cost, in all and a piece, or null when
 * none names it or the delivery is not on the order.
 */
export async function landedCostOf(
  db: Kysely<InventoryDatabase & PurchasingDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  orderId: string,
  movementId: string,
): Promise<{ readonly unitCost: number; readonly totalCost: number | null } | null> {
  const landed = storableCosts(
    await loadOrderBills(db as unknown as Kysely<PurchasingDatabase>, scope, orderId),
  );
  const deliveries = await db
    .selectFrom('purchasingReceipts as r')
    .innerJoin('inventoryMovements as m', (join) =>
      join
        .onRef('m.useId', '=', 'r.id')
        .on('m.useKind', '=', 'purchase_receipt')
        .on('m.kind', '=', 'received'),
    )
    .select(['m.id as movementId', 'r.id as receiptId', 'r.at', 'm.itemId', 'm.qty'])
    .where('r.tenantId', '=', scope.tenantId)
    .where('r.storeId', '=', scope.storeId)
    .where('m.storeId', '=', scope.storeId)
    .where('r.orderId', '=', orderId)
    .where('r.voidedAt', 'is', null)
    .execute();
  const priced = deliveryCosts(
    landed,
    deliveries.map((row) => ({ ...row, at: Number(row.at), qty: Number(row.qty) })),
  ).get(movementId);
  return priced === undefined ? null : costOfPieces(priced.total, priced.qty);
}

async function orderBillsHandler(
  input: z.output<typeof orderBillsInput>,
  qctx: QueryContext<PurchasingDatabase>,
): Promise<QueryPage<OrderBillRow>> {
  const rows = await loadOrderBills(
    qctx.db as Kysely<PurchasingDatabase>,
    { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' },
    input.orderId,
    input.except,
  );
  return { rows, nextCursor: null };
}

export const orderBillsQuery = {
  name: 'orderBills',
  permission: PURCHASING_PERMISSION.bills,
  input: orderBillsInput,
  handler: orderBillsHandler,
} as const;

// ── pricing the order's deliveries ─────────────────────────────────────────────────────────────

/** A read's rows, or null when this device does not hold that data (least-privilege sync). */
async function rowsHere<T>(read: Promise<QueryPage<T>>): Promise<readonly T[] | null> {
  try {
    return (await read).rows;
  } catch (cause) {
    if (cause instanceof DomainError && isNotHereCode(cause.code)) return null;
    throw cause;
  }
}

/** Whether `ctx`'s person may price deliveries and read what they cost. */
function mayPrice(ctx: CommandContext): boolean {
  const may = (permission: string) => ctx.colleagueHasPermission(ctx.userId, permission);
  return may(INVENTORY_PERMISSION.receive) && may(INVENTORY_PERMISSION.readCost);
}

/**
 * What the order's standing bills say each part cost and how many of it came before, for a new
 * delivery: empty for someone who may not read bills and costs, or on a device that holds no bills.
 */
export async function billedCosts(
  ctx: CommandContext,
  orderId: string,
): Promise<ReadonlyMap<string, { readonly landed: LandedCost; readonly before: number }>> {
  if (!mayPrice(ctx) || !ctx.colleagueHasPermission(ctx.userId, PURCHASING_PERMISSION.bills)) {
    return new Map();
  }
  const bills = await rowsHere(ctx.query(orderBillsQuery, { orderId, except: null }));
  const landed = storableCosts(bills ?? []);
  if (landed.size === 0) return new Map();
  const receipts = (await rowsHere(ctx.query(orderCostsQuery, { orderId }))) ?? [];
  return new Map(
    [...landed].map(([itemId, cost]) => [
      itemId,
      {
        landed: cost,
        before: receipts
          .filter((row) => row.itemId === itemId)
          .reduce((sum, row) => sum + row.qty, 0),
      },
    ]),
  );
}

/**
 * The price ops that bring each delivered part on `orderId` to what its bills say it cost, given
 * the bills that will stand once this command's ops apply. A part no standing bill names keeps the
 * price it has: a price is corrected, never taken away. Someone who may not price deliveries, or a
 * device that holds no costs, leaves the prices as they are.
 */
export async function priceDeliveriesOps(
  ctx: CommandContext,
  orderId: string,
  bills: readonly LandedBill[],
): Promise<OpDraft[]> {
  if (!mayPrice(ctx)) return [];
  const landed = storableCosts(bills);
  if (landed.size === 0) return [];
  const receipts = (await rowsHere(ctx.query(orderCostsQuery, { orderId }))) ?? [];
  const priced = deliveryCosts(landed, receipts);
  return receipts.flatMap((receipt) => {
    const cost = priced.get(receipt.movementId);
    if (cost === undefined) return [];
    const now = costOfPieces(cost.total, cost.qty);
    return now.unitCost === receipt.unitCost && now.totalCost === receipt.totalCost
      ? []
      : [
          stockCostedOp(ctx, {
            movementId: receipt.movementId,
            itemId: receipt.itemId,
            qty: cost.qty,
            totalCost: cost.total,
          }),
        ];
  });
}
