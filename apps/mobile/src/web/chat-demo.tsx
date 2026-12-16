/**
 * Chat in the visual harness: the real screens over a technician's made-up conversations. What is
 * written here stays waiting, as it would with no connection.
 */
import {
  DEMO_CHAT_DIRECT,
  DEMO_CHAT_GROUP,
  DEMO_CHAT_ME,
  DEMO_CHAT_STORE,
  createDemoChatController,
  demoChatState,
} from '@bolusi/device/models/chat/demo';
import { t } from '@bolusi/i18n';
import { AvatarButton } from '@bolusi/ui';
import { useState } from 'react';

import { ChatHome, type ChatView } from '../screens/chat/ChatHome.js';

/** 14.30 at the stores (WIT) on 16 December 2026. */
const NOW = Date.UTC(2026, 11, 16, 5, 30);

const VIEWS = {
  ready: { kind: 'inbox' },
  empty: { kind: 'inbox' },
  offline: { kind: 'inbox' },
  direct: { kind: 'room', id: DEMO_CHAT_DIRECT },
  store: { kind: 'room', id: DEMO_CHAT_STORE },
  group: { kind: 'room', id: DEMO_CHAT_GROUP },
  pick: { kind: 'pick' },
  'new-group': { kind: 'group' },
  info: { kind: 'info', id: DEMO_CHAT_GROUP },
} as const satisfies Record<string, ChatView>;

export type ChatDemoState = keyof typeof VIEWS;
export const CHAT_DEMO_STATES = Object.keys(VIEWS) as readonly ChatDemoState[];

/** The same chats under the whole app's tabs. */
export function createDemoShellChat(): ReturnType<typeof createDemoChatController> {
  return createDemoChatController(demoChatState(NOW), () => NOW);
}

export function ChatDemo({ state }: { readonly state: ChatDemoState }): React.JSX.Element {
  const [controller] = useState(() =>
    createDemoChatController(demoChatState(NOW, state === 'empty' ? 'none' : 'some'), () => NOW),
  );
  return (
    <ChatHome
      controller={controller}
      now={() => NOW}
      offline={state === 'offline'}
      syncChip={null}
      avatar={
        <AvatarButton
          userId={DEMO_CHAT_ME}
          initials="BS"
          accessibilityLabel={t('core.account.menu')}
          onPress={() => undefined}
        />
      }
      copyText={() => undefined}
      initialView={VIEWS[state]}
    />
  );
}
