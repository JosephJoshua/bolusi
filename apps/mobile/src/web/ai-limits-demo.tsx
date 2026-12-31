/**
 * "Batas biaya AI" in the visual harness: the real `AiLimitsScreen` and the real model over the
 * shared in-memory month. `offline` never answers.
 */
import { StaffAdminError } from '@bolusi/core';
import { createDemoAiLimitControls } from '@bolusi/device/models/ai-limits/demo';
import { useMemo } from 'react';

import { AiLimitsScreen } from '../screens/settings/AiLimitsScreen.js';

export function AiLimitsDemo({
  offline = false,
}: {
  readonly offline?: boolean;
}): React.JSX.Element {
  const controls = useMemo(() => {
    const demo = createDemoAiLimitControls();
    return offline ? { ...demo, load: () => Promise.reject(new StaffAdminError('offline')) } : demo;
  }, [offline]);
  return <AiLimitsScreen controls={controls} onClose={() => undefined} />;
}
