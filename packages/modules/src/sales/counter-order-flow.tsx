// Orders on their way to the cashier, shared by the phone and the PC: the cashier's live list of
// what waits to be paid, and how far each order a salesperson sent today got. Screens only draw it.
import { formatNumber, formatTime } from '@bolusi/i18n';
import type { OperationSyncStatus } from '@bolusi/ui';
import { useEffect, useState } from 'react';

import {
  useActionRunner,
  useLiveQuery,
  useToast,
  type ActionRunner,
  type LiveSource,
} from '../screen-kit/index.js';
import { SALES_PERMISSION } from './constants.js';
import type { CounterOrderRow } from './counter-orders.js';
import { tsales } from './i18n.js';
import type { CounterOrderClosed } from './machine.js';
import { useSalesRuntime, type Salesperson, type SalesRuntime } from './runtime.js';
import type { Sale } from './sale.js';

/** How long an order is on its way before its sender is told that it has not arrived. */
export const ARRIVES_WITHIN_MS = 5_000;

export type SentState =
  'sending' | 'notArrived' | 'arrived' | 'taken' | Exclude<CounterOrderRow['status'], 'waiting'>;

/** Where an order its sender looks at stands. Opened by a cashier, it did arrive. */
export function sentState(
  order: Pick<CounterOrderRow, 'status' | 'taken' | 'sentAt'>,
  arrived: boolean,
  now: number,
  /** Already waited for, whatever the clock says: a phone's may stand still or be set back. */
  waited = false,
): SentState {
  if (order.status !== 'waiting') return order.status;
  if (order.taken !== null) return 'taken';
  if (arrived) return 'arrived';
  return !waited && now - order.sentAt < ARRIVES_WITHIN_MS ? 'sending' : 'notArrived';
}

export interface SentOrder extends CounterOrderRow {
  readonly state: SentState;
}

const NO_SOURCE: LiveSource = { subscribe: () => () => undefined };
const NO_ORDERS: readonly CounterOrderRow[] = [];
const NO_SENT: readonly SentOrder[] = [];
const NOBODY: readonly Salesperson[] = [];

/** What waits for a cashier, kept live, for whoever takes payments; none for anyone else. */
export function useWaitingOrders(
  runtime: SalesRuntime | null,
  now: () => number,
): readonly CounterOrderRow[] {
  const sells = runtime !== null && runtime.hasPermission(SALES_PERMISSION.sell);
  const state = useLiveQuery<LiveSource, readonly CounterOrderRow[]>(
    runtime ?? NO_SOURCE,
    async () =>
      runtime === null || !sells
        ? NO_ORDERS
        : (await runtime.query('counterOrders', { now: now() })).rows.filter(
            (order) => order.status === 'waiting',
          ),
    `waitingOrders:${sells ? 'on' : 'off'}`,
  );
  return state.status === 'ready' ? state.data : NO_ORDERS;
}

/** What Jual counts, in words: what waits in Pesanan, and orders waiting to be paid. */
export function sellCount(
  ordersWaiting: number,
  toPay: number,
): { readonly count: number; readonly countLabel?: string } {
  const said = [
    ...(toPay > 0 ? [tsales('sales.counterOrder.toPay', { count: toPay })] : []),
    ...(ordersWaiting > 0 ? [tsales('sales.sell.ordersWaiting', { count: ordersWaiting })] : []),
  ];
  return {
    count: ordersWaiting + toPay,
    ...(said.length === 0 ? {} : { countLabel: said.join(', ') }),
  };
}

/** What this salesperson sent today, newest first; none for whoever takes payments. */
export function useSentOrders(now: () => number): readonly SentOrder[] {
  const runtime = useSalesRuntime();
  const sends =
    runtime.hasPermission(SALES_PERMISSION.prepare) &&
    !runtime.hasPermission(SALES_PERMISSION.sell);
  // Read again once an order still on its way should have arrived.
  const [waitedFor, setWaitedFor] = useState('');
  const state = useLiveQuery<LiveSource, readonly SentOrder[]>(
    runtime,
    async () => {
      if (!sends) return NO_SENT;
      // One taken back to be changed is in the cart, or was sent again.
      const own = (await runtime.query('counterOrders', { now: now() })).rows.filter(
        (order) => order.sentBy === runtime.userId && order.status !== 'changed',
      );
      const reached = await arrivedOf(runtime, own);
      const at = now();
      return own
        .map((order) => ({
          ...order,
          state: sentState(order, reached(order.id), at, waitedFor.includes(order.id)),
        }))
        .reverse();
    },
    `sentOrders:${sends ? 'on' : 'off'}:${waitedFor}`,
  );
  const orders = state.status === 'ready' ? state.data : NO_SENT;
  const onTheWay = orders
    .filter((order) => order.state === 'sending')
    .map((order) => order.id)
    .join(' ');
  useEffect(() => {
    if (onTheWay === '') return undefined;
    const timer = setTimeout(() => setWaitedFor(onTheWay), ARRIVES_WITHIN_MS);
    return () => clearTimeout(timer);
  }, [onTheWay]);
  // The last ones read stay while they are read again, so the screen does not blink.
  const [shown, setShown] = useState(orders);
  const fresh = state.status === 'ready' ? orders : shown;
  useEffect(() => setShown(fresh), [fresh]);
  return fresh;
}

async function arrivedOf(
  runtime: SalesRuntime,
  orders: readonly CounterOrderRow[],
): Promise<(orderId: string) => boolean> {
  if (runtime.orderStatuses === undefined || orders.length === 0) return () => true;
  const statuses: Readonly<Record<string, readonly OperationSyncStatus[]>> =
    await runtime.orderStatuses(orders.map((order) => order.id));
  // Each step of an order is one status: with any of them there, the order itself got there first.
  return (orderId) => (statuses[orderId] ?? ['synced']).includes('synced');
}

/** The steps its sender takes on a sent order. */
export interface SentOrderSteps {
  readonly runner: ActionRunner;
  /** "Sudah diketik kasir": the cashier typed it in off this screen. */
  readonly typed: (order: SentOrder, then: () => void) => void;
  /** "Ubah": back into the cart, off the cashiers' list. */
  readonly change: (order: SentOrder, then: () => void) => void;
}

export function useSentOrderSteps(sale: Sale): SentOrderSteps {
  const runtime = useSalesRuntime();
  const runner = useActionRunner();
  const toast = useToast();
  const close = (order: SentOrder, why: CounterOrderClosed, then: () => void): void => {
    void runner
      .run(() => runtime.run('closeCounterOrder', { orderId: order.id, why }))
      .then((result) => {
        if (result !== undefined) then();
      });
  };
  return {
    runner,
    typed: (order, then) => close(order, 'typed', then),
    change: (order, then) => {
      // Into the cart first: with no room there, the order stays where it is.
      if (!sale.fromOrder(order)) {
        toast?.({ message: tsales('sales.counterOrder.cantTake'), tone: 'neutral' });
        return;
      }
      close(order, 'changed', then);
    },
  };
}

/** Opens a waiting order in the cart; one that cannot be taken says why. */
export function useOpenOrder(sale: Sale): (order: CounterOrderRow) => boolean {
  const toast = useToast();
  return (order) => {
    const taken = sale.fromOrder(order);
    if (!taken) toast?.({ message: tsales('sales.counterOrder.cantTake'), tone: 'neutral' });
    return taken;
  };
}

/** Who a sale rung up by hand may count for instead of the cashier; none where nobody only sends. */
export function useSalespeople(): readonly Salesperson[] {
  const runtime = useSalesRuntime();
  const sells = runtime.hasPermission(SALES_PERMISSION.sell);
  const state = useLiveQuery<LiveSource, readonly Salesperson[]>(
    runtime,
    async () => (sells ? ((await runtime.salespeople?.()) ?? NOBODY) : NOBODY),
    'salespeople',
  );
  return state.status === 'ready' ? state.data : NOBODY;
}

function someone(name: string | null): string {
  return name ?? tsales('sales.counterOrder.someone');
}

/** "Dari Dina, 14.05": the line that leads an order on the cashiers' list. */
export function orderFrom(order: Pick<CounterOrderRow, 'sentByName' | 'sentAt'>): string {
  return tsales('sales.counterOrder.from', {
    name: someone(order.sentByName),
    time: formatTime(order.sentAt),
  });
}

/** "Dikirim 14.05": what leads an order on its sender's own list. */
export function sentWhen(order: Pick<CounterOrderRow, 'sentAt'>): string {
  return tsales('sales.counterOrder.sentAt', { time: formatTime(order.sentAt) });
}

/** What is in it: "Yosep · 3 barang: Tempered glass 9D, Charger 20W". */
export function orderHolds(order: Pick<CounterOrderRow, 'customer' | 'lines'>): string {
  const pieces = order.lines.reduce((sum, line) => sum + line.qty, 0);
  const goods = tsales('sales.counterOrder.holds', {
    pieces: formatNumber(pieces),
    names: order.lines.map((line) => line.name).join(', '),
  });
  return order.customer === null ? goods : `${order.customer.name} · ${goods}`;
}

/** "Dibuka Siti 14.06", so two cashiers do not take the same customer; null until one has. */
export function orderTaken(order: Pick<CounterOrderRow, 'taken'>): string | null {
  return order.taken === null
    ? null
    : tsales('sales.counterOrder.takenBy', {
        name: someone(order.taken.byName),
        time: formatTime(order.taken.at),
      });
}

export type SentTone = 'success' | 'warning' | 'neutral';

/** What a sent order's screen says: its state, and what to do about it. */
export function sentCopy(order: SentOrder): {
  readonly title: string;
  readonly message: string | undefined;
  readonly tone: SentTone;
} {
  const say = (
    tone: SentTone,
    title: Parameters<typeof tsales>[0],
    message?: Parameters<typeof tsales>[0],
  ) => ({
    tone,
    title: tsales(title),
    message: message === undefined ? undefined : tsales(message),
  });
  switch (order.state) {
    case 'sending':
      return say('neutral', 'sales.counterOrder.state.sending');
    case 'notArrived':
      return say(
        'warning',
        'sales.counterOrder.state.notArrived',
        'sales.counterOrder.state.notArrivedNext',
      );
    case 'arrived':
      return say(
        'success',
        'sales.counterOrder.state.arrived',
        'sales.counterOrder.state.arrivedNext',
      );
    case 'taken':
      return {
        tone: 'success',
        title: tsales('sales.counterOrder.state.taken', {
          name: someone(order.taken?.byName ?? null),
        }),
        message: undefined,
      };
    case 'sold':
      return say('success', 'sales.counterOrder.state.sold');
    case 'typed':
      return say('neutral', 'sales.counterOrder.state.typed');
    case 'changed':
      return say('neutral', 'sales.counterOrder.state.changed');
    case 'cancelled':
      return say('neutral', 'sales.counterOrder.state.cancelled');
    case 'expired':
      return say('neutral', 'sales.counterOrder.state.expired');
  }
}

/** Over a cart filled from an order: whose it is, or why it is no longer waiting. */
export function orderBanner({ brief }: NonNullable<Sale['order']>): {
  readonly tone: 'info' | 'warning';
  readonly message: string;
} | null {
  if (brief === null) return null;
  const name = someone(brief.sentByName);
  if (brief.saleNumber !== null) {
    return {
      tone: 'warning',
      message: tsales('sales.counterOrder.cartSold', { number: brief.saleNumber }),
    };
  }
  if (brief.closed === 'changed') {
    return { tone: 'warning', message: tsales('sales.counterOrder.cartChanged', { name }) };
  }
  if (brief.closed !== null) {
    return { tone: 'warning', message: tsales('sales.counterOrder.cartClosed') };
  }
  return {
    tone: 'info',
    message: tsales('sales.counterOrder.cart', { name, time: formatTime(brief.sentAt) }),
  };
}
