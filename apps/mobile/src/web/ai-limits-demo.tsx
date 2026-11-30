/**
 * "Batas biaya AI" in the visual harness: the real `AiLimitsScreen` and the real model over the
 * shared in-memory month. `storesOnly` is a store owner's view; `offline` never answers.
 */
import { StaffAdminError } from '@bolusi/core';
import { createDemoAiLimitControls } from '@bolusi/device/models/ai-limits/demo';
import { useMemo } from 'react';

import { AiLimitsScreen } from '../screens/settings/AiLimitsScreen.js';

export function AiLimitsDemo({
  storesOnly = false,
  offline = false,
}: {
  readonly storesOnly?: boolean;
  readonly offline?: boolean;
}): React.JSX.Element {
  const controls = useMemo(() => {
    const demo = createDemoAiLimitControls(storesOnly);
    return offline ? { ...demo, load: () => Promise.reject(new StaffAdminError('offline')) } : demo;
  }, [storesOnly, offline]);
  return <AiLimitsScreen controls={controls} onClose={() => undefined} />;
}
