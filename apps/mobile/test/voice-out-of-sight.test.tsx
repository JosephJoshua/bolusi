// A voice recording under way when the lock hides the screen: on a person's own phone the
// conversation is kept behind the lock, but its microphone closes and nothing is sent.
import type { ChatController } from '@bolusi/device/bootstrap/chat';
import { emptyChatState } from '@bolusi/device/models/chat/state';
import { initI18n } from '@bolusi/i18n';
import type { VoiceRecorder } from '@bolusi/modules/screen-kit';
import { Shown } from '@bolusi/ui';
import { act } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { fire, render } from '../../../packages/ui/test/render.js';
import {
  AssistantScreen,
  type AssistantScreenProps,
} from '../src/screens/assistant/AssistantScreen.js';
import { ChatRoom } from '../src/screens/chat/ChatRoom.js';

const LONGEST_MS = 10 * 60_000;

beforeEach(() => {
  initI18n({ locale: 'id' });
  vi.useFakeTimers();
});
afterEach(() => vi.useRealTimers());

const settle = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** What a screen asks of the server or the phone, not answered yet. */
const nothing = <T,>(own: Partial<T> = {}): T =>
  new Proxy(own as object, {
    get: (target, name) =>
      name in target ? target[name as never] : () => new Promise(() => undefined),
  }) as T;

function microphone() {
  return {
    start: vi.fn(() => Promise.resolve('recording' as const)),
    stop: vi.fn(() => Promise.resolve({ mimeType: 'audio/mp4' as const, base64: 'AAAA' })),
    cancel: vi.fn(),
    level: () => 0,
  } satisfies VoiceRecorder;
}

async function recordThenLock(
  screenWith: (useRecorder: () => VoiceRecorder) => React.JSX.Element,
  speak: string,
  panel: string,
): Promise<void> {
  const recorder = microphone();
  const useRecorder = (): VoiceRecorder => recorder;
  const page = (shown: boolean) => <Shown when={shown}>{screenWith(useRecorder)}</Shown>;
  const view = render(page(true));
  await settle();
  fire(view.get(speak), 'onPress');
  await settle(2_000);
  expect(view.query(panel)).not.toBeNull();

  view.rerender(page(false));
  await settle(LONGEST_MS);
  expect(recorder.cancel).toHaveBeenCalled();
  expect(recorder.stop).not.toHaveBeenCalled();
  // Back in: the message box, ready to record again.
  view.rerender(page(true));
  await settle();
  expect(view.query(panel)).toBeNull();
  expect(view.query(speak)).not.toBeNull();
  view.unmount();
}

test('a chat message is thrown away', async () => {
  const keep = vi.fn(() => Promise.resolve(null));
  await recordThenLock(
    (useRecorder) => (
      <ChatRoom
        controller={nothing<ChatController>({ watchPresence: () => () => undefined })}
        state={emptyChatState('u-1')}
        conversationId="c-1"
        now={0}
        offline={false}
        onBack={() => undefined}
        onInfo={() => undefined}
        onSearch={() => undefined}
        copyText={() => undefined}
        voices={nothing({ useRecorder, keep } as never)}
      />
    ),
    'chat-composer.speak',
    'chat-voice',
  );
  expect(keep).not.toHaveBeenCalled();
});

test('a question to Tanya AI is thrown away', async () => {
  const transcribe = vi.fn();
  await recordThenLock(
    (useRecorder) => (
      <AssistantScreen
        controls={nothing<AssistantScreenProps['controls']>({ transcribe })}
        useVoiceRecorder={useRecorder}
        onClose={() => undefined}
      />
    ),
    'assistant-composer.speak',
    'assistant-voice',
  );
  expect(transcribe).not.toHaveBeenCalled();
});
