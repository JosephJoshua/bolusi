// A customer's other servisan, listed on each of their servisan (owner decision, 2026-11-28): the
// counter sees at a glance that the phone came back under warranty, or that this is a regular.
//
// Platform-free, so the phone and the counter PC list the same rows with the same words.
import { formatDay, joinFactsWhole, keepCodeWhole } from '@bolusi/i18n';

import { amountOwed, endedUnrepaired, ticketStatus } from './flows.js';
import { tn } from './i18n.js';
import { statusLabel } from './labels.js';
import type { TicketSummaryRow } from './queries.js';

/** How many of the customer's servisan each read asks for: `listTickets` pages at 100. */
export const PAST_REPAIRS_LIMIT = 100;
/** How many visits of one phone are looked through. */
export const PHONE_VISITS_MAX = 100;
/** How many show before "Tampilkan semua". */
export const PAST_REPAIRS_SHOWN = 5;

/** The customer's servisan other than this one, newest first as `listTickets` returns them. */
export function otherRepairs(
  rows: readonly TicketSummaryRow[],
  ticketId: string,
): TicketSummaryRow[] {
  return rows.filter((row) => row.id !== ticketId);
}

/** The servisan a search for this IMEI found that are of this very phone, newest first. */
export function samePhone<T extends Pick<TicketSummaryRow, 'id' | 'deviceImei' | 'createdAt'>>(
  found: readonly T[],
  imei: string,
  ticketId: string | undefined,
): T[] {
  return found
    .filter((row) => row.deviceImei === imei && row.id !== ticketId)
    .sort((a, b) => b.createdAt - a.createdAt);
}

export interface PastRepairLine {
  readonly id: string;
  /** The phone, as the board names it; whose it was in a list of one phone's servisan. */
  readonly title: string;
  /** When it came in, its number and where it stands; the complaint on the next line. */
  readonly detail: string;
  /** What the customer was charged: the repair, or the fee of a cancel. */
  readonly amount: number;
}

/**
 * One row of a servisan's lists of others. `imei` is the phone in hand: the customer's other
 * servisan of that very phone say so.
 */
export function pastRepairLine(
  row: TicketSummaryRow,
  { imei = null, byCustomer = false }: { imei?: string | null; byCustomer?: boolean } = {},
): PastRepairLine {
  const ended = endedUnrepaired(row);
  return {
    id: row.id,
    title: byCustomer
      ? row.customerName
      : [row.deviceBrand, row.deviceModel].filter((s) => s.trim() !== '').join(' '),
    // When, which and where it stands on one line that wraps only between facts; the complaint on a
    // line of its own, so a wrap never starts a line with "·".
    detail: [
      joinFactsWhole([
        formatDay(row.createdAt),
        keepCodeWhole(row.ticketNumber),
        // A cancelled phone that went home says it was cancelled, not only "Sudah diambil".
        ...(ended === null ? [] : [statusLabel(ended)]),
        statusLabel(ticketStatus(row)),
        ...(imei !== null && !byCustomer && row.deviceImei === imei
          ? [tn('repair.pastRepairs.samePhone')]
          : []),
      ]),
      row.complaint.trim(),
    ]
      .filter((s) => s !== '')
      .join('\n'),
    amount: amountOwed(row),
  };
}
