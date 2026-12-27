// The bottom bar's button is where the last one stood: "Serahkan HP" is followed, in the same spot,
// by the next screen's main button. A finger that taps twice then answers two screens. So a bottom
// button that takes over right after a tap waits a moment before it listens; one that appears on
// its own does not wait.
import { createContext, useContext, useEffect, useState } from 'react';
import type { GestureResponderEvent } from 'react-native';

/** How long a button that took another's place ignores taps: longer than a double tap's gap. */
export const FRESH_HOLD_MS = 400;
/** A button appearing this soon after a tap came from it, on a slow phone too. */
const CAUSED_BY_TAP_MS = 1_500;

/** The step the bottom bar belongs to (`AppShell`'s `scrollKey`); null outside the bottom bar. */
export const ActionSlotContext = createContext<string | null>(null);

let lastTapAt = Number.NEGATIVE_INFINITY;

/**
 * For the button `action` names: whether it just took another's place in the bottom bar under a
 * tap (`fresh`), and `tapped` to note a finger's tap on it. Outside the bar neither does anything.
 */
export function useFreshAction(action: string): {
  readonly fresh: boolean;
  readonly tapped: (event: GestureResponderEvent | undefined) => void;
} {
  const slot = useContext(ActionSlotContext);
  const id = slot === null ? null : `${slot}|${action}`;
  const [shown, setShown] = useState<string | null>(null);
  const [held, setHeld] = useState(false);
  if (shown !== id) {
    setShown(id);
    setHeld(id !== null && Date.now() - lastTapAt < CAUSED_BY_TAP_MS);
  }
  useEffect(() => {
    if (!held) return undefined;
    const timer = setTimeout(() => setHeld(false), FRESH_HOLD_MS);
    return () => clearTimeout(timer);
  }, [held, shown]);
  return {
    fresh: held,
    tapped: (event) => {
      if (slot !== null && event?.nativeEvent !== undefined) lastTapAt = Date.now();
    },
  };
}
