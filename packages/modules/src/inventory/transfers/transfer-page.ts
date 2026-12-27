// One Kiriman's page, described once for the phone and the PC (screen-kit/record-page.ts): the other
// store, how it travels, each part with how many arrived and its harga kirim, what happened since,
// and the step that leads.
import { formatDayInText, formatMoney } from '@bolusi/i18n';

import type { QueryState } from '../../screen-kit/query-state.js';
import type { RecordBlock, RecordPage, RecordRow } from '../../screen-kit/record-page.js';
import { ti } from '../i18n.js';
import { otherStoreText, storeName, type StoreChoice } from './form.js';
import type { MediaRef } from '@bolusi/schemas';

import { canPrintPackingList } from './packing-list.js';
import type { TransferArrivalRow, TransferDamageRow, TransferDetailRow } from './queries.js';
import { canPriceLine, shippingPriceLines } from './shipping-price-view.js';
import type { ShippingPriceRow } from './shipping-price-queries.js';
import type { TransferLineState } from './state.js';
import { canTrack, lateHint, trackingFacts, transferChip } from './tracking-view.js';
import {
  brokenWarning,
  lineProgress,
  lineStatus,
  noteLine,
  openDamage,
  overWarning,
  transferHistory,
  transferLead,
  voidableArrival,
} from './view.js';

export type TransferMove =
  | { readonly kind: 'receive' }
  | { readonly kind: 'decide' }
  | { readonly kind: 'settle' }
  | { readonly kind: 'track' }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'voidArrival'; readonly arrival: TransferArrivalRow }
  | { readonly kind: 'withdrawDamage'; readonly damage: TransferDamageRow }
  /** Prints what the box carries, to put in it. */
  | { readonly kind: 'packingList' }
  /** Shows what broken pieces looked like. */
  | { readonly kind: 'damagePhoto'; readonly photo: MediaRef }
  | { readonly kind: 'price'; readonly price: ShippingPriceRow };

export function transferPage(
  row: TransferDetailRow,
  {
    who,
    stores,
    now,
    prices,
    setsPrices,
    prints,
  }: {
    readonly who: { hasPermission(permissionId: string): boolean };
    readonly stores: readonly StoreChoice[];
    readonly now: number;
    /** Harga kirim, read apart from the Kiriman; null for whoever does not see it here. */
    readonly prices: {
      readonly query: QueryState<readonly ShippingPriceRow[]>;
      readonly onRetry: () => void;
    } | null;
    readonly setsPrices: boolean;
    /** This device can print. */
    readonly prints: boolean;
  },
): RecordPage<TransferMove> {
  const over = overWarning(row);
  const late = lateHint(row, now);
  // The late warning says "terlambat" once, unless the over warning took its place.
  const chip = transferChip(row, now, over === null);
  const { steps, primary, receiveQuietly, settleQuietly, settleLabel } = transferLead(row, who);
  const broken = brokenWarning(row, stores, steps.includes('decide'));
  const arrival = voidableArrival(row, who);
  const report = openDamage(row, who);
  const tracks = canTrack(row, who);
  const travel = trackingFacts(row, now);
  const note = noteLine(row.note);
  return {
    title: otherStoreText(row, stores),
    number: row.transferNumber,
    reference: null,
    chip,
    lead: null,
    when: ti('inventory.transfer.detail.sentAt', { date: formatDayInText(row.sentAt) }),
    facts: [
      ...(row.place === 'rusak'
        ? [
            {
              id: 'rusak',
              text:
                row.direction === 'out'
                  ? ti('inventory.transfer.rusak.sent', { store: storeName(stores, row.toStoreId) })
                  : ti('inventory.transfer.rusak.received'),
              tone: 'text' as const,
            },
          ]
        : []),
      ...(note === null ? [] : [{ id: 'note', text: note, tone: 'text' as const }]),
    ],
    warning:
      over !== null
        ? { id: 'overHint', text: ti(over), action: null }
        : broken !== null
          ? { id: 'brokenHint', text: broken, action: null }
          : late !== null
            ? { id: 'lateHint', text: late, action: null }
            : null,
    primary:
      primary === null
        ? null
        : {
            id: primary,
            label: ti(
              primary === 'receive'
                ? 'inventory.transfer.action.receive'
                : primary === 'decide'
                  ? 'inventory.transfer.action.decide'
                  : settleLabel,
            ),
            move: { kind: primary },
          },
    secondary:
      prints && canPrintPackingList(row)
        ? {
            id: 'packingList',
            label: ti('inventory.transfer.paper.print'),
            move: { kind: 'packingList' },
          }
        : null,
    send: null,
    more:
      arrival === null && report === null && !receiveQuietly
        ? null
        : {
            label: ti('inventory.transfer.action.more'),
            moves: [
              ...(receiveQuietly
                ? [
                    {
                      id: 'receive',
                      label: ti('inventory.transfer.action.receive'),
                      move: { kind: 'receive' as const },
                    },
                  ]
                : []),
              ...(report === null
                ? []
                : [
                    {
                      id: 'withdrawDamage',
                      label: ti('inventory.transfer.broken.withdraw'),
                      danger: true,
                      move: { kind: 'withdrawDamage' as const, damage: report },
                    },
                  ]),
              // An owner's correction. A transfer with an arrival can no longer be cancelled.
              ...(arrival === null
                ? []
                : [
                    {
                      id: 'voidArrival',
                      label: ti('inventory.transfer.voidArrival.action'),
                      danger: true,
                      move: { kind: 'voidArrival' as const, arrival },
                    },
                  ]),
            ],
          },
    blocks: [
      ...(travel.length === 0 && !tracks
        ? []
        : [
            {
              kind: 'details' as const,
              id: 'tracking',
              title: ti('inventory.tracking.section'),
              details: travel,
              empty: ti('inventory.tracking.empty'),
              ...(tracks
                ? {
                    action: {
                      id: 'track',
                      label: ti(
                        travel.length === 0 ? 'inventory.tracking.add' : 'inventory.tracking.edit',
                      ),
                      move: { kind: 'track' as const },
                    },
                  }
                : {}),
            },
          ]),
      {
        ...linesBlock(
          row,
          stores,
          prices?.query.status === 'ready' ? prices.query.data : [],
          setsPrices,
        ),
        ...(settleQuietly
          ? {
              action: {
                id: 'settleQuiet',
                label: ti(settleLabel),
                move: { kind: 'settle' },
              },
            }
          : {}),
      },
      ...(prices === null || prices.query.status === 'ready'
        ? []
        : [
            {
              kind: 'unread' as const,
              id: 'shippingPrice',
              title: ti('inventory.shippingPrice.section'),
              query: prices.query,
              onRetry: prices.onRetry,
            },
          ]),
      {
        kind: 'history',
        id: 'history',
        title: ti('inventory.transfer.detail.history'),
        events: transferHistory(row, stores),
        beside: true,
      },
    ],
    // Its history says who sent it.
    recorded: null,
    last: steps.includes('cancel')
      ? [
          {
            id: 'cancel',
            label: ti('inventory.transfer.action.cancel'),
            danger: true,
            move: { kind: 'cancel' },
          },
        ]
      : [],
  };
}

/** Each part; for whoever sees harga kirim, what the store pays for it and for all of them. */
function linesBlock(
  row: TransferDetailRow,
  stores: readonly StoreChoice[],
  prices: readonly ShippingPriceRow[],
  setsPrices: boolean,
): RecordBlock<TransferMove> {
  const total = prices.reduce<number | null>(
    (sum, { price, qty }) => (sum === null || price === null ? null : sum + price * qty),
    0,
  );
  return {
    kind: 'rows',
    id: 'lines',
    title: ti('inventory.transfer.detail.lines'),
    rows: row.lines.map((line) =>
      lineRow(
        row,
        line,
        stores,
        prices.find((price) => price.itemId === line.itemId),
        setsPrices,
      ),
    ),
    totals:
      prices.length === 0 || total === null
        ? []
        : [
            {
              id: 'shippingTotal',
              label: ti('inventory.shippingPrice.total'),
              amount: total,
              strong: true,
              ruled: true,
            },
          ],
  };
}

function lineRow(
  row: TransferDetailRow,
  line: TransferLineState,
  stores: readonly StoreChoice[],
  price: ShippingPriceRow | undefined,
  setsPrices: boolean,
): RecordRow<TransferMove> {
  const costs = price === undefined ? null : shippingPriceLines(price);
  return {
    id: `line.${line.itemId}`,
    title: line.name,
    detail: [
      lineProgress(line, row, stores),
      ...(costs === null ? [] : [costs.value, costs.source]),
    ].join('\n'),
    warning: lineStatus(line, row.stage),
    amount: price == null || price.price === null ? null : price.price * price.qty,
    ...(price !== undefined && canPriceLine(price, row, { sets: setsPrices })
      ? {
          action: {
            id: `shippingPrice.${line.itemId}.edit`,
            label: ti('inventory.shippingPrice.edit'),
            spoken: `${ti('inventory.shippingPrice.edit')} ${ti('inventory.shippingPrice.section')}: ${line.name}${
              price.price === null ? '' : `, ${formatMoney(price.price)}`
            }`,
            move: { kind: 'price' as const, price },
          },
        }
      : {}),
  };
}
