// "Kirim ke kasir" in the made-up store: the orders sent, opened and closed, as the device keeps
// them. Selling one is the sales demo's own (demo.ts), which tells this whose the sale is.
import { DomainError } from '@bolusi/core';
import { storeDayBounds } from '@bolusi/schemas';

import { SALES_PERMISSION } from './constants.js';
import {
  takenOffOrder,
  type CounterOrderBrief,
  type CounterOrderLine,
  type CounterOrderRow,
} from './counter-orders.js';
import { refuse } from './demo-rules.js';
import { counterOrderStatus, type CounterOrderClosed } from './machine.js';
import type { SaleRow } from './queries.js';

/** The preview's salesperson, who sends carts to the cashier. */
export const DEMO_SALESPERSON = { id: 'u-dina', name: 'Dina Mambor' } as const;

interface Kept extends Omit<CounterOrderRow, 'status' | 'sale'> {
  readonly closed: CounterOrderClosed | null;
}

export function demoCounterOrders(deps: {
  readonly now: () => number;
  readonly userId: () => string;
  readonly userName: () => string | null;
  readonly hasPermission: (permission: string) => boolean;
  /** The last sale made from an order, and whether it stands. */
  readonly saleOf: (orderId: string) => {
    readonly id: string;
    readonly saleNumber: string;
    readonly total: number;
    readonly stands: boolean;
  } | null;
  /** Orders waiting as the preview starts, made on first read. */
  readonly seeds: () => readonly {
    readonly minutesAgo: number;
    readonly customer: CounterOrderRow['customer'];
    readonly lines: readonly CounterOrderLine[];
  }[];
}) {
  const kept = new Map<string, Kept>();
  let seeded = false;
  const all = (): Map<string, Kept> => {
    if (!seeded) {
      seeded = true;
      deps.seeds().forEach(({ minutesAgo, customer, lines }, n) => {
        const id = `order-demo-${String(n + 1)}`;
        kept.set(id, {
          id,
          sentBy: DEMO_SALESPERSON.id,
          sentByName: DEMO_SALESPERSON.name,
          sentAt: deps.now() - minutesAgo * 60_000,
          customer,
          lines,
          total: lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0),
          taken: null,
          closed: null,
        });
      });
    }
    return kept;
  };
  const one = (orderId: string): Kept => {
    const order = all().get(orderId);
    if (order === undefined) throw refuse('orderNotFound', 'ENTITY_NOT_FOUND');
    return order;
  };
  const need = (permission: string): void => {
    if (!deps.hasPermission(permission)) throw new DomainError('PERMISSION_DENIED');
  };
  return {
    rows: (now: number): readonly CounterOrderRow[] => {
      need(SALES_PERMISSION.prepare);
      return [...all().values()]
        .filter((order) => order.sentAt >= storeDayBounds(now).start)
        .sort((a, b) => a.sentAt - b.sentAt)
        .map(({ closed, ...order }) => {
          const sale = deps.saleOf(order.id);
          return {
            ...order,
            sale:
              sale === null
                ? null
                : { id: sale.id, saleNumber: sale.saleNumber, total: sale.total },
            status: counterOrderStatus({ sentAt: order.sentAt, closed, sold: sale !== null }, now),
          };
        });
    },
    brief: (orderId: string): readonly CounterOrderBrief[] => {
      const order = all().get(orderId);
      if (order === undefined) return [];
      const { sentBy, sentByName, sentAt, closed } = order;
      const sale = deps.saleOf(orderId);
      const saleNumber = sale?.stands === true ? sale.saleNumber : null;
      return [{ sentBy, sentByName, sentAt, closed, saleNumber }];
    },
    send: (
      order: Pick<Kept, 'customer' | 'lines' | 'total'>,
    ): { orderId: string; total: number } => {
      need(SALES_PERMISSION.prepare);
      const id = `order-${String(all().size + 1)}`;
      kept.set(id, {
        ...order,
        id,
        sentBy: deps.userId(),
        sentByName: deps.userName(),
        sentAt: deps.now(),
        taken: null,
        closed: null,
      });
      return { orderId: id, total: order.total };
    },
    take: (orderId: string, released: boolean): { orderId: string } => {
      need(SALES_PERMISSION.sell);
      const order = one(orderId);
      if (order.closed !== null) return { orderId };
      if (!released) {
        const taken = { by: deps.userId(), byName: deps.userName(), at: deps.now() };
        kept.set(orderId, { ...order, taken });
      } else if (order.taken?.by === deps.userId()) kept.set(orderId, { ...order, taken: null });
      return { orderId };
    },
    close: (orderId: string, why: CounterOrderClosed): { orderId: string } => {
      need(SALES_PERMISSION.prepare);
      const order = one(orderId);
      if (
        order.sentBy !== deps.userId() &&
        (why !== 'cancelled' || !deps.hasPermission(SALES_PERMISSION.sell))
      ) {
        throw refuse('orderNotYours', 'PERMISSION_DENIED');
      }
      if (order.closed !== null) throw refuse('orderClosed', 'INVALID_TRANSITION');
      kept.set(orderId, { ...order, closed: why });
      return { orderId };
    },
    /** Who a sale counts for and who rang it up, as its page shows them. */
    sellers: (
      orderId: string | null,
      servedBy: string | null,
      lines: readonly { readonly itemId: string; readonly qty: number }[],
    ): Pick<SaleRow, 'soldBy' | 'sellerName' | 'cashierName' | 'order'> => {
      const own = { soldBy: deps.userId(), sellerName: deps.userName(), cashierName: null };
      if (orderId !== null) {
        const order = one(orderId);
        if (deps.saleOf(orderId)?.stands === true) throw refuse('orderSold', 'INVALID_TRANSITION');
        return {
          ...(order.sentBy === own.soldBy
            ? own
            : {
                soldBy: order.sentBy,
                sellerName: order.sentByName,
                cashierName: deps.userName(),
              }),
          order: {
            sentAt: order.sentAt,
            takenOff: takenOffOrder(order.lines, lines).map(({ name, qty }) => ({ name, qty })),
          },
        };
      }
      if (servedBy === null || servedBy === own.soldBy) return { ...own, order: null };
      if (servedBy !== DEMO_SALESPERSON.id) throw refuse('wrongServer', 'VALIDATION_FAILED');
      return {
        soldBy: servedBy,
        sellerName: DEMO_SALESPERSON.name,
        cashierName: deps.userName(),
        order: null,
      };
    },
  };
}
