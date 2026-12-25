// When a bon falls due: the one rule behind Perlu dicek, the checkout, a customer's page and their
// bill.
import { storeDayBounds } from '@bolusi/schemas';

import { DAY_MS } from './constants.js';

/**
 * When a bon taken at `since` falls due, for a customer whose category gives `bonDays`: at the end of
 * that store day (WIT), so it is on time all of the day the counter reads, whatever hour it was made.
 */
export function bonDueAt(since: number, bonDays: number): number {
  return storeDayBounds(since).end + bonDays * DAY_MS - 1;
}
