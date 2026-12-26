import { useCallback, useEffect, useRef, useState } from 'react';

import type { SharedIn, ShareInPort } from './share-in.js';

/** How long something shared in waits for somebody to unlock, before it is let go. */
export const SHARED_WAIT_MS = 15 * 60_000;

/**
 * What another app shared in, held until it is sent or let go: one at a time, the newest. It is for
 * whoever signs in next and nobody after them, so a person never finds what another shared.
 */
export function useSharedIn(
  port: Pick<ShareInPort, 'subscribe' | 'drop'> | undefined,
  userId: string | null,
): { readonly share: SharedIn | null; readonly done: (share: SharedIn) => void } {
  const [share, setShare] = useState<SharedIn | null>(null);
  const held = useRef<SharedIn | null>(null);
  const forUser = useRef<string | null>(null);
  const hold = useCallback(
    (next: SharedIn | null) => {
      if (held.current !== null) port?.drop(held.current);
      held.current = next;
      forUser.current = null;
      setShare(next);
    },
    [port],
  );
  useEffect(() => port?.subscribe(hold), [hold, port]);
  useEffect(() => {
    if (share === null || userId === null) return;
    if (forUser.current === null) forUser.current = userId;
    else if (forUser.current !== userId) hold(null);
  }, [hold, share, userId]);
  useEffect(() => {
    if (share === null || userId !== null) return undefined;
    const timer = setTimeout(() => hold(null), SHARED_WAIT_MS);
    return () => clearTimeout(timer);
  }, [hold, share, userId]);
  const done = useCallback(
    (one: SharedIn) => {
      if (held.current?.id === one.id) hold(null);
    },
    [hold],
  );
  return { share: forUser.current !== null && forUser.current !== userId ? null : share, done };
}
