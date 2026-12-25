// Leaving a half-filled step asks first, whichever way it is left. Every `FlowScreen` in view
// registers its header back here and hardware back presses it (`stepBack`), so the two are one: a
// picker over a form goes back to the form. Every discard confirm registers too, and the phone's
// shell asks it before a jump elsewhere (`leaveStep`). No place has to pass a guard to its steps.
import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../action.js';

/** The half-filled steps in view, the last opened last. */
const steps: { guard: DiscardGuard }[] = [];

interface Screen {
  /** Its header back, which asks when the step holds typed work. */
  readonly back: () => void;
  /** Closes it unasked. */
  readonly close: () => void;
  /** It may hold typed work of its own, or asks by itself. */
  readonly asks: boolean;
  /** Opened over a form that is there again after it (a picker, "Baca KTP" on a Titipan). */
  readonly over: boolean;
  /** Where the person was going when this closed on the way. */
  leaving: (() => void) | null;
}

/** The steps in view, the last opened last. */
const screens: Screen[] = [];

/** Presses the header back of the step in view; false when no step is. */
export function stepBack(): boolean {
  const screen = screens.at(-1);
  screen?.back();
  return screen !== undefined;
}

/** Runs `proceed` once the step in view may be left: at once unless it holds typed work. */
export function leaveStep(proceed: () => void): void {
  const screen = screens.at(-1);
  const step = steps.at(-1);
  if (screen?.over === true) {
    // It closes first, so the form under it is there to ask for its own work, in view.
    const close = (): void => {
      screen.leaving = proceed;
      screen.close();
    };
    if (screen.asks && step !== undefined) step.guard(close);
    else close();
    return;
  }
  if (step === undefined) proceed();
  else step.guard(proceed);
}

const InView = createContext(true);

/** A place's section or tab that stays mounted while another shows: a step in it asks only in view. */
export function Shown({
  when,
  children,
}: {
  readonly when: boolean;
  readonly children: ReactNode;
}): React.JSX.Element {
  const around = useContext(InView);
  return (
    <InView.Provider value={around && when}>
      <View style={when ? styles.fill : styles.hidden}>{children}</View>
    </InView.Provider>
  );
}

/** Where every discard confirm registers itself (`useDiscardConfirm`). */
export function useStepGuard(): (guard: DiscardGuard | null) => void {
  const inView = useContext(InView);
  const own = useRef<{ guard: DiscardGuard } | null>(null);
  const register = useCallback(
    (guard: DiscardGuard | null) => {
      if (own.current !== null) steps.splice(steps.indexOf(own.current), 1);
      own.current = guard === null || !inView ? null : { guard };
      if (own.current !== null) steps.push(own.current);
    },
    [inView],
  );
  useEffect(() => () => register(null), [register]);
  return register;
}

/** Puts a step in view where hardware back and `leaveStep` find it; null while it has no back. */
export function useStepInView(step: Pick<Screen, 'back' | 'close' | 'asks' | 'over'> | null): void {
  const inView = useContext(InView);
  const now = useRef(step);
  now.current = step;
  const listens = inView && step !== null;
  useEffect(() => {
    if (!listens) return undefined;
    const own: Screen = {
      back: () => now.current?.back(),
      close: () => now.current?.close(),
      get asks() {
        return now.current?.asks ?? false;
      },
      get over() {
        return now.current?.over ?? false;
      },
      leaving: null,
    };
    screens.push(own);
    return () => {
      screens.splice(screens.indexOf(own), 1);
      const { leaving } = own;
      // Once what it was over is in view again.
      if (leaving !== null) void Promise.resolve().then(() => leaveStep(leaving));
    };
  }, [listens]);
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
});
