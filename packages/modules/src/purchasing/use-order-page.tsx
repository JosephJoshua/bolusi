import { useState } from 'react';

import { useDoneNote, type ActionRunner, type QueryState } from '../screen-kit/index.js';
import type { RecordPage } from '../screen-kit/record-page.js';
import { useOrderActions } from './actions.js';
import { tp, type PurchasingKey } from './i18n.js';
import type { MessageOrder } from './order-message.js';
import { orderPage, showsOrderBills, showsOrderCosts, type OrderMove } from './order-page.js';
import type { OrderDetailRow } from './queries.js';
import { useOrderStoreName, usePurchasingQuery, usePurchasingRuntime } from './runtime.js';

/** A read not asked for yet is one still to come, never an empty list. */
function asked<TRow>(query: QueryState<readonly TRow[] | null>): QueryState<readonly TRow[]> {
  if (query.status !== 'ready') return query;
  return query.data === null ? { status: 'loading' } : { status: 'ready', data: query.data };
}

/** An order's page kept live for the phone and the PC, with placing, sending and cancelling it. */
export function useOrderPage({
  orderId,
  justPlaced,
  oneButton,
  sendOrder,
  notice,
  onClearNotice,
}: {
  readonly orderId: string;
  /** Placed just now from the order form: sending it to the supplier is the next step. */
  readonly justPlaced: boolean;
  /** One button leads (a phone): sending comes before receiving there, not beside it. */
  readonly oneButton: boolean;
  /** Writes the order to the supplier's chat; gives what to say after, if anything. */
  readonly sendOrder: (
    order: MessageOrder,
    storeName: string | null,
  ) => Promise<PurchasingKey | null>;
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
}): {
  readonly query: QueryState<OrderDetailRow | undefined>;
  readonly order: OrderDetailRow | undefined;
  readonly page: RecordPage<OrderMove> | undefined;
  readonly runner: ActionRunner;
  readonly retry: () => void;
  readonly shown: PurchasingKey | null;
  readonly say: (key: PurchasingKey | null) => void;
  readonly place: (order: OrderDetailRow) => void;
  readonly send: (order: OrderDetailRow) => void;
  readonly cancel: (order: OrderDetailRow) => void;
} {
  const runtime = usePurchasingRuntime();
  const storeName = useOrderStoreName();
  const actions = useOrderActions({
    onPlaced: () => say('purchasing.done.placed'),
    onCancelled: () => say('purchasing.done.cancelled'),
  });
  const { note: done, say: setDone } = useDoneNote<PurchasingKey>((key) => tp(key));
  const say = (key: PurchasingKey | null): void => {
    onClearNotice();
    setDone(key);
  };
  // Until it is sent: receiving the goods comes after.
  const [sendNext, setSendNext] = useState(justPlaced);
  const [reloads, setReloads] = useState(0);
  const retry = (): void => setReloads((n) => n + 1);

  const query = usePurchasingQuery(
    async (rt) => (await rt.query('getOrder', { orderId, now: Date.now() })).rows[0],
    `order:${orderId}:${String(reloads)}`,
  );
  const order = query.status === 'ready' ? query.data : undefined;
  // Read apart from the order: a device that holds no costs or bills still opens it.
  const billed = order !== undefined && showsOrderBills(order, runtime);
  const bills = usePurchasingQuery(
    async (rt) =>
      billed
        ? (await rt.query('listBills', { filter: 'open', orderId, limit: 100, offset: 0 })).rows
        : null,
    `orderBills:${orderId}:${String(billed)}:${String(reloads)}`,
  );
  const costed = order !== undefined && showsOrderCosts(order, runtime);
  const costs = usePurchasingQuery(
    async (rt) => (costed ? (await rt.query('orderCosts', { orderId })).rows : null),
    `orderCosts:${orderId}:${String(costed)}:${String(reloads)}`,
  );

  return {
    query,
    order,
    page:
      order === undefined
        ? undefined
        : orderPage(order, {
            who: runtime,
            bills: { query: asked(bills), onRetry: retry },
            costs: { query: asked(costs), onRetry: retry },
            sendLeads: oneButton && sendNext,
          }),
    runner: actions.runner,
    retry,
    shown: done ?? notice,
    say,
    place: (row) => {
      say(null);
      setSendNext(true);
      actions.place(row);
    },
    // Sent or not (no WhatsApp here), receiving leads after this press; its own "Kirim ke supplier"
    // stays for another try. What the page says stays until something new replaces it, so the button
    // does not jump out from under the tap.
    send: (row) => {
      setSendNext(false);
      void sendOrder(row, storeName).then((said) => {
        if (said !== null) setDone(said);
      });
    },
    cancel: (row) => {
      say(null);
      actions.cancel(row);
    },
  };
}
