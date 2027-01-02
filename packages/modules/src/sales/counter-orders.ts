// "Kirim ke kasir" (product-scope.md, "Orders sent to the cashier"): a salesperson enters what a
// customer wants on their own phone, and the cashier opens it from a live list and takes the money.
// An order moves no stock and no money: the sale made from it does, as any sale.
import { z } from 'zod';

import type {
  ProjectionApplier,
  ProjectionTableManifest,
  QueryContext,
  QueryPage,
} from '@bolusi/core';
import { storeDayBounds, zMsEpoch, zUuid } from '@bolusi/schemas';

import { canonicalJson } from '../shared/canonical-json.js';
import { userNames } from '../shared/user-names.js';
import { SALES_COUNTER_ORDER_ENTITY, SALES_PERMISSION } from './constants.js';
import { counterOrderStatus, type CounterOrderClosed, type CounterOrderStatus } from './machine.js';
import type {
  CounterOrderClosedPayload,
  CounterOrderSentPayload,
  CounterOrderTakenPayload,
} from './operations.js';
import type { SalesDatabase } from './schema.js';

type Applier = ProjectionApplier<SalesDatabase>;

export const salesCounterOrdersTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    customer_id: 'text',
    category_id: 'text',
    lines: 'text',
    total: 'integer',
    sent_by: 'text',
    sent_at: 'integer',
    taken_by: 'text',
    taken_at: 'integer',
    released_at: 'integer',
    closed_by: 'text',
    closed_at: 'integer',
    close_why: 'text',
  },
  primaryKey: ['id'],
  entityType: SALES_COUNTER_ORDER_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
};

export const counterOrderSentApplier: Applier = async (db, op) => {
  const { customerId, categoryId, lines, total } = op.payload as unknown as CounterOrderSentPayload;
  await db
    .insertInto('salesCounterOrders')
    .values({
      id: op.entityId,
      tenantId: op.tenantId,
      storeId: op.storeId!,
      customerId,
      categoryId,
      lines: canonicalJson(lines),
      total,
      sentBy: op.userId,
      sentAt: op.timestamp,
      takenBy: null,
      takenAt: null,
      releasedAt: null,
      closedBy: null,
      closedAt: null,
      closeWhy: null,
    })
    .execute();
};

/**
 * The cashier who opened it last is the one shown, until they put it back. Who that was stays on
 * record, and nobody puts back what another has opened since.
 */
export const counterOrderTakenApplier: Applier = async (db, op) => {
  const { released } = op.payload as unknown as CounterOrderTakenPayload;
  const order = db
    .updateTable('salesCounterOrders')
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('closedAt', 'is', null);
  await (
    released
      ? order.set({ releasedAt: op.timestamp }).where('takenBy', '=', op.userId)
      : order.set({ takenBy: op.userId, takenAt: op.timestamp, releasedAt: null })
  ).execute();
};

export const counterOrderClosedApplier: Applier = async (db, op) => {
  const { why } = op.payload as unknown as CounterOrderClosedPayload;
  await db
    .updateTable('salesCounterOrders')
    .set({ closedBy: op.userId, closedAt: op.timestamp, closeWhy: why })
    .where('id', '=', op.entityId)
    .where('tenantId', '=', op.tenantId)
    .where('closedAt', 'is', null)
    .execute();
};

/** One item of an order as it was sent. */
export interface CounterOrderLine {
  readonly itemId: string;
  readonly name: string;
  readonly qty: number;
  readonly unitPrice: number;
}

export function counterOrderLines(json: string): readonly CounterOrderLine[] {
  return JSON.parse(json) as readonly CounterOrderLine[];
}

/** What a sale holds less of than the order it was made from: each item, and how many fewer. */
export function takenOffOrder(
  order: readonly Pick<CounterOrderLine, 'itemId' | 'name' | 'qty'>[],
  sale: readonly { readonly itemId: string; readonly qty: number }[],
): { readonly itemId: string; readonly name: string; readonly qty: number }[] {
  const sold = new Map(sale.map((line) => [line.itemId, line.qty]));
  return order.flatMap(({ itemId, name, qty }) => {
    const fewer = qty - (sold.get(itemId) ?? 0);
    return fewer > 0 ? [{ itemId, name, qty: fewer }] : [];
  });
}

export interface CounterOrderRow {
  readonly id: string;
  readonly sentBy: string;
  /** Null when this device does not know them, as for the other names. */
  readonly sentByName: string | null;
  readonly sentAt: number;
  readonly customer: {
    readonly id: string;
    readonly name: string;
    readonly phone: string | null;
    readonly categoryId: string;
  } | null;
  readonly lines: readonly CounterOrderLine[];
  readonly total: number;
  readonly status: CounterOrderStatus;
  /** Who has it open, and since when; null while no cashier does. */
  readonly taken: {
    readonly by: string;
    readonly byName: string | null;
    readonly at: number;
  } | null;
  /** The sale made from it, also one cancelled since: it is off the list for good. */
  readonly sale: {
    readonly id: string;
    readonly saleNumber: string;
    readonly total: number;
  } | null;
}

export const counterOrdersInput = z.object({ now: zMsEpoch }).strict();

/** The orders sent in this store since its day began, oldest first: whoever came first is served first. */
async function counterOrdersHandler(
  { now }: z.output<typeof counterOrdersInput>,
  qctx: QueryContext<SalesDatabase>,
): Promise<QueryPage<CounterOrderRow>> {
  const { db } = qctx;
  const orders = await db
    .selectFrom('salesCounterOrders as o')
    .leftJoin('repairCustomers as c', (join) =>
      join.onRef('c.id', '=', 'o.customerId').onRef('c.tenantId', '=', 'o.tenantId'),
    )
    .selectAll('o')
    .select(['c.name as customerName', 'c.phone as customerPhone'])
    .where('o.tenantId', '=', qctx.tenantId)
    .where('o.storeId', '=', qctx.storeId ?? '')
    .where('o.sentAt', '>=', storeDayBounds(now).start)
    .orderBy('o.sentAt')
    .orderBy('o.id')
    .execute();
  if (orders.length === 0) return { rows: [], nextCursor: null };
  const sales = await db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber', 'total', 'orderId'])
    .where('tenantId', '=', qctx.tenantId)
    .where(
      'orderId',
      'in',
      orders.map((order) => order.id),
    )
    .orderBy('soldAt', 'desc')
    .execute();
  const saleOf = new Map(sales.map((sale) => [sale.orderId, sale]));
  const names = await userNames(
    db,
    orders.flatMap((order) => [order.sentBy, ...(order.takenBy === null ? [] : [order.takenBy])]),
  );
  return {
    rows: orders.map((order) => {
      const sale = saleOf.get(order.id);
      const sentAt = Number(order.sentAt);
      return {
        id: order.id,
        sentBy: order.sentBy,
        sentByName: names.get(order.sentBy) ?? null,
        sentAt,
        customer:
          order.customerId === null || order.customerName === null
            ? null
            : {
                id: order.customerId,
                name: order.customerName,
                phone: order.customerPhone,
                categoryId: order.categoryId,
              },
        lines: counterOrderLines(order.lines),
        total: Number(order.total),
        status: counterOrderStatus(
          {
            sentAt,
            closed: order.closeWhy as CounterOrderClosed | null,
            sold: sale !== undefined,
          },
          now,
        ),
        taken:
          order.takenBy === null || order.releasedAt !== null
            ? null
            : {
                by: order.takenBy,
                byName: names.get(order.takenBy) ?? null,
                at: Number(order.takenAt),
              },
        sale:
          sale === undefined
            ? null
            : { id: sale.id, saleNumber: sale.saleNumber, total: Number(sale.total) },
      };
    }),
    nextCursor: null,
  };
}

export const counterOrdersQuery = {
  name: 'counterOrders',
  permission: SALES_PERMISSION.prepare,
  input: counterOrdersInput,
  handler: counterOrdersHandler,
} as const;

export const counterOrderInput = z.object({ orderId: zUuid }).strict();

/** One order as the cart filled from it names it. */
export interface CounterOrderBrief {
  readonly sentBy: string;
  readonly sentByName: string | null;
  readonly sentAt: number;
  readonly closed: CounterOrderClosed | null;
  /** The sale made from it that stands; null while none does. */
  readonly saleNumber: string | null;
}

/** One order, whatever day it was sent. */
async function counterOrderHandler(
  { orderId }: z.output<typeof counterOrderInput>,
  qctx: QueryContext<SalesDatabase>,
): Promise<QueryPage<CounterOrderBrief>> {
  const order = await qctx.db
    .selectFrom('salesCounterOrders')
    .select(['sentBy', 'sentAt', 'closeWhy'])
    .where('id', '=', orderId)
    .where('tenantId', '=', qctx.tenantId)
    .where('storeId', '=', qctx.storeId ?? '')
    .executeTakeFirst();
  if (order === undefined) return { rows: [], nextCursor: null };
  const sale = await qctx.db
    .selectFrom('salesSales')
    .select('saleNumber')
    .where('orderId', '=', orderId)
    .where('tenantId', '=', qctx.tenantId)
    .where('cancelledAt', 'is', null)
    .executeTakeFirst();
  const names = await userNames(qctx.db, [order.sentBy]);
  return {
    rows: [
      {
        sentBy: order.sentBy,
        sentByName: names.get(order.sentBy) ?? null,
        sentAt: Number(order.sentAt),
        closed: order.closeWhy as CounterOrderClosed | null,
        saleNumber: sale?.saleNumber ?? null,
      },
    ],
    nextCursor: null,
  };
}

export const counterOrderQuery = {
  name: 'counterOrder',
  permission: SALES_PERMISSION.sell,
  input: counterOrderInput,
  handler: counterOrderHandler,
} as const;
