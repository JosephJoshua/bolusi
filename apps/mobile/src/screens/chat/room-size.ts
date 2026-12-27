/** What the open conversation knows of the phone: whether the app is in front, and the room it has. */
import { touch, type, useViewport } from '@bolusi/ui';
import { useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Keyboard } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

const inFront = (): boolean => AppState.currentState === 'active';

function subscribe(listener: () => void): () => void {
  const change = AppState.addEventListener('change', listener);
  return () => change.remove();
}

/** The person has the app on show now; false behind another app or with the screen off. */
export function useAppInFront(): boolean {
  return useSyncExternalStore(subscribe, inFront);
}

/** The keyboard covers the window rather than shrinking it (ui shell/keyboard.tsx). */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) =>
      setHeight(event.endCoordinates.height),
    );
    const hidden = Keyboard.addListener('keyboardDidHide', () => setHeight(0));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return height;
}

/** The header, the bar's own padding, and one line of the conversation. */
const KEPT = touch.min * 3;
/** Below this there is no room for a long notice and the writing area at once. */
const SHORT = 480;

export interface RoomSizes {
  /**
   * The most the writing area may take, so its send button is never pushed off a short screen.
   * `taken`: what the notice over the lines and the quote over the field already have.
   */
  readonly writing: (taken: number) => number;
  /** The most a notice's words may take over the lines; absent where they need no limit. */
  readonly notice: number | undefined;
}

export function useRoomSizes(): RoomSizes {
  const { height, textScale } = useViewport();
  // None in the web harness and in tests.
  const insets = useContext(SafeAreaInsetsContext);
  const keyboard = useKeyboardHeight();
  const room = height - (insets?.top ?? 0) - Math.max(insets?.bottom ?? 0, keyboard);
  return {
    // Never less than the field's one line.
    writing: (taken) => Math.max(touch.min * Math.max(1, textScale), room - KEPT - taken),
    notice: room < SHORT ? type.bodySm.lineHeight * 2 * textScale : undefined,
  };
}
