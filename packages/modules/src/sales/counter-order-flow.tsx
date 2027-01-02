// Orders on their way to the cashier, shared by the phone and the PC: the cashier's live list of
// what waits to be paid, and how far each order a salesperson sent today got. Screens only draw it.
import { formatNumber, formatTime } from '@bolusi/i18n';
import type { OperationSyncStatus } from '@bolusi/ui';
import { useEffect, useRef, useState } from 'react';

import {
  useActionRunner,
  useLiveQuery,
  useTick,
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

/** How often the lists look at the clock. */
const CLOCK_MS = 60_000;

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
  /** Shown to its sender as not arrived before it got there: the cashier may have typed it in by then. */
  readonly late: boolean;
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
  // Looked at again by itself: today's list empties as the day ends.
  const tick = useTick(CLOCK_MS);
  const state = useLiveQuery<LiveSource, readonly CounterOrderRow[]>(
    runtime ?? NO_SOURCE,
    async () =>
      runtime === null || !sells
        ? NO_ORDERS
        : (await runtime.query('counterOrders', { now: now() })).rows.filter(
            (order) => order.status === 'waiting',
          ),
    `waitingOrders:${sells ? 'on' : 'off'}:${String(tick)}`,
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
  const late = useRef(new Set<string>());
  // Looked at again by itself: today's list empties as the day ends.
  const tick = useTick(CLOCK_MS);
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
        .map((order) => {
          const state = sentState(order, reached(order.id), at, waitedFor.includes(order.id));
          if (state === 'notArrived') late.current.add(order.id);
          return { ...order, state, late: late.current.has(order.id) };
        })
        .reverse();
    },
    `sentOrders:${sends ? 'on' : 'off'}:${waitedFor}:${String(tick)}`,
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

/** What can still be done about a sent order, main step first, as the phone and the PC offer it. */
export function sentSteps(order: SentOrder | undefined): {
  /** "Sudah diketik kasir": what keeps an order the cashier typed in from being paid twice. */
  readonly typed: 'primary' | 'secondary' | null;
  readonly change: boolean;
} {
  switch (order?.state) {
    case 'notArrived':
      return { typed: 'primary', change: true };
    case 'arrived':
      return order.late ? { typed: 'secondary', change: false } : { typed: null, change: true };
    case 'sending':
      return { typed: null, change: true };
    default:
      return { typed: null, change: false };
  }
}

/** Who a sale rung up by hand may count for instead of the cashier; none where nobody only sends. */
function useSalespeople(): readonly Salesperson[] | null {
  const runtime = useSalesRuntime();
  const sells = runtime.hasPermission(SALES_PERMISSION.sell);
  const state = useLiveQuery<LiveSource, readonly Salesperson[] | null>(
    runtime,
    async () => (sells ? ((await runtime.salespeople?.()) ?? NOBODY) : NOBODY),
    'salespeople',
  );
  return state.status === 'ready' ? state.data : null;
}

/** "Dilayani oleh": the choices for a sale rung up by hand; null where there is nobody to choose. */
export function useServedBy(
  sale: Sale,
): { readonly people: readonly Salesperson[]; readonly name: string } | null {
  const people = useSalespeople();
  const { servedBy, setServedBy } = sale;
  // Someone who no longer sells here, in a cart kept since, is not who served this customer.
  const gone = people !== null && servedBy !== null && !people.some(({ id }) => id === servedBy);
  useEffect(() => {
    if (gone) setServedBy(null);
  }, [gone, setServedBy]);
  if (people === null || people.length === 0) return null;
  if (sale.order !== null || !sale.pays || sale.exchange !== null) return null;
  return {
    people,
    name:
      people.find(({ id }) => id === servedBy)?.name ?? tsales('sales.counterOrder.servedBySelf'),
  };
}

function someone(name: string | null): string {
  return name ?? tsales('sales.counterOrder.someone');
}

/** What leads an order on the cashiers' list: its customer where one is named, else who sent it. */
export function orderTitle(order: Pick<CounterOrderRow, 'customer' | 'sentByName' | 'sentAt'>): {
  readonly title: string;
  /** Who sent it, when the customer leads. */
  readonly from: string | null;
} {
  const from = orderFrom(order);
  return order.customer === null
    ? { title: from, from: null }
    : { title: order.customer.name, from };
}

/** "Dari Dina, 14.05". */
function orderFrom(order: Pick<CounterOrderRow, 'sentByName' | 'sentAt'>): string {
  return tsales('sales.counterOrder.from', {
    name: someone(order.sentByName),
    time: formatTime(order.sentAt),
  });
}

/** "Dikirim 14.05": what leads an order on its sender's own list. */
export function sentWhen(order: Pick<CounterOrderRow, 'sentAt'>): string {
  return tsales('sales.counterOrder.sentAt', { time: formatTime(order.sentAt) });
}

/** What is in it: "1 × Tempered glass 9D, 2 × Charger 20W". */
export function orderHolds(order: Pick<CounterOrderRow, 'lines'>): string {
  return order.lines.map(({ qty, name }) => `${formatNumber(qty)}\u00a0×\u00a0${name}`).join(', ');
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
        order.late ? 'sales.counterOrder.state.lateNext' : 'sales.counterOrder.state.arrivedNext',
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
