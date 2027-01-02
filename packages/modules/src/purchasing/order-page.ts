// One order's page, described once for the phone and the PC (screen-kit/record-page.ts): who it is
// from, each part with how many have come, its supplier's notas, what its deliveries cost, every
// delivery, and what may be done with it next.
import { formatDayInText, formatMoney } from '@bolusi/i18n';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import type { QueryState } from '../screen-kit/query-state.js';
import type {
  RecordAction,
  RecordBlock,
  RecordFact,
  RecordPage,
  RecordRow,
} from '../screen-kit/record-page.js';
import { wholeParts } from '../shared/whole-parts.js';
import { dueText, notaText } from './bills/bill-form.js';
import type { BillRow } from './bills/queries.js';
import { opensBills, sendsReturns } from './constants.js';
import { tp } from './i18n.js';
import {
  lineCost,
  offeredOrderActions,
  orderChip,
  orderDates,
  orderedQtyText,
  orderHistory,
  pricedTotal,
  showsReceived,
  unpricedCount,
  standingReceipts,
} from './order-form.js';
import {
  cameOver,
  orderGoods,
  type OrderDetailRow,
  type OrderLineRow,
  type ReceiptCostRow,
  type ReceiptRow,
} from './queries.js';

export type OrderMove =
  | { readonly kind: 'place' }
  | { readonly kind: 'edit' }
  | { readonly kind: 'receive' }
  | { readonly kind: 'send' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'newBill' }
  | { readonly kind: 'returnOver' }
  | { readonly kind: 'openBill'; readonly billId: string }
  | { readonly kind: 'price'; readonly line: ReceiptCostRow }
  /** Each delivery that stands, newest first, for a choice when there are several. */
  | { readonly kind: 'voidReceipt'; readonly receipts: readonly ReceiptRow[] };

/** A standing bill of the order, with the parts it prices. */
export interface OrderPageBill extends BillRow {
  readonly itemIds: readonly string[];
}

interface Who {
  hasPermission(permissionId: string): boolean;
}

/** A section read apart from the order, so the order opens on a device that holds none of it. */
export interface OrderPart<TRow> {
  readonly query: QueryState<readonly TRow[]>;
  readonly onRetry: () => void;
}

/** Whether the page has a Tagihan supplier section: a placed order, for whoever reads bills. */
export function showsOrderBills(order: Pick<OrderDetailRow, 'stage'>, who: Who): boolean {
  return opensBills(who) && order.stage !== 'draft';
}

/** Whether it has a Harga beli section: something came and stands, for whoever sees buy prices. */
export function showsOrderCosts(order: Pick<OrderDetailRow, 'receipts'>, who: Who): boolean {
  return who.hasPermission(INVENTORY_PERMISSION.readCost) && stands(order);
}

const stands = (order: Pick<OrderDetailRow, 'receipts'>): boolean =>
  order.receipts.some((receipt) => receipt.voidedAt === null);

export function orderPage(
  order: OrderDetailRow,
  {
    who,
    bills,
    costs,
    sendLeads,
    oneButton,
  }: {
    readonly who: Who;
    readonly bills: OrderPart<OrderPageBill>;
    readonly costs: OrderPart<ReceiptCostRow>;
    /** Sending it to the supplier comes first: it was placed just now. */
    readonly sendLeads: boolean;
    /** Only the leading button shows (a phone), so receiving waits until it is sent. */
    readonly oneButton: boolean;
  },
): RecordPage<OrderMove> {
  const actions = offeredOrderActions(order.stage, who);
  const offers = (action: (typeof actions)[number]): boolean => actions.includes(action);
  const voidable = standingReceipts(order, who);
  const chip = orderChip(order);
  const over = orderGoods(order).filter((line) => cameOver([line]));
  // On a bill, someone has looked at it already.
  const onBill = (itemId: string): boolean =>
    bills.query.status === 'ready' &&
    bills.query.data.some((bill) => bill.itemIds.includes(itemId));
  const send = (id: string): RecordAction<OrderMove> => ({
    id,
    label: tp('purchasing.action.send'),
    icon: 'send',
    move: { kind: 'send' },
  });
  const receive: RecordAction<OrderMove> | null = offers('receive')
    ? {
        id: 'receive',
        label: tp('purchasing.action.receive'),
        icon: 'receive',
        move: { kind: 'receive' },
      }
    : null;
  const sends = sendLeads && offers('send');
  const primary: RecordAction<OrderMove> | null = offers('place')
    ? { id: 'place', label: tp('purchasing.action.place'), icon: 'check', move: { kind: 'place' } }
    : sends
      ? send(oneButton ? 'sendPrimary' : 'send')
      : (receive ?? followUp(order, who, bills, costs));
  return {
    title: order.supplierName,
    number: order.orderNumber,
    reference: null,
    chip: { label: chip.label, icon: chip.icon, tone: chip.tone },
    lead: null,
    when: orderDates(order).join(' · '),
    facts: orderFacts(order),
    warning: over.some((line) => !onBill(line.itemId))
      ? {
          id: 'overHint',
          text: [
            tp(cameOver(order.lines) ? 'purchasing.order.over' : 'purchasing.order.cameUnordered'),
            // Only what this person may do about it.
            ...(sendsReturns(who) || showsOrderBills(order, who)
              ? [
                  tp(
                    !showsOrderBills(order, who)
                      ? 'purchasing.order.overReturn'
                      : sendsReturns(who)
                        ? 'purchasing.order.overReturnOrBill'
                        : 'purchasing.order.overBill',
                  ),
                ]
              : []),
          ].join(' '),
          action: sendsReturns(who)
            ? {
                id: 'returnOver',
                label: tp(
                  cameOver(order.lines)
                    ? 'purchasing.order.returnOver'
                    : 'purchasing.order.returnUnordered',
                ),
                icon: 'return',
                move: { kind: 'returnOver' },
              }
            : null,
        }
      : null,
    primary,
    secondary: offers('edit')
      ? { id: 'edit', label: tp('purchasing.action.edit'), icon: 'edit', move: { kind: 'edit' } }
      : sends && !oneButton
        ? receive
        : null,
    send: offers('send') && primary?.move.kind !== 'send' ? send('send') : null,
    more:
      voidable.length === 0
        ? []
        : [
            {
              id: 'voidReceipt',
              label: tp('purchasing.receiptVoid.title'),
              icon: 'undo',
              danger: true,
              move: { kind: 'voidReceipt', receipts: voidable },
            },
          ],
    blocks: [
      linesBlock(order),
      ...(showsOrderBills(order, who) ? [billsBlock(bills)] : []),
      ...(showsOrderCosts(order, who) ? [costsBlock(costs, bills)] : []),
      ...(order.receipts.length === 0
        ? []
        : [
            {
              kind: 'history' as const,
              id: 'receipts',
              title: tp('purchasing.order.receipts'),
              beside: true,
              events: orderHistory(order),
            },
          ]),
    ],
    recorded: null,
    last: offers('cancel')
      ? [
          {
            id: 'cancel',
            label: orderCancelText(order).confirm,
            icon: order.stage === 'draft' ? 'delete' : 'cancel',
            danger: true,
            move: { kind: 'cancel' },
          },
        ]
      : [],
  };
}

/** What closing an order asks first: a draft is deleted, a placed one cancelled. */
export function orderCancelText(order: Pick<OrderDetailRow, 'stage'>): {
  readonly title: string;
  readonly message: string;
  readonly confirm: string;
} {
  const draft = order.stage === 'draft';
  return {
    title: tp(draft ? 'purchasing.cancel.draftTitle' : 'purchasing.cancel.title'),
    message: tp(draft ? 'purchasing.discard.message' : 'purchasing.cancel.message'),
    confirm: tp(draft ? 'purchasing.action.deleteDraft' : 'purchasing.action.cancel'),
  };
}

const NEW_BILL = (id: string): RecordAction<OrderMove> => ({
  id,
  label: tp('purchasing.bill.new'),
  icon: 'bill',
  move: { kind: 'newBill' },
});

/**
 * The likeliest next step once nothing is left to place or receive: a part's buy price still to
 * fill in, else the supplier's nota when none is recorded. Null when nothing standing came, or when
 * neither can be read here; their own sections say why.
 */
function followUp(
  order: OrderDetailRow,
  who: Who,
  bills: OrderPart<OrderPageBill>,
  costs: OrderPart<ReceiptCostRow>,
): RecordAction<OrderMove> | null {
  if (order.stage === 'cancelled' || !stands(order)) return null;
  if (showsOrderCosts(order, who)) {
    if (costs.query.status === 'loading') return null;
    const unpriced =
      costs.query.status === 'ready'
        ? costs.query.data.find((line) => line.unitCost === null)
        : undefined;
    if (unpriced !== undefined) {
      return {
        id: 'fillPrice',
        label: tp('purchasing.action.fillPrice'),
        icon: 'price',
        move: { kind: 'price', line: unpriced },
      };
    }
  }
  return showsOrderBills(order, who) &&
    bills.query.status === 'ready' &&
    bills.query.data.length === 0
    ? NEW_BILL('newBill')
    : null;
}

function orderFacts(order: OrderDetailRow): readonly RecordFact[] {
  return [
    ...(order.note === null
      ? []
      : [
          {
            id: 'note',
            text: tp('purchasing.bill.noteLine', { note: order.note }),
            tone: 'text' as const,
          },
        ]),
    ...(order.stage === 'cancelled' && order.cancelReason !== null
      ? [{ id: 'cancelReason', text: order.cancelReason, tone: 'muted' as const }]
      : []),
  ];
}

function linesBlock(order: OrderDetailRow): RecordBlock<OrderMove> {
  const counted = showsReceived(order);
  const sentBack = (line: OrderLineRow): string | null =>
    line.returned > 0 ? tp('purchasing.order.sentBack', { qty: line.returned }) : null;
  return {
    kind: 'rows',
    id: 'lines',
    title: tp('purchasing.order.lines'),
    rows: [
      ...order.lines.map((line) => ({
        id: `line.${line.itemId}`,
        title: line.name,
        detail: sentBack(line),
        // As on its bill: what is still to come, once some of the order has.
        warning:
          counted && order.stage !== 'cancelled' && line.received < line.qty
            ? tp('purchasing.bill.notArrived', { count: line.qty - line.received })
            : null,
        amount: null,
        count: {
          text: counted
            ? tp('purchasing.order.receivedOf', { received: line.received, qty: line.qty })
            : orderedQtyText(line),
          over: counted && line.received > line.qty,
        },
      })),
      // What came without being ordered, after what was: it fills no ordered line.
      ...order.unordered.map((line) => ({
        id: `line.${line.itemId}`,
        title: line.name,
        // Nothing left to do once all of it went back.
        detail:
          line.returned >= line.received
            ? tp('purchasing.order.unorderedSentBack')
            : sentBack(line),
        warning: line.returned >= line.received ? null : tp('purchasing.order.unordered'),
        amount: null,
        count: { text: tp('purchasing.order.qty', { qty: line.received }), over: false },
      })),
    ],
    totals: [],
  };
}

function billsBlock({ query, onRetry }: OrderPart<BillRow>): RecordBlock<OrderMove> {
  const section = {
    id: 'bills',
    title: tp('purchasing.bill.orderBills'),
    beside: true,
    action: NEW_BILL('bills.new'),
  };
  if (query.status !== 'ready') return { ...section, kind: 'unread', query, onRetry };
  return {
    ...section,
    kind: 'rows',
    empty: tp('purchasing.bill.orderNoBills'),
    rows: query.data.map((bill) => ({
      id: `bills.row.${bill.id}`,
      title: wholeParts([bill.billNumber, notaText(bill)]),
      detail: dueText(bill),
      warning: null,
      amount: bill.total,
      open: { kind: 'openBill', billId: bill.id },
    })),
    totals:
      query.data.length > 1
        ? [
            {
              id: 'bills.total',
              label: tp('purchasing.bill.total'),
              amount: query.data.reduce((sum, bill) => sum + bill.total, 0),
              strong: true,
            },
          ]
        : [],
  };
}

function costsBlock(
  { query, onRetry }: OrderPart<ReceiptCostRow>,
  bills: OrderPart<OrderPageBill>,
): RecordBlock<OrderMove> {
  const billOf = (itemId: string): OrderPageBill | undefined =>
    bills.query.status === 'ready'
      ? bills.query.data.find((bill) => bill.itemIds.includes(itemId))
      : undefined;
  const section = { id: 'costs', title: tp('purchasing.order.costs'), beside: true };
  if (query.status !== 'ready') return { ...section, kind: 'unread', query, onRetry };
  const total = pricedTotal(query.data);
  const unpriced = unpricedCount(query.data);
  const several = new Set(query.data.map((line) => line.receiptId)).size > 1;
  return {
    ...section,
    kind: 'rows',
    rows: query.data.map((line) => costRow(line, several, billOf(line.itemId))),
    totals:
      total === null
        ? []
        : [
            {
              id: 'costTotal',
              label: tp('purchasing.order.costTotal'),
              amount: total,
              strong: true,
            },
          ],
    ...(unpriced === 0
      ? {}
      : {
          note: {
            id: 'costUnpriced',
            text: tp('purchasing.order.costUnpriced', { count: unpriced }),
          },
        }),
  };
}

/**
 * One part of one delivery at its price, with the way to fill it in or fix it. `dated`: with when it
 * came, as the same part may have come in several deliveries. A `bill` that names the part sets its
 * price (bills/landed.ts), so it is changed there.
 */
function costRow(
  line: ReceiptCostRow,
  dated: boolean,
  bill: OrderPageBill | undefined,
): RecordRow<OrderMove> {
  const { unitCost } = line;
  const priced =
    unitCost === null
      ? tp('purchasing.order.items', { count: line.qty })
      : tp(
          line.totalCost === null
            ? 'purchasing.order.costLine'
            : 'purchasing.order.costLineAverage',
          { qty: line.qty, price: formatMoney(unitCost) },
        );
  const label = tp(
    unitCost === null ? 'purchasing.action.fillPrice' : 'purchasing.action.fixPrice',
  );
  const row = {
    id: `cost.${line.movementId}`,
    title: line.name,
    detail: dated ? wholeParts([priced, formatDayInText(line.at)]) : priced,
    warning: null,
    amount: unitCost === null ? null : lineCost({ ...line, unitCost }),
  };
  if (bill !== undefined && unitCost !== null) {
    const open = tp('purchasing.order.costBill', { number: bill.billNumber });
    return {
      ...row,
      action: {
        id: `cost.${line.movementId}.bill`,
        label: open,
        spoken: `${open}: ${line.name}`,
        icon: 'bill',
        quiet: true,
        move: { kind: 'openBill', billId: bill.id },
      },
    };
  }
  return {
    ...row,
    action: {
      id: `cost.${line.movementId}.${unitCost === null ? 'fill' : 'fix'}`,
      label,
      spoken: `${label}: ${line.name}`,
      icon: 'price',
      quiet: unitCost !== null,
      move: { kind: 'price', line },
    },
  };
}
