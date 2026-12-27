import { useEffect, useRef } from 'react';

import type { CoreClient } from './core-client.js';

/** How often clicking, touching and typing count as "still here" for the idle lock. */
const ACTIVITY_EVERY_MS = 5_000;
/** How long an open camera or signature pad keeps the lock away without a touch. */
const CAPTURE_KEEPS_AWAKE_MS = 15 * 60_000;

/**
 * Tells the core the person is here: clicking, touching, typing, or waiting since `waitingSince` on
 * a camera or a signature. A page shown again is checked at once: a browser may have stopped it,
 * and the core's own timer with it, for longer than the lock allows.
 */
export function useStayingHere(client: CoreClient, waitingSince: () => number | null): void {
  const since = useRef(waitingSince);
  since.current = waitingSince;
  useEffect(() => {
    let last = 0;
    const here = (): void => {
      const now = Date.now();
      if (now - last < ACTIVITY_EVERY_MS) return;
      last = now;
      client.call('session.recordActivity').catch(() => undefined);
    };
    const shown = (): void => {
      if (document.visibilityState === 'visible') {
        client.call('session.checkIdle').catch(() => undefined);
      }
    };
    window.addEventListener('pointerdown', here, true);
    window.addEventListener('keydown', here, true);
    document.addEventListener('visibilitychange', shown);
    window.addEventListener('pageshow', shown);
    const waiting = window.setInterval(() => {
      const from = since.current();
      if (from !== null && Date.now() - from < CAPTURE_KEEPS_AWAKE_MS) here();
    }, ACTIVITY_EVERY_MS);
    return () => {
      window.removeEventListener('pointerdown', here, true);
      window.removeEventListener('keydown', here, true);
      document.removeEventListener('visibilitychange', shown);
      window.removeEventListener('pageshow', shown);
      window.clearInterval(waiting);
    };
  }, [client]);
}
