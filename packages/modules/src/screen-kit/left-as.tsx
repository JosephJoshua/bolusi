// How a screen was left: the kind picked in Perlu dicek, Ringkasan's period and store, how far down
// it was scrolled, a question half typed. Opening something else unmounts the screen, so the app
// holds these above it (`LeftAsProvider`) for as long as it runs. They are one person's: a lock keeps
// them, and somebody else signing in on the shared device starts with none.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';

type Held = Map<string, unknown>;

const LeftAsContext = createContext<Held | null>(null);

export function LeftAsProvider({
  personId,
  children,
}: {
  /** Whoever is signed in; null while nobody is. */
  readonly personId: string | null;
  readonly children: ReactNode;
}): React.JSX.Element {
  const held = useRef<{ personId: string | null; values: Held }>({ personId, values: new Map() });
  if (personId !== null && personId !== held.current.personId) {
    held.current = { personId, values: new Map() };
  }
  return <LeftAsContext.Provider value={held.current.values}>{children}</LeftAsContext.Provider>;
}

/** `useState` whose value is still there when the screen is opened again; no key keeps nothing. */
export function useLeftAs<T>(key: string | null, initial: T): readonly [T, (next: T) => void] {
  const held = useContext(LeftAsContext);
  const [value, setValue] = useState<T>(() =>
    key !== null && held?.has(key) === true ? (held.get(key) as T) : initial,
  );
  const set = useCallback(
    (next: T) => {
      if (key !== null) held?.set(key, next);
      setValue(next);
    },
    [held, key],
  );
  return [value, set];
}

/**
 * What a screen is opened with once: a list leaves itself here as it opens one of its records, so
 * back finds it open again, and a page leaves where another opens. Opened any other way, nothing.
 */
export function useHandOver<T>(key: string): readonly [T | null, (value: T) => void] {
  const held = useContext(LeftAsContext);
  const [given] = useState<T | null>(() => (held?.get(key) as T | undefined) ?? null);
  useEffect(() => {
    held?.delete(key);
  }, [held, key]);
  const leave = useCallback((value: T) => void held?.set(key, value), [held, key]);
  return [given, leave];
}

/** Something the app holds for a screen, whether it is open or not. */
export interface HeldFor<T> {
  readonly get: () => T | null;
  /** Null lets go of it. */
  readonly set: (value: T | null) => void;
}

/** What a screen started that goes on without it, for the person who started it. */
export function useHeldFor<T>(key: string): HeldFor<T> {
  const provided = useContext(LeftAsContext);
  const own = useRef<Held>(new Map());
  const held = provided ?? own.current;
  return useMemo(
    () => ({
      get: () => (held.get(key) as T | undefined) ?? null,
      set: (value) => void (value === null ? held.delete(key) : held.set(key, value)),
    }),
    [held, key],
  );
}

/** Where a page was scrolled to, read as it opens and told as it scrolls, without drawing again. */
export interface KeptScroll {
  readonly offset: () => number;
  readonly keep: (offset: number) => void;
}

export function useScrollLeftAs(key: string): KeptScroll {
  const held = useContext(LeftAsContext);
  return useMemo(
    () => ({
      offset: () => (held?.get(key) as number | undefined) ?? 0,
      keep: (offset) => void held?.set(key, offset),
    }),
    [held, key],
  );
}
