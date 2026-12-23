import { DEMO_TODAY } from '@bolusi/device/models/assistant/demo';

import { HARNESS_NOW } from './seed.js';

/** The screens the server answers, whose made-up answers are dated from `DEMO_TODAY`. */
const ANSWERED_SCREENS: ReadonlySet<string> = new Set(['assistant', 'beranda', 'ahead', 'reports']);

/**
 * The browser's clock starts at the time everything made up on a screen is dated from, so a screen
 * that reads `Date.now()` finds what was ordered this morning ordered this morning, whatever day it
 * really is.
 */
export function startHarnessClock(): void {
  const screen =
    typeof window === 'undefined'
      ? null
      : new URLSearchParams(window.location.search).get('screen');
  const start =
    screen !== null && ANSWERED_SCREENS.has(screen)
      ? Date.parse(`${DEMO_TODAY}T03:00:00Z`)
      : HARNESS_NOW;
  const real = Date.now.bind(Date);
  const ahead = start - real();
  Date.now = () => real() + ahead;
}
