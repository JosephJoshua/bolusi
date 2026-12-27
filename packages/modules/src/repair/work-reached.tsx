// Work that reached whoever is signed in on the installed PC app (shared/reached.ts): Windows says so
// while Bolusi is behind another program, as a phone or a browser is told by the server.
import { useEffect, useState } from 'react';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { PURCHASING_PERMISSION } from '../purchasing/constants.js';
import { useLiveQuery, type LiveSource } from '../screen-kit/index.js';
import { reaches, type Reached } from '../shared/reached.js';
import { REPAIR_PERMISSION } from './constants.js';
import type { RepairRuntime } from './runtime.js';

/** Older than this it is no news: a PC opened after a holiday does not tell of last week. */
const NEWS_MS = 3 * 24 * 60 * 60_000;

/** A store that changes its bill after giving a phone back writes the giving back again. */
const idOf = (news: Reached): string =>
  news.kind === 'phoneDone' ? `${news.kind}:${news.id}` : `${news.kind}:${news.id}:${news.at}`;

export interface WorkReached {
  /** How many times something reached them since they signed in: it only grows. */
  readonly count: number;
  /** What did the last time, the newest of each kind. */
  readonly news: readonly Reached[];
}

/** What of `now` is not in `seen`, which it then holds: the newest of each kind. */
export function newlyReached(now: readonly Reached[], seen: Set<string>): readonly Reached[] {
  const newest = new Map<Reached['kind'], Reached>();
  for (const news of now) {
    if (seen.has(idOf(news))) continue;
    seen.add(idOf(news));
    if (news.at > (newest.get(news.kind)?.at ?? -Infinity)) newest.set(news.kind, news);
  }
  return [...newest.values()];
}

/**
 * What each person here was told of, by store: kept while the window is open, so work that came in
 * while they visited another store, or a colleague was signed in, is still news when they are back.
 */
const told = new Map<string, Set<string>>();

/** Counts what reaches `userId` in this store from when its records were first read for them. */
export function useWorkReached(
  runtime: RepairRuntime,
  { userId, storeId }: { readonly userId: string; readonly storeId: string },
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
  const place = `${userId}:${storeId}`;
  const [reached, setReached] = useState<WorkReached>({ count: 0, news: [] });
  useEffect(() => {
    if (rows === null) return;
    const seen = told.get(place);
    if (seen === undefined) {
      const first = new Set<string>();
      newlyReached(rows, first);
      told.set(place, first);
      return;
    }
    const news = newlyReached(rows, seen);
    if (news.length > 0) setReached(({ count }) => ({ count: count + 1, news }));
  }, [rows, place]);
  return reached;
}
