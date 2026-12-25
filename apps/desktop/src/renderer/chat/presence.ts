// Whether the person can see this window now: on show, and the one they are working in.
import { useSyncExternalStore } from 'react';

const inFront = (): boolean => document.visibilityState === 'visible' && document.hasFocus();

function subscribe(listener: () => void): () => void {
  window.addEventListener('focus', listener);
  window.addEventListener('blur', listener);
  document.addEventListener('visibilitychange', listener);
  return () => {
    window.removeEventListener('focus', listener);
    window.removeEventListener('blur', listener);
    document.removeEventListener('visibilitychange', listener);
  };
}

export function useWindowInFront(): boolean {
  return useSyncExternalStore(subscribe, inFront);
}
