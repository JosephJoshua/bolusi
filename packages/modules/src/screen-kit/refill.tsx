// "Isi lagi" on a refused record in Status data, the same on the phone and the PC.
import { useRef, useState } from 'react';

/** Runs `refill` once per press; `gone` once it said the form cannot be filled in again. */
export function useRefill(refill: () => Promise<boolean>) {
  const [state, setState] = useState<'idle' | 'busy' | 'gone'>('idle');
  const running = useRef(false);
  const press = (): void => {
    if (running.current) return;
    running.current = true;
    setState('busy');
    refill()
      .catch(() => false)
      .then((opened) => {
        running.current = false;
        setState(opened ? 'idle' : 'gone');
      })
      .catch(() => undefined);
  };
  return { gone: state === 'gone', busy: state === 'busy', press };
}
