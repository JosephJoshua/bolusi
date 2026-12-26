// The window's view of the core: connect once, then hold the latest state the core pushes.
import { useEffect, useState } from 'react';

import { CORE_EVENTS, type CoreState } from '../core/api.js';
import type { CoreClient } from './core-client.js';

import { connectToCore, followLocale, hasCoreBridge, latestCoreState } from './core-client.js';

export type CoreView =
  | { readonly mode: 'connecting' }
  | { readonly mode: 'demo' }
  | { readonly mode: 'unavailable' }
  | { readonly mode: 'otherTab' }
  | { readonly mode: 'noStorage' }
  | { readonly mode: 'live'; readonly client: CoreClient; readonly state: CoreState | null };

export function useCore(): CoreView {
  // The demo needs no connection, so it shows on the first paint.
  const [view, setView] = useState<CoreView>(() =>
    hasCoreBridge() ? { mode: 'connecting' } : { mode: 'demo' },
  );
  useEffect(() => {
    if (!hasCoreBridge()) return;
    let live = true;
    let stop: (() => void) | null = null;
    void connectToCore().then((connection) => {
      if (!live) return;
      if (connection.mode !== 'live') {
        setView({ mode: connection.mode });
        return;
      }
      const { client } = connection;
      const first = latestCoreState();
      followLocale(first);
      setView({ mode: 'live', client, state: first });
      const off = client.on(CORE_EVENTS.state, (state) => {
        followLocale(state as CoreState);
        setView({ mode: 'live', client, state: state as CoreState });
      });
      // The connection lives as long as the page; only this listener goes.
      stop = off;
    });
    return () => {
      live = false;
      stop?.();
    };
  }, []);
  return view;
}
