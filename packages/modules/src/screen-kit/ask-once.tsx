// Asking once about something unusual a form is about to save: the first save asks, a second one
// saves. What was asked about is a key, so changing any of it asks again. The second tap of a
// double tap lands before the question could be read, so it does not answer.
import { useRef, useState } from 'react';

/** How long a question stands before a tap answers it: longer than a slow double tap's gap. */
export const ASK_HOLD_MS = 600;

export interface AskOnce {
  /** Whether this was asked about already; null is nothing to ask about. */
  readonly asked: (key: string | null) => boolean;
  /** Whether it may be saved now; false means it is being asked about from here on. */
  readonly passes: (key: string | null) => boolean;
}

export function useAskOnce(): AskOnce {
  const [asked, setAsked] = useState<string | null>(null);
  const askedAt = useRef(0);
  return {
    asked: (key) => key !== null && asked === key,
    passes: (key) => {
      if (key === null) return true;
      if (asked === key) return Date.now() - askedAt.current >= ASK_HOLD_MS;
      askedAt.current = Date.now();
      setAsked(key);
      return false;
    },
  };
}
