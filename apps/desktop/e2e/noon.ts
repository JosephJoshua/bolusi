import { storeDayBounds } from '@bolusi/schemas';

/**
 * Noon at the store today, for the page's clock (`page.clock.install`): what a test reads as
 * "today", or types as a time already past, never depends on when it runs.
 */
export const NOON_TODAY = storeDayBounds(Date.now()).start + 12 * 3_600_000;
