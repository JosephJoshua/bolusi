/**
 * "Tanya AI" in the visual harness: the real `AssistantScreen` over canned answers. `offline`
 * answers every question with no connection; `summaryDay` opens as the evening notification does.
 */
import {
  createDemoAssistantControls,
  createDemoVoiceRecorder,
} from '@bolusi/device/models/assistant/demo';
import { useMemo, useState } from 'react';

import { AssistantScreen } from '../screens/assistant/AssistantScreen.js';
import { BerandaScreen } from '../screens/assistant/BerandaScreen.js';

export function AssistantDemo({
  offline = false,
  summaryDay,
}: {
  readonly offline?: boolean;
  readonly summaryDay?: string;
}): React.JSX.Element {
  const controls = useMemo(
    () =>
      offline
        ? {
            ...createDemoAssistantControls(),
            ask: () => Promise.resolve({ kind: 'offline' as const }),
          }
        : createDemoAssistantControls(),
    [offline],
  );
  return (
    <AssistantScreen
      controls={controls}
      useVoiceRecorder={useDemoVoiceRecorder}
      summaryDay={summaryDay}
      onClose={() => undefined}
    />
  );
}

function useDemoVoiceRecorder(): ReturnType<typeof createDemoVoiceRecorder> {
  return useState(createDemoVoiceRecorder)[0];
}

/** Beranda in the visual harness: the real screen over the demo's saved charts. */
export function BerandaDemo({
  charts,
  offline = false,
  ai = true,
}: {
  readonly charts: 'some' | 'none';
  readonly offline?: boolean;
  /** False: Tanya AI is off for this person, so only the cards show. */
  readonly ai?: boolean;
}): React.JSX.Element {
  const controls = useMemo(() => {
    const demo = createDemoAssistantControls({ charts });
    return offline
      ? {
          ...demo,
          charts: () => Promise.resolve({ kind: 'offline' as const }),
          overview: () => Promise.resolve({ kind: 'offline' as const }),
          latestSummary: () => Promise.resolve({ kind: 'offline' as const }),
        }
      : demo;
  }, [charts, offline]);
  return (
    <BerandaScreen
      controls={controls}
      assistant={ai ? controls : undefined}
      syncChip={null}
      avatar={null}
      onAsk={() => undefined}
      onOpen={() => undefined}
      onOpenSummary={() => undefined}
    />
  );
}
