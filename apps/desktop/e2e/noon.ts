import { DEMO_TODAY } from '@bolusi/device/models/assistant/demo';
import { storeDayBounds } from '@bolusi/schemas';

/**
 * Noon at the store on the day the demo's Laporan is dated from, for the page's clock
 * (`page.clock.install`): what a test reads as "today", or types as a time already past, never
 * depends on when it runs. It is late in a month, so yesterday and the months before are there to
 * read, which the 1st or January would leave empty.
 */
export const NOON_DEMO =
  storeDayBounds(Date.parse(`${DEMO_TODAY}T03:00:00Z`)).start + 12 * 3_600_000;
