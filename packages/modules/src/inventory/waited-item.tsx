// Who at this store waits for an item: servisan stopped for the part and bookings that need it, each
// opening where it lives, and how many are on their way here. Shown on the item's page, so whoever
// sells or moves the last one knows it is spoken for.
import { formatDay } from '@bolusi/i18n';

import type { NamedRecordRef } from '../screen-kit/record-links.js';
import { MOVEMENT_RECORD } from './constants.js';
import { ti } from './i18n.js';
import type { WaitedItemRow } from './queries.js';
import { useInventoryQuery } from './runtime.js';

export interface WaitingLine {
  readonly key: string;
  /** "Servisan" or "Janji". */
  readonly label: string;
  /** The servisan's number, or the booking's day. */
  readonly value: string;
  /** The servisan it opens; null for a booking. */
  readonly record: NamedRecordRef | null;
}

export interface WaitedItem {
  readonly lines: readonly WaitingLine[];
  /** "3 sedang dikirim ke toko ini"; null when none are. */
  readonly onTheWay: string | null;
}

export function waitedItem(
  row: Pick<WaitedItemRow, 'tickets' | 'bookings' | 'onTheWay'>,
  now: number,
): WaitedItem {
  return {
    lines: [
      ...row.tickets.map(({ ticketId, ticketNumber }) => ({
        key: ticketId,
        label: ti('inventory.waited.ticket'),
        value: ticketNumber,
        record: { kind: MOVEMENT_RECORD.ticket, id: ticketId },
      })),
      ...row.bookings.map(({ bookingId, at }) => ({
        key: bookingId,
        label: ti('inventory.waited.booking'),
        value: formatDay(at, now),
        record: null,
      })),
    ],
    onTheWay: row.onTheWay > 0 ? ti('inventory.waited.onTheWay', { count: row.onTheWay }) : null,
  };
}

/** Those waiting for `itemId`, kept live; null while nobody does. */
export function useWaitedItem(itemId: string): WaitedItem | null {
  const query = useInventoryQuery(async (rt) => {
    const now = (rt.now ?? Date.now)();
    const row = (await rt.query('waitedItems', { now })).rows.find((one) => one.id === itemId);
    return row === undefined ? null : waitedItem(row, now);
  }, `waitedItem:${itemId}`);
  return query.status === 'ready' ? query.data : null;
}
