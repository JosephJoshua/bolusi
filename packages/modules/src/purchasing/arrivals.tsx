// "Barang datang", opened from Mulai: what this store waits for, from its suppliers and from the
// business's other stores in one list, so whoever takes a delivery finds it without knowing which
// place keeps it. The screens draw the rows and open the count-in each one already has.
import { formatDayInText } from '@bolusi/i18n';

import type { TransferDetailRow, TransferRow } from '../inventory/transfers/queries.js';
import {
  otherStoreId,
  storeName,
  transferSize,
  type StoreChoice,
} from '../inventory/transfers/form.js';
import { useStores } from '../inventory/transfers/stores.js';
import { transferChip } from '../inventory/transfers/tracking-view.js';
import {
  useInventoryQuery,
  useInventoryRuntime,
  type InventoryRuntime,
} from '../inventory/runtime.js';
import { useActionRunner, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import { tp } from './i18n.js';
import { orderChip } from './order-form.js';
import type { OrderDetailRow, OrderRow } from './queries.js';
import {
  FIND_ALL,
  loadOrderPages,
  usePurchasingQuery,
  usePurchasingRuntime,
  type PurchasingRuntime,
} from './runtime.js';

/** Orders sent to a supplier with parts still to come, the longest overdue first. */
async function ordersToCome(runtime: PurchasingRuntime): Promise<readonly OrderRow[]> {
  const find = { ...FIND_ALL, stages: ['ordered', 'partial'] as const };
  return (await loadOrderPages(runtime, 'open', Infinity, 100, find)).rows;
}

/** Kiriman on their way here with pieces nobody has counted in or reported broken. */
async function transfersToCome(runtime: InventoryRuntime): Promise<readonly TransferRow[]> {
  const { rows } = await runtime.query('listTransfers', { direction: 'in', filter: 'open' });
  return rows.filter((row) => row.missingQty > 0);
}

/** How many deliveries the store waits for, as Mulai says it. */
export async function countArrivals(
  purchasing: PurchasingRuntime,
  inventory: InventoryRuntime,
): Promise<number> {
  const [orders, transfers] = await Promise.all([
    ordersToCome(purchasing),
    transfersToCome(inventory),
  ]);
  return orders.length + transfers.length;
}

/** What one row says, the same on the phone and the PC. */
export interface ArrivalLine {
  readonly key: string;
  readonly from: string;
  /** Where it stands; null for an order only waited for, as every row here is. */
  readonly chip: Pick<ReturnType<typeof orderChip>, 'label' | 'icon' | 'tone'> | null;
  readonly details: string;
  readonly meta: string;
}

const orderLine = (row: OrderRow, now: number): ArrivalLine => ({
  key: row.id,
  from: row.supplierName,
  chip: row.stage === 'ordered' && row.overdueDays === null ? null : orderChip(row),
  details: tp('purchasing.list.parts', { count: row.lineCount }),
  meta: `${row.orderNumber} · ${tp('purchasing.arrivals.orderedOn', {
    date: formatDayInText(row.orderedAt ?? row.createdAt, now),
  })}`,
});

const transferLine = (
  row: TransferRow,
  stores: readonly StoreChoice[],
  now: number,
): ArrivalLine => ({
  key: row.id,
  from: storeName(stores, otherStoreId(row)),
  chip: transferChip(row, now),
  details: transferSize(row),
  meta: `${row.transferNumber} · ${tp('purchasing.arrivals.sentOn', {
    date: formatDayInText(row.sentAt, now),
  })}`,
});

export interface Arrivals {
  readonly orders: readonly ArrivalLine[];
  readonly transfers: readonly ArrivalLine[];
}

/** A delivery read whole, to count in. */
export type Arriving =
  | { readonly kind: 'order'; readonly order: OrderDetailRow }
  | { readonly kind: 'transfer'; readonly transfer: TransferDetailRow };

export function useArrivals(
  now: number,
  onReceive: (arriving: Arriving) => void,
): {
  readonly query: QueryState<Arrivals>;
  readonly runner: ActionRunner;
  readonly openOrder: (orderId: string) => void;
  readonly openTransfer: (transferId: string) => void;
} {
  const purchasing = usePurchasingRuntime();
  const inventory = useInventoryRuntime();
  const stores = useStores();
  const runner = useActionRunner();
  const orders = usePurchasingQuery(ordersToCome, 'arrivals:orders');
  const transfers = useInventoryQuery(transfersToCome, 'arrivals:transfers');
  const query: QueryState<Arrivals> =
    orders.status !== 'ready'
      ? orders
      : transfers.status !== 'ready'
        ? transfers
        : {
            status: 'ready',
            data: {
              orders: orders.data.map((row) => orderLine(row, now)),
              transfers: transfers.data.map((row) => transferLine(row, stores, now)),
            },
          };
  return {
    query,
    runner,
    openOrder: (orderId) =>
      void runner.run(async () => {
        const order = (await purchasing.query('getOrder', { orderId })).rows[0];
        if (order !== undefined) onReceive({ kind: 'order', order });
      }),
    openTransfer: (transferId) =>
      void runner.run(async () => {
        const transfer = (await inventory.query('getTransfer', { transferId })).rows[0];
        if (transfer !== undefined) onReceive({ kind: 'transfer', transfer });
      }),
  };
}
