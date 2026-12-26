// Figures counted on the server have no change of their own to follow: this says when an open page
// asks for them again. Phone and PC share the rules; each passes its own way to know it is in front
// (screens/front.ts, desktop/front.ts).
import { storeDayOf } from '@bolusi/schemas';
import { useEffect, useRef } from 'react';

import type { LiveSource } from './live.js';
import { onPulled } from './pulled.js';

/** How old figures may get before coming back to them counts again, and how often changes may. */
export const FRESH_MS = 60_000;
/** How often a page looks for a new day, or for the server again after it could not reach it. */
const LOOK_MS = 15_000;
/** Changes arrive one by one: wait this long for the rest of a sync before counting. */
const CHANGES_SETTLE_MS = 2_000;

/** Whether the app is what the person looks at. */
export interface FrontPort {
  readonly inFront: () => boolean;
  /** Called each time the app comes back in front. */
  readonly subscribe: (listener: () => void) => () => void;
}

/** What tells an open page that the server may now count something else. */
export interface PageLive {
  /** This device's records, changed here or by a sync; undefined where it keeps none. */
  readonly changes: LiveSource | undefined;
  readonly offline: boolean;
}

export interface FreshAsks {
  /** Why the last count failed, or null; all but `denied` may mend by asking again. */
  readonly failure: string | null;
  /** Counts the whole page again, quietly. */
  readonly refresh: () => void;
  /** Counts what this device's records may have moved, quietly. */
  readonly changed: () => void;
}

const mayMend = (failure: string | null): boolean => failure !== null && failure !== 'denied';

const old = (askedAt: number): boolean => Date.now() - askedAt >= FRESH_MS;

/**
 * Asks again: when the connection is back, when the app comes in front with figures over a minute
 * old, on a new store day, after a failure (soon where the server was
 * not reached, else each minute), when the page is pulled down, and at most once a minute while
 * records change. Never while the app is out of sight.
 */
export function useKeepFresh(live: PageLive, front: FrontPort, asks: FreshAsks): void {
  const now = useRef({ asks, offline: live.offline });
  now.current = { asks, offline: live.offline };
  const askedAt = useRef(0);
  const day = useRef('');
  const moved = useRef(false);
  const all = useRef(() => {
    askedAt.current = Date.now();
    day.current = storeDayOf(askedAt.current);
    moved.current = false;
    now.current.asks.refresh();
  }).current;

  const { changes } = live;
  useEffect(() => {
    // The page counts by itself as it opens.
    if (day.current === '') {
      askedAt.current = Date.now();
      day.current = storeDayOf(askedAt.current);
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = (): void => {
      moved.current = true;
      if (timer !== null || !front.inFront()) return;
      timer = setTimeout(
        () => {
          timer = null;
          if (!moved.current || !front.inFront()) return;
          askedAt.current = Date.now();
          moved.current = false;
          now.current.asks.changed();
        },
        Math.max(CHANGES_SETTLE_MS, askedAt.current + FRESH_MS - Date.now()),
      );
    };
    const beat = setInterval(() => {
      if (!front.inFront()) return;
      const { asks: latest, offline } = now.current;
      // A failed try may be the device not knowing yet that its connection is gone, or back.
      const again =
        !offline &&
        mayMend(latest.failure) &&
        (latest.failure === 'offline' || old(askedAt.current));
      if (again || storeDayOf(Date.now()) !== day.current) all();
    }, LOOK_MS);
    const stopFront = front.subscribe(() => {
      if (old(askedAt.current)) all();
      else if (moved.current) soon();
    });
    const stopChanges = changes?.subscribe(soon);
    const stopPulled = onPulled(all);
    return () => {
      if (timer !== null) clearTimeout(timer);
      clearInterval(beat);
      stopFront();
      stopChanges?.();
      stopPulled();
    };
  }, [changes, front, all]);

  const wasOffline = useRef(live.offline);
  useEffect(() => {
    const back = wasOffline.current && !live.offline;
    wasOffline.current = live.offline;
    if (back && (old(askedAt.current) || mayMend(now.current.asks.failure))) all();
  }, [live.offline, all]);
}
