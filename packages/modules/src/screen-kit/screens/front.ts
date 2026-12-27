// Whether the phone's app is what the person looks at.
import { AppState } from 'react-native';

import type { FrontPort } from '../keep-fresh.js';

export const appFront: FrontPort = {
  inFront: () => AppState.currentState !== 'background',
  subscribe: (listener) => {
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') listener();
    });
    return () => subscription.remove();
  },
};
