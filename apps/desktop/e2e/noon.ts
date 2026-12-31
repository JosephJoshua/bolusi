import { DEMO_TODAY } from '@bolusi/device/models/assistant/demo';
import { storeDayBounds } from '@bolusi/schemas';

/**
 * Noon at the store today, for the page's clock (`page.clock.install`): what a test reads as
 * "today", or types as a time already past, never depends on when it runs.
 */
export const NOON_TODAY = storeDayBounds(Date.now()).start + 12 * 3_600_000;

/**
 * Noon at the store on the day the demo's Laporan is dated from, late in a month: for a test that
 * needs the days or months before today, which the 1st or January would leave empty.
 */
export const NOON_DEMO =
  storeDayBounds(Date.parse(`${DEMO_TODAY}T03:00:00Z`)).start + 12 * 3_600_000;
