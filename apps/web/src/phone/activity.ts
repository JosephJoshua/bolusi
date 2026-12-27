import type { CoreClient } from '@desktop/renderer/core-client.js';
import { useEffect, useRef, useState } from 'react';

/** How often touching and typing count as "still here" for the idle lock. */
const ACTIVITY_EVERY_MS = 5_000;
/** How long an open camera or signature pad keeps the lock away without a touch. */
const CAPTURE_KEEPS_AWAKE_MS = 15 * 60_000;

/** Tells the core the person is here: touching, typing, or with the camera or the pad open. */
export function useStayingHere(client: CoreClient, capturing: object | null): void {
  const since = useRef<number | null>(null);
  if (capturing === null) since.current = null;
  else since.current ??= Date.now();
  useEffect(() => {
    let last = 0;
    const here = (): void => {
      const now = Date.now();
      if (now - last < ACTIVITY_EVERY_MS) return;
      last = now;
      client.call('session.recordActivity').catch(() => undefined);
    };
    window.addEventListener('pointerdown', here, true);
    window.addEventListener('keydown', here, true);
    const waiting = window.setInterval(() => {
      if (since.current !== null && Date.now() - since.current < CAPTURE_KEEPS_AWAKE_MS) here();
    }, ACTIVITY_EVERY_MS);
    return () => {
      window.removeEventListener('pointerdown', here, true);
      window.removeEventListener('keydown', here, true);
      window.clearInterval(waiting);
    };
  }, [client]);
}

/** The time, counting while `ticking`: the PIN pad's wait after wrong PINs. */
export function useTicking(ticking: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return ticking ? now : Date.now();
}
