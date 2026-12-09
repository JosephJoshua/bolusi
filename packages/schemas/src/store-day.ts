// The store's business day. Stores keep local WIT hours (UTC+9, no daylight saving), so the server
// and every device count a day the same way, whatever time zone their own clock is set to.

/** How far store time is ahead of UTC. */
export const STORE_UTC_OFFSET_MS = 9 * 3_600_000;

const DAY_MS = 86_400_000;

/** The store day `at` falls on: its first millisecond, and the first of the next day. */
export function storeDayBounds(at: number): { readonly start: number; readonly end: number } {
  const start = Math.floor((at + STORE_UTC_OFFSET_MS) / DAY_MS) * DAY_MS - STORE_UTC_OFFSET_MS;
  return { start, end: start + DAY_MS };
}

/** The store day `at` falls on, as `YYYY-MM-DD`. */
export function storeDayOf(at: number): string {
  return new Date(at + STORE_UTC_OFFSET_MS).toISOString().slice(0, 10);
}

/** The store month `at` falls in, as `2026-11` (WIT, whatever the clock's own time zone). */
export function storeMonth(at: number): string {
  return storeDayOf(at).slice(0, 7);
}
