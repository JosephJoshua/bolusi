// A value the user is still changing, held back until they pause: a search box reads once per pause
// instead of once per key, so typing stays smooth on a cheap phone with a store's whole history.
import { useEffect, useRef, useState } from 'react';

/** Long enough to cover the gap between keys of steady typing, short enough to feel immediate. */
export const TYPING_PAUSE_MS = 200;

/** `value` once it has stopped changing for `delayMs`; the first render returns it at once. */
export function useSettledValue<T>(value: T, delayMs: number = TYPING_PAUSE_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return settled;
}

/** How long a footer action that just took another's place ignores taps: one double tap's gap. */
export const FRESH_ACTION_MS = 600;

/**
 * True for `delayMs` after `action` takes the place of another one, as when "Pesan" becomes
 * "Terima barang" in the same spot: the second tap of a double tap then lands on nothing instead of
 * starting the next step. Appearing (from null) does not count, so a screen opening is not held.
 */
export function useJustReplaced<T>(action: T | null, delayMs: number = FRESH_ACTION_MS): boolean {
  const last = useRef(action);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const previous = last.current;
    last.current = action;
    if (previous === action) return undefined;
    if (previous === null || action === null) {
      setHeld(false);
      return undefined;
    }
    setHeld(true);
    const timer = setTimeout(() => setHeld(false), delayMs);
    return () => clearTimeout(timer);
  }, [action, delayMs]);
  return held;
}

/**
 * Runs `effect` as the screen opens and when `deps` change, and only then. An ordinary effect runs
 * once more when the PC's idle lock gives the page back, which would lay what it fills in again
 * over what the person has changed since.
 */
export function useOnChange(effect: () => void, deps: readonly unknown[]): void {
  const last = useRef<readonly unknown[] | null>(null);
  useEffect(() => {
    if (last.current?.every((dep, index) => Object.is(dep, deps[index])) === true) return;
    last.current = deps;
    effect();
    // The caller names what it depends on.
  }, deps);
}

/** How long a step that just came up ignores its main button. */
export const JUST_OPENED_MS = 1_000;

/**
 * True for a moment after the screen comes up in place of another whose button sat in the same
 * spot: the second tap of an impatient double tap then does not leave a sale's done step, with the
 * change to give on it, before anyone read it.
 */
export function useJustOpened(delayMs: number = JUST_OPENED_MS): boolean {
  const [held, setHeld] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setHeld(false), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs]);
  return held;
}
