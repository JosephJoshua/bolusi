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
import { PURCHASING_PERMISSION } from '../constants.js';
import { orderCostsQuery } from '../queries.js';
import type { PurchasingDatabase } from '../schema.js';

export interface LandedLine {
  readonly itemId: string;
  readonly qty: number;
  readonly unitPrice: number;
}

export interface LandedBill {
  readonly charges: number;
  readonly lines: readonly LandedLine[];
}

/** Each part's cost from `bills`, leaving out a cost no stock price can hold. */
export function storableCosts(bills: readonly LandedBill[]): ReadonlyMap<string, number> {
  return new Map([...landedCosts(bills)].filter(([, cost]) => cost <= MAX_UNIT_COST));
}

/** total ÷ pieces in whole rupiah, half up, in integers (as the average cost rounds). */
function rounded(total: number, pieces: number): number {
  return Math.floor((2 * total + pieces) / (2 * pieces));
}

/**
 * Each part's cost a piece across `bills`: what the nota charged for it plus its share of the
 * charges. A bill's charges go by each line's value; on a bill whose parts are all free they go by
 * how many pieces.
 */
export function landedCosts(bills: readonly LandedBill[]): ReadonlyMap<string, number> {
  // Per part, rupiah and pieces summed over the bills: costs in whole rupiah until the last step.
  const totals = new Map<string, { cost: number; pieces: number }>();
  for (const bill of bills) {
    const value = bill.lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
    const pieces = bill.lines.reduce((sum, line) => sum + line.qty, 0);
    for (const line of bill.lines) {
      const share =
        bill.charges === 0
          ? 0
          : value > 0
            ? (bill.charges * line.qty * line.unitPrice) / value
            : (bill.charges * line.qty) / pieces;
      const sum = totals.get(line.itemId) ?? { cost: 0, pieces: 0 };
      totals.set(line.itemId, {
        cost: sum.cost + line.qty * line.unitPrice + share,
        pieces: sum.pieces + line.qty,
      });
    }
  }
  return new Map(
    [...totals].map(([itemId, sum]) => [itemId, rounded(Math.round(sum.cost), sum.pieces)]),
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
    .select(['id', 'charges'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('orderId', '=', orderId)
    .where('status', '=', 'open');
  if (except !== null) bills = bills.where('id', '!=', except);
  const rows = await bills.orderBy('id').execute();
  if (rows.length === 0) return [];
  const lines = await db
    .selectFrom('purchasingBillLines')
    .select(['billId', 'itemId', 'qty', 'unitPrice'])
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
    charges: Number(row.charges),
    lines: lines
      .filter((line) => line.billId === row.id)
      .map((line) => ({
        itemId: line.itemId,
        qty: Number(line.qty),
        unitPrice: Number(line.unitPrice),
      })),
  }));
}

/** What the order's standing bills say one part cost a piece, or null when none names it. */
export async function landedCostOf(
  db: Kysely<PurchasingDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  orderId: string,
  itemId: string,
): Promise<number | null> {
  return storableCosts(await loadOrderBills(db, scope, orderId)).get(itemId) ?? null;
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
 * What the order's standing bills say each part cost, for a receipt: empty for someone who may not
 * read bills and costs, or on a device that holds no bills.
 */
export async function billedCosts(
  ctx: CommandContext,
  orderId: string,
): Promise<ReadonlyMap<string, number>> {
  if (!mayPrice(ctx) || !ctx.colleagueHasPermission(ctx.userId, PURCHASING_PERMISSION.bills)) {
    return new Map();
  }
  const bills = await rowsHere(ctx.query(orderBillsQuery, { orderId, except: null }));
  return storableCosts(bills ?? []);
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
  return receipts.flatMap((receipt) => {
    const cost = landed.get(receipt.itemId);
    return cost === undefined || cost === receipt.unitCost
      ? []
      : [
          stockCostedOp(ctx, {
            movementId: receipt.movementId,
            itemId: receipt.itemId,
            unitCost: cost,
          }),
        ];
  });
}
