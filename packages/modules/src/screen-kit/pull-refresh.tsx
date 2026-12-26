// Pulling a page down on the phone: the device syncs, then the open page reads again, also what it
// asks the server for. It ends by itself, and with no internet it says so and leaves the page alone.
import { t } from '@bolusi/i18n';
import type { PullRefresh } from '@bolusi/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { tellPulled } from './pulled.js';
import { useDoneNote } from './toast.js';

/** The longest a pull shows itself working; a sync that needs longer goes on behind the page. */
export const PULL_LIMIT_MS = 10_000;
/** What a pull that reached `PULL_LIMIT_MS` comes to: whether it got through is not known yet. */
const STILL_SYNCING = 'STILL_SYNCING';

/**
 * Runs `sync` once: it settles with the code it failed with, or null once it got through. Null while
 * nothing syncs.
 */
export function usePullToRefresh(
  sync: (() => Promise<string | null>) | undefined,
): PullRefresh | null {
  const [refreshing, setRefreshing] = useState(false);
  const { say } = useDoneNote();
  const running = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const onRefresh = useCallback(() => {
    if (sync === undefined || running.current) return;
    running.current = true;
    setRefreshing(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve(STILL_SYNCING), PULL_LIMIT_MS);
    });
    void Promise.race([sync().catch(() => 'INTERNAL'), limit]).then((failure) => {
      clearTimeout(timer);
      running.current = false;
      if (!mounted.current) return;
      setRefreshing(false);
      if (failure !== null)
        say(
          t(
            failure === 'NETWORK'
              ? 'core.refresh.offline'
              : failure === STILL_SYNCING
                ? 'core.refresh.slow'
                : 'core.refresh.failed',
          ),
        );
      // With no internet there is nothing new to read.
      if (failure !== 'NETWORK') tellPulled();
    });
  }, [sync, say]);
  return useMemo(
    () => (sync === undefined ? null : { refreshing, onRefresh }),
    [sync, refreshing, onRefresh],
  );
}
