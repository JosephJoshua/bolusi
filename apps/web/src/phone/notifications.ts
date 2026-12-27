import { browserPushBridge, type BrowserAlerts } from '@desktop/renderer/browser-push.js';
import { resolvePushRequest, type PushRouteRequest } from '@mobile/src/push/router.js';
import { useCallback, useEffect, useState } from 'react';

const OFFER_KEY = 'bolusi.push.offerDismissed';

/** Asks once whether to turn this browser's notifications on; null when it is not to be asked. */
export function useNotificationOffer(
  alerts: BrowserAlerts | undefined,
): ((allow: boolean) => void) | null {
  const [answered, setAnswered] = useState(() => window.localStorage.getItem(OFFER_KEY) === '1');
  const turnOn = alerts?.turnOn;
  const answer = useCallback(
    (allow: boolean) => {
      window.localStorage.setItem(OFFER_KEY, '1');
      setAnswered(true);
      if (allow) turnOn?.();
    },
    [turnOn],
  );
  return alerts?.status === 'off' && !answered ? answer : null;
}

/** The place the last clicked notification is about, until it is opened. */
export function usePushTaps(): {
  readonly route: PushRouteRequest | null;
  readonly taken: () => void;
} {
  const [route, setRoute] = useState<PushRouteRequest | null>(null);
  useEffect(
    () =>
      browserPushBridge()?.onOpen((data) => {
        const request = resolvePushRequest(data);
        // A new object for each click, so the same place opens again.
        if (request !== null) setRoute({ ...request });
      }),
    [],
  );
  const taken = useCallback(() => setRoute(null), []);
  return { route, taken };
}
