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
