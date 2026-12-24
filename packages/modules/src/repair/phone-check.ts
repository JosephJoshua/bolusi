// Checking the phones in the store, as the phone and the PC share it: what a check records from
// the ticks, which rows a typed number or name keeps, and how the latest check reads.
import { formatDayTimeInText } from '@bolusi/i18n';

import { MAX_CHECKED_PHONES } from './constants.js';
import type { BoardView } from './flows.js';
import { tn } from './i18n.js';
import type { PhoneCheckRow, TicketSummaryRow } from './queries.js';

/** Servisan read per page while the check gathers every phone in the store. */
export const CHECK_PAGE = 100;
/** The most phones one check lists, as its op may name them. */
export const CHECK_MAX = MAX_CHECKED_PHONES;

/** What a check records: the listed phones ticked as found, and the rest as not found. */
export function checkResult(
  listed: readonly Pick<TicketSummaryRow, 'id'>[],
  ticked: ReadonlySet<string>,
): { readonly found: readonly string[]; readonly missing: readonly string[] } {
  const found: string[] = [];
  const missing: string[] = [];
  for (const row of listed) (ticked.has(row.id) ? found : missing).push(row.id);
  return { found, missing };
}

/**
 * Whether a row stays while someone types on the shelf: a part of its servisan number ("42" finds
 * K7Q-0042), the customer's name or the phone's model, case and spacing aside.
 */
export function checkMatches(
  row: Pick<TicketSummaryRow, 'ticketNumber' | 'customerName' | 'deviceBrand' | 'deviceModel'>,
  text: string,
): boolean {
  const wanted = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (wanted === '') return true;
  const digits = wanted.replace(/\D/g, '');
  if (digits !== '' && digits === wanted && row.ticketNumber.replace(/\D/g, '').includes(digits))
    return true;
  return [row.ticketNumber, row.customerName, `${row.deviceBrand} ${row.deviceModel}`].some(
    (value) => value.toLowerCase().includes(wanted),
  );
}

/** A phone the latest check did not find and that is still here: it waits on someone. */
export function flaggedMissing(
  row: Pick<TicketSummaryRow, 'location' | 'outAt' | 'missingSince'>,
): boolean {
  return row.location === 'in_store' && row.outAt === null && row.missingSince !== null;
}

/** The board views a check is started from, and that say when the last one was. */
export function showsPhoneCheck(view: BoardView, searching: boolean): boolean {
  return !searching && (view === 'inStore' || view === 'missing');
}

/** When the last check was, and who walked it. */
export function lastCheckText(lastCheck: PhoneCheckRow | null): string {
  if (lastCheck === null) return tn('repair.check.never');
  const time = formatDayTimeInText(lastCheck.checkedAt);
  return lastCheck.checkedByName === null
    ? tn('repair.check.lastNoName', { time })
    : tn('repair.check.last', { time, name: lastCheck.checkedByName });
}
