// Whether the PC's window, or the back office's browser tab, is what the person looks at.
import type { FrontPort } from '../keep-fresh.js';

const visible = (): boolean => document.visibilityState === 'visible';

export const windowFront: FrontPort = {
  inFront: visible,
  subscribe: (listener) => {
    const on = (): void => {
      if (visible()) listener();
    };
    window.addEventListener('focus', on);
    document.addEventListener('visibilitychange', on);
    return () => {
      window.removeEventListener('focus', on);
      document.removeEventListener('visibilitychange', on);
    };
  },
};
