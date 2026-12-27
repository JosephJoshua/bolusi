// Saved Tanya AI charts on any screen (docs/ai.md, "Saved charts"): keeping a figure from an
// answer, and Beranda's list, counted on the server each time it is opened. Phone and PC draw this
// state; the rules live here once. Nothing is kept on the device.
import { storeDayOf } from '@bolusi/schemas';
import { useCallback, useEffect, useInsertionEffect, useRef, useState } from 'react';

import { useLeftAs } from './left-as.js';

/** Where keeping one figure got to: not yet, on its way, or what the server said. */
export type ChartSaveState<R extends string> = 'idle' | 'saving' | R;

export interface ChartSaves<S, R extends string> {
  readonly state: (key: string) => ChartSaveState<R>;
  /** Keeps the figure under `key`; a second press while it is on its way does nothing. */
  readonly save: (key: string, spec: S) => void;
}

export function useChartSaves<S, R extends string>(
  save: (spec: S) => Promise<R>,
): ChartSaves<S, R> {
  const [states, setStates] = useState<ReadonlyMap<string, ChartSaveState<R>>>(new Map());
  const live = useLive();
  const set = (key: string, state: ChartSaveState<R>): void =>
    setStates((now) => new Map(now).set(key, state));
  return {
    state: (key) => states.get(key) ?? 'idle',
    save: (key, spec) => {
      if (states.get(key) === 'saving') return;
      set(key, 'saving');
      void save(spec).then((outcome) => {
        if (live.current) set(key, outcome);
      });
    },
  };
}

export type SavedChartsState<C, F extends string> =
  | { readonly kind: 'loading' }
  | { readonly kind: 'listed'; readonly charts: readonly C[] }
  | { readonly kind: F };

export interface SavedCharts<C, F extends string> {
  readonly state: SavedChartsState<C, F>;
  /** Counts them all again. */
  readonly reload: () => void;
  /** The same with the list left as it is until the answer; a failure leaves it so. */
  readonly refresh: () => void;
  /** Takes one off at once; if the server refuses, the list is counted again and says why. */
  readonly remove: (id: string) => void;
  /** Why the last removal did not go through, until the next one. */
  readonly removeFailed: F | null;
}

export function useSavedCharts<C extends { readonly id: string }, F extends string>(
  load: () => Promise<
    { readonly kind: 'listed'; readonly charts: readonly C[] } | { readonly kind: F }
  >,
  remove: (id: string) => Promise<'removed' | F>,
): SavedCharts<C, F> {
  const [state, setState] = useState<SavedChartsState<C, F>>({ kind: 'loading' });
  const [removeFailed, setRemoveFailed] = useState<F | null>(null);
  const live = useLive();
  const asked = useRef(0);
  /** An answer is on its way, so asking quietly for the same adds nothing. */
  const waiting = useRef(false);
  const count = useCallback(
    (quiet: boolean) => {
      if (quiet && waiting.current) return;
      const ask = (asked.current += 1);
      waiting.current = true;
      if (!quiet) setState({ kind: 'loading' });
      void load().then((outcome) => {
        // A list asked for before a chart was taken off still holds it, so it is dropped.
        if (!live.current || ask !== asked.current) return;
        waiting.current = false;
        setState((now) =>
          quiet && 'charts' in now && !('charts' in outcome) && mayKeep(outcome.kind)
            ? now
            : outcome,
        );
      });
    },
    [load, live],
  );
  const reload = useCallback(() => count(false), [count]);
  const refresh = useCallback(() => count(true), [count]);
  useEffect(reload, [reload]);
  return {
    state,
    reload,
    refresh,
    removeFailed,
    remove: (id) => {
      asked.current += 1;
      waiting.current = false;
      setRemoveFailed(null);
      setState((now) =>
        'charts' in now
          ? { kind: 'listed', charts: now.charts.filter((chart) => chart.id !== id) }
          : now,
      );
      void remove(id).then((outcome) => {
        if (!live.current || outcome === 'removed') return;
        setRemoveFailed(outcome);
        reload();
      });
    },
  };
}

/** What was counted last and when, while there is something to show for it. */
interface LastCounted<O> {
  readonly last: O | null;
  readonly at: number | null;
}

export type OverviewState<O, F extends string> =
  | ({ readonly kind: 'loading' } & LastCounted<O>)
  | { readonly kind: 'listed'; readonly overview: O; readonly at: number }
  | ({ readonly kind: F } & LastCounted<O>);

export interface Overview<O, P extends string, F extends string> {
  readonly state: OverviewState<O, F>;
  readonly period: P;
  readonly setPeriod: (period: P) => void;
  /** One store, or null for every store the person may read. */
  readonly storeId: string | null;
  readonly setStoreId: (storeId: string | null) => void;
  /** Counts every card again. */
  readonly reload: () => void;
  /** The same with the cards left as they are until the answer. */
  readonly refresh: () => void;
}

/**
 * Beranda's cards for a period and a store, counted again on each change. While loading, the last
 * cards stay (`last`) rather than blanking the page. After a failure they stay only if they are of
 * the very period, store and store day asked for: never one period's figures under another's name.
 * The period and the store are still picked when `page` is opened again (left-as.tsx); null keeps
 * nothing.
 */
export function useOverview<O, P extends string, F extends string>(
  load: (
    period: P,
    storeId: string | null,
  ) => Promise<
    { readonly kind: 'listed'; readonly overview: O; readonly at: number } | { readonly kind: F }
  >,
  initial: P,
  page: string | null,
  /** The store it opens on; null, every one. */
  initialStore: string | null = null,
): Overview<O, P, F> {
  const [period, setPeriod] = useLeftAs<P>(page === null ? null : `${page}.period`, initial);
  const [storeId, setStoreId] = useLeftAs<string | null>(
    page === null ? null : `${page}.store`,
    initialStore,
  );
  const [state, setState] = useState<OverviewState<O, F>>({
    kind: 'loading',
    last: null,
    at: null,
  });
  const live = useLive();
  const asked = useRef(0);
  /** What an answer on its way was asked for: asking quietly for the same adds nothing. */
  const waiting = useRef<readonly unknown[] | null>(null);
  const counted = useRef<{
    readonly of: readonly unknown[];
    readonly overview: O;
    readonly at: number;
  } | null>(null);
  const count = useCallback(
    (quiet: boolean) => {
      const of = [load, period, storeId, storeDayOf(Date.now())];
      if (quiet && waiting.current !== null && same(waiting.current, of)) return;
      const ask = (asked.current += 1);
      waiting.current = of;
      const last = (): LastCounted<O> => ({
        last: counted.current?.overview ?? null,
        at: counted.current?.at ?? null,
      });
      if (!quiet) setState({ kind: 'loading', ...last() });
      void load(period, storeId).then((outcome) => {
        // Only the latest question fills the page: a slow answer for an old switch is dropped.
        if (!live.current || ask !== asked.current) return;
        waiting.current = null;
        if ('overview' in outcome) {
          counted.current = { of, overview: outcome.overview, at: outcome.at };
          setState(outcome);
          return;
        }
        const kept = counted.current;
        if (kept !== null && !(mayKeep(outcome.kind) && same(kept.of, of))) counted.current = null;
        const failed: { readonly kind: F } & LastCounted<O> = { kind: outcome.kind, ...last() };
        setState(failed);
      });
    },
    [load, period, storeId, live],
  );
  const reload = useCallback(() => count(false), [count]);
  const refresh = useCallback(() => count(true), [count]);
  useEffect(reload, [reload]);
  return { state, period, setPeriod, storeId, setStoreId, reload, refresh };
}

const same = (a: readonly unknown[], b: readonly unknown[]): boolean =>
  a.every((part, i) => part === b[i]);

/** What was read stays after a failure, unless it is that the person may no longer read it. */
const mayKeep = (failure: string): boolean => failure !== 'denied';

/**
 * Whether the screen is still there, so an answer still has somewhere to land. Hidden behind the
 * PC's idle lock counts: an ordinary effect is cleaned up as the page is hidden, which would leave
 * what waits for the answer waiting for good, and an insertion effect only as it goes.
 */
export function useLive(): { readonly current: boolean } {
  const live = useRef(true);
  useInsertionEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  return live;
}

/** What was counted stays good this long: going back and forth on a screen does not count again. */
const HELD_MS = 5 * 60_000;

/** `load`, its answer held a few minutes while the screen is open; a failure is tried again. */
export function useHeld<L extends { readonly kind: 'listed' }, F extends string>(
  load: () => Promise<L | { readonly kind: F }>,
): () => Promise<L | { readonly kind: F }> {
  const held = useRef<{ readonly at: number; readonly outcome: L } | null>(null);
  return useCallback(async () => {
    const last = held.current;
    if (last !== null && Date.now() - last.at < HELD_MS) return last.outcome;
    const outcome = await load();
    held.current = 'kind' in outcome && isListed(outcome) ? { at: Date.now(), outcome } : null;
    return outcome;
  }, [load]);
}

const isListed = <L extends { readonly kind: 'listed' }>(
  outcome: L | { readonly kind: string },
): outcome is L => outcome.kind === 'listed';

export type LoadedState<L extends { readonly kind: 'listed' }, F extends string> =
  { readonly kind: 'loading' } | L | { readonly kind: F };

/**
 * Something counted on the server as a screen opens, and again on `reload`: Beranda's evening
 * summary, what Tanya AI says first.
 */
export function useLoaded<L extends { readonly kind: 'listed' }, F extends string>(
  load: () => Promise<L | { readonly kind: F }>,
): {
  readonly state: LoadedState<L, F>;
  readonly reload: () => void;
  /** Counts it again with what was read left as it is until the answer; a failure leaves it so. */
  readonly refresh: () => void;
} {
  const [state, setState] = useState<LoadedState<L, F>>({ kind: 'loading' });
  const live = useLive();
  const asked = useRef(0);
  /** An answer is on its way, so asking quietly for the same adds nothing. */
  const waiting = useRef(false);
  const count = useCallback(
    (quiet: boolean) => {
      if (quiet && waiting.current) return;
      const ask = (asked.current += 1);
      waiting.current = true;
      if (!quiet) setState({ kind: 'loading' });
      void load().then((outcome) => {
        if (!live.current || ask !== asked.current) return;
        waiting.current = false;
        setState((now) =>
          quiet && isListed(now) && !isListed(outcome) && mayKeep(outcome.kind) ? now : outcome,
        );
      });
    },
    [load, live],
  );
  const reload = useCallback(() => count(false), [count]);
  const refresh = useCallback(() => count(true), [count]);
  useEffect(reload, [reload]);
  return { state, reload, refresh };
}
