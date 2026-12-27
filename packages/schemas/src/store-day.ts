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

/** The first millisecond of a store day written `YYYY-MM-DD`. */
export function storeDayStart(day: string): number {
  return Date.parse(`${day}T00:00:00Z`) - STORE_UTC_OFFSET_MS;
}

/** The store day `days` after `day` (`2026-12-31` + 1 is `2027-01-01`). */
export function addStoreDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** How many store days before `today` `at` was: 0 on that day, 1 from the midnight after it. */
export function storeDaysSince(at: number, today: string): number {
  return Math.round((Date.parse(today) - Date.parse(storeDayOf(at))) / DAY_MS);
}

/** The store month `at` falls in, as `2026-11` (WIT, whatever the clock's own time zone). */
export function storeMonth(at: number): string {
  return storeDayOf(at).slice(0, 7);
}

/** The store's wall clock at `at`: the parts a device would read off its own clock set to WIT. */
export interface StoreClock {
  readonly year: number;
  /** 1–12. */
  readonly month: number;
  /** 1–31. */
  readonly day: number;
  /** 0 Sunday – 6 Saturday. */
  readonly weekday: number;
  readonly hours: number;
  readonly minutes: number;
}

/**
 * Reads `at` on the store's clock. Every calendar figure a screen shows or computes comes from here
 * (or `storeTime`), never from `Date`'s local getters, which follow the device's own time zone.
 */
export function storeClock(at: number): StoreClock {
  const shifted = new Date(at + STORE_UTC_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hours: shifted.getUTCHours(),
    minutes: shifted.getUTCMinutes(),
  };
}

/**
 * The instant the store's clock reads `year-month-day hours:minutes`. Out-of-range parts roll over
 * as `Date.UTC` does (day 0 is the previous month's last day, day 32 the next month's first).
 */
export function storeTime(
  year: number,
  month: number,
  day: number,
  hours = 0,
  minutes = 0,
): number {
  return Date.UTC(year, month - 1, day, hours, minutes) - STORE_UTC_OFFSET_MS;
}
