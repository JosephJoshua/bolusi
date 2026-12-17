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
import { demoMedia, demoVideo, placeholderUri } from '@bolusi/modules/repair/demo';
import { createDemoVoiceRecorder } from '@bolusi/device/models/assistant/demo';
import {
  createSilentVoiceDeck,
  voicePlaybackOf,
  type StaffChatFiles,
  type StaffChatPhotos,
  type StaffChatVideos,
} from '@bolusi/modules/screen-kit';
import { AvatarButton } from '@bolusi/ui';
import { useState } from 'react';

import { ChatHome, type ChatView } from '../screens/chat/ChatHome.js';
import type { ChatVoices } from '../screens/chat/voice.js';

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

/** A camera and a gallery that hand over a made-up photo at once, drawn as a stand-in. */
export const DEMO_CHAT_PHOTOS: StaffChatPhotos = {
  capture: () => Promise.resolve({ mediaRef: demoMedia() }),
  pick: () => Promise.resolve({ mediaRef: demoMedia() }),
  load: (ref) => Promise.resolve({ kind: 'ready', uri: placeholderUri(ref.mediaId) }),
};

/** A recorder that hands over a made-up clip at once, and a player that shows nothing. */
export const DEMO_CHAT_VIDEOS: StaffChatVideos = {
  record: () => Promise.resolve({ videoRef: demoVideo(), durationMs: 12_000 }),
  play: () => undefined,
};

/** A file chooser that hands over a made-up PDF at once, and an opener that opens nothing. */
export const DEMO_CHAT_FILES: StaffChatFiles = {
  pick: () => {
    const { mediaId, sha256 } = demoMedia();
    return Promise.resolve({
      kind: 'file',
      mediaId,
      sha256,
      mime: 'application/pdf',
      sizeBytes: 1_300_000,
      name: 'Nota supplier 14 Desember.pdf',
    });
  },
  open: () => Promise.resolve('opened'),
};

const demoRecorder = createDemoVoiceRecorder();

/** A microphone that hears a made-up voice, and a player that only counts the seconds. */
export const DEMO_CHAT_VOICES: ChatVoices = {
  useRecorder: () => demoRecorder,
  keep: () => {
    const { mediaId, sha256 } = demoMedia();
    return Promise.resolve({ mediaId, sha256, mime: 'audio/webm', sizeBytes: 14_000 });
  },
  load: (ref) => Promise.resolve({ kind: 'ready', uri: `demo-voice:${ref.mediaId}` }),
  usePlayback: voicePlaybackOf(createSilentVoiceDeck(7_000)),
};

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
      photos={DEMO_CHAT_PHOTOS}
      voices={DEMO_CHAT_VOICES}
      videos={DEMO_CHAT_VIDEOS}
      files={DEMO_CHAT_FILES}
      initialView={VIEWS[state]}
    />
  );
}
