// Leaving a half-filled step asks first, whichever way it is left. Each `FlowScreen` in view that
// holds typed work registers itself here, and the phone's shell asks it (`leaveStep`) before a
// hardware back or a jump elsewhere, so no place has to pass a guard down to its steps.
import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../action.js';

/** The half-filled steps in view, the last opened last. */
const steps: { guard: DiscardGuard }[] = [];

/** Runs `proceed` once the step in view may be left: at once unless it holds typed work. */
export function leaveStep(proceed: () => void): void {
  const step = steps.at(-1);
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

/** Where a step's discard confirm registers (`useDiscardConfirm` `onRegisterDiscardGuard`). */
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

const styles = StyleSheet.create({
  fill: { flex: 1 },
  hidden: { display: 'none' },
});
