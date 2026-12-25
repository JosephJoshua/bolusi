// Saved Tanya AI charts on any screen (docs/ai.md, "Saved charts"): keeping a figure from an
// answer, and Beranda's list, counted on the server each time it is opened. Phone and PC draw this
// state; the rules live here once. Nothing is kept on the device.
import { useCallback, useEffect, useRef, useState } from 'react';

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
  const reload = useCallback(() => {
    setState({ kind: 'loading' });
    void load().then((outcome) => {
      if (live.current) setState(outcome);
    });
  }, [load, live]);
  useEffect(reload, [reload]);
  return {
    state,
    reload,
    removeFailed,
    remove: (id) => {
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

export type OverviewState<O, F extends string> =
  | { readonly kind: 'loading'; readonly last: O | null }
  | { readonly kind: 'listed'; readonly overview: O; readonly at: number }
  | { readonly kind: F; readonly last: O | null };

export interface Overview<O, P extends string, F extends string> {
  readonly state: OverviewState<O, F>;
  readonly period: P;
  readonly setPeriod: (period: P) => void;
  /** One store, or null for every store the person may read. */
  readonly storeId: string | null;
  readonly setStoreId: (storeId: string | null) => void;
  /** Counts every card again. */
  readonly reload: () => void;
}

/**
 * Beranda's cards for a period and a store, counted again on each change. While loading, the last
 * cards stay as they were (`last`) rather than blanking the page. When a count fails they stay only
 * if they answer the same question: never another period's or store's under the one now picked.
 */
export function useOverview<O, P extends string, F extends string>(
  load: (
    period: P,
    storeId: string | null,
  ) => Promise<
    { readonly kind: 'listed'; readonly overview: O; readonly at: number } | { readonly kind: F }
  >,
  initial: P,
): Overview<O, P, F> {
  const [period, setPeriod] = useState<P>(initial);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [state, setState] = useState<OverviewState<O, F>>({ kind: 'loading', last: null });
  const live = useLive();
  const asked = useRef(0);
  // The question the cards on the page answer.
  const answered = useRef<readonly unknown[]>([]);
  const reload = useCallback(() => {
    const ask = (asked.current += 1);
    const question = [load, period, storeId];
    setState((now) => ({ kind: 'loading', last: lastOf(now) }));
    void load(period, storeId).then((outcome) => {
      // Only the latest question fills the page: a slow answer for an old switch is dropped.
      if (!live.current || ask !== asked.current) return;
      if ('overview' in outcome) answered.current = question;
      const same = question.every((part, at) => part === answered.current[at]);
      setState((now): OverviewState<O, F> => {
        if ('overview' in outcome) return outcome;
        const failed: { readonly kind: F; readonly last: O | null } = {
          kind: outcome.kind,
          last: same ? lastOf(now) : null,
        };
        return failed;
      });
    });
  }, [load, period, storeId, live]);
  useEffect(reload, [reload]);
  return { state, period, setPeriod, storeId, setStoreId, reload };
}

function lastOf<O, F extends string>(state: OverviewState<O, F>): O | null {
  return 'overview' in state ? state.overview : state.last;
}

export function useLive(): { readonly current: boolean } {
  const live = useRef(true);
  useEffect(() => {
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
): { readonly state: LoadedState<L, F>; readonly reload: () => void } {
  const [state, setState] = useState<LoadedState<L, F>>({ kind: 'loading' });
  const live = useLive();
  const reload = useCallback(() => {
    setState({ kind: 'loading' });
    void load().then((outcome) => {
      if (live.current) setState(outcome);
    });
  }, [load, live]);
  useEffect(reload, [reload]);
  return { state, reload };
}
