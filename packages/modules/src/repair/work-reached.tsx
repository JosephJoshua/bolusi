// Work that reached whoever is signed in on the installed PC app (shared/reached.ts): Windows says so
// while Bolusi is behind another program, as a phone or a browser is told by the server.
import { useEffect, useRef, useState } from 'react';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { PURCHASING_PERMISSION } from '../purchasing/constants.js';
import { useLiveQuery, type LiveSource } from '../screen-kit/index.js';
import { reaches, type Reached } from '../shared/reached.js';
import { REPAIR_PERMISSION } from './constants.js';
import type { RepairRuntime } from './runtime.js';

/** Older than this it is no news: a PC opened after a holiday does not tell of last week. */
const NEWS_MS = 3 * 24 * 60 * 60_000;

const idOf = (news: Reached): string => `${news.kind}:${news.id}:${String(news.at)}`;

export interface WorkReached {
  /** How many reached them since they signed in: it only grows. */
  readonly count: number;
  readonly latest: Reached | null;
}

/** The newest of `now` not in `seen`, which it then holds; null where nothing is new. */
export function newlyReached(now: readonly Reached[], seen: Set<string>): Reached | null {
  const fresh = now.filter((news) => !seen.has(idOf(news)));
  for (const news of fresh) seen.add(idOf(news));
  return fresh.reduce<Reached | null>(
    (latest, news) => (latest === null || news.at > latest.at ? news : latest),
    null,
  );
}

/** Counts what reaches `userId` in this store from when its records were first read for them. */
export function useWorkReached(
  runtime: RepairRuntime,
  userId: string,
  now: () => number,
): WorkReached {
  const state = useLiveQuery<LiveSource, readonly Reached[]>(
    runtime,
    async () => {
      const since = now() - NEWS_MS;
      const { inventory, purchasing } = runtime;
      const none = { rows: [] as readonly Reached[] };
      const pages = await Promise.all([
        runtime.hasPermission(REPAIR_PERMISSION.read)
          ? runtime.query('workReached', { since })
          : none,
        inventory?.hasPermission(INVENTORY_PERMISSION.read) === true
          ? inventory.query('goodsReached', { since })
          : none,
        purchasing?.hasPermission(PURCHASING_PERMISSION.buy) === true
          ? purchasing.query('deliveriesReached', { since })
          : none,
      ]);
      const holds = (permission: string): boolean =>
        [runtime, inventory, purchasing].some((one) => one?.hasPermission(permission) === true);
      return pages
        .flatMap((page) => page.rows)
        .filter((news) => reaches(news, { userId, hasPermission: holds }));
    },
    'workReached',
  );
  const rows = state.status === 'ready' ? state.data : null;
  const seen = useRef<{
    readonly runtime: RepairRuntime;
    readonly userId: string;
    ids: Set<string>;
  } | null>(null);
  const [reached, setReached] = useState<WorkReached>({ count: 0, latest: null });
  useEffect(() => {
    if (rows === null) return;
    const known = seen.current;
    if (known === null || known.runtime !== runtime || known.userId !== userId) {
      const ids = new Set<string>();
      newlyReached(rows, ids);
      seen.current = { runtime, userId, ids };
      return;
    }
    const latest = newlyReached(rows, known.ids);
    if (latest !== null) setReached(({ count }) => ({ count: count + 1, latest }));
  }, [rows, runtime, userId]);
  return reached;
}
