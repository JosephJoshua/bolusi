/**
 * "Tanya AI" in the visual harness: the real `AssistantScreen` over canned answers. `offline`
 * answers every question with no connection.
 */
import { createDemoAssistantControls } from '@bolusi/device/models/assistant/demo';
import { useMemo } from 'react';

import { AssistantScreen } from '../screens/assistant/AssistantScreen.js';

export function AssistantDemo({
  offline = false,
}: {
  readonly offline?: boolean;
}): React.JSX.Element {
  const controls = useMemo(
    () =>
      offline
        ? { ask: () => Promise.resolve({ kind: 'offline' as const }) }
        : createDemoAssistantControls(),
    [offline],
  );
  return <AssistantScreen controls={controls} onClose={() => undefined} />;
}
