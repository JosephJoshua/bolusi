// Asking once about something unusual a form is about to save: the first save asks, a second one
// saves. What was asked about is a key, so changing any of it asks again.
import { useState } from 'react';

export interface AskOnce {
  /** Whether this was asked about already; null is nothing to ask about. */
  readonly asked: (key: string | null) => boolean;
  /** Whether it may be saved now; false means it is being asked about from here on. */
  readonly passes: (key: string | null) => boolean;
}

export function useAskOnce(): AskOnce {
  const [asked, setAsked] = useState<string | null>(null);
  return {
    asked: (key) => key !== null && asked === key,
    passes: (key) => {
      if (key === null || asked === key) return true;
      setAsked(key);
      return false;
    },
  };
}
