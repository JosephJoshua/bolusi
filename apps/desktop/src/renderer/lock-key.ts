// Ctrl+L locks the counter as "Kunci layar" does, asking first about what is not saved.
import { overlayOpen } from '@bolusi/ui-web';
import { useEffect, useRef } from 'react';

export const LOCK_KEYS = 'Ctrl+L';

/** `lock` null: in a browser, whose own Ctrl+L goes to its address bar. */
export function useLockKey(lock: (() => void) | null): void {
  const latest = useRef(lock);
  latest.current = lock;
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const act = latest.current;
      if (act === null || !event.ctrlKey || event.altKey || event.shiftKey || event.repeat) return;
      if (event.key.toLowerCase() !== 'l' || overlayOpen()) return;
      event.preventDefault();
      act();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
