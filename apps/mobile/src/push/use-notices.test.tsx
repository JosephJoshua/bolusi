// When the shown notifications are looked over: only by chats just fetched, and when the person at
// the phone changes.
import type { ChatController, ChatSyncOutcome } from '@bolusi/device/bootstrap/chat';
import { emptyChatState } from '@bolusi/device/models/chat/state';
import { act } from 'react';
import { expect, test, vi } from 'vitest';

import { render } from '../../../../packages/ui/test/render.js';

import type { PhoneNotices } from './notices.js';
import { useChatTone, useNotices, type ChatToneChoice } from './use-notices.js';

test('kept chats take nothing away until fetched; the next person finds nothing of the last', async () => {
  let outcome: ChatSyncOutcome = 'offline';
  const chat = {
    state: () => emptyChatState('ani'),
    subscribe: () => () => undefined,
    sync: () => Promise.resolve(outcome),
  } as unknown as ChatController;
  const notices = { follow: vi.fn(), clear: vi.fn(), setOwn: vi.fn() };
  const at = (userId: string | null, lastSyncAt: number, personalDevice = false) => ({
    notices: notices as unknown as PhoneNotices,
    chat,
    lastSyncAt,
    userId,
    personalDevice,
  });
  function Phone(props: Parameters<typeof useNotices>[0]): null {
    useNotices(props);
    return null;
  }
  const view = render(<Phone {...at('ani', 1)} />);
  await act(async () => undefined);
  expect(notices.setOwn).toHaveBeenCalledExactlyOnceWith(false);
  expect(notices.follow).not.toHaveBeenCalled();
  outcome = 'synced';
  view.rerender(<Phone {...at('ani', 2)} />);
  await act(async () => undefined);
  expect(notices.follow).toHaveBeenCalledTimes(1);
  expect(notices.clear).not.toHaveBeenCalled();
  view.rerender(<Phone {...at('budi', 2)} />);
  expect(notices.clear).toHaveBeenCalledTimes(1);
  view.rerender(<Phone {...at(null, 2)} />);
  expect(notices.clear).toHaveBeenCalledTimes(2);
  view.unmount();

  // Their own phone: locked and unlocked again it keeps them, and lets them go for somebody else.
  notices.clear.mockClear();
  const own = render(<Phone {...at('ani', 1, true)} />);
  own.rerender(<Phone {...at(null, 1, true)} />);
  own.rerender(<Phone {...at('ani', 1, true)} />);
  expect(notices.clear).not.toHaveBeenCalled();
  own.rerender(<Phone {...at(null, 1, true)} />);
  own.rerender(<Phone {...at('budi', 1, true)} />);
  expect(notices.clear).toHaveBeenCalledTimes(1);
});

test('tones tried one after the other are told once, the last one, when the person is done', async () => {
  const chosen: string[] = [];
  const notices = {
    tone: () => Promise.resolve('ting'),
    playTone: vi.fn(),
    chooseTone: (tone: string) => Promise.resolve(void chosen.push(tone)),
    prepare: () => Promise.resolve(),
  } as unknown as PhoneNotices;
  const told = vi.fn();
  let choice: ChatToneChoice | undefined;
  function Phone(): null {
    choice = useChatTone(notices, told);
    return null;
  }
  render(<Phone />);
  await act(async () => undefined);
  for (const tone of ['tetes', 'denting', 'ketuk'] as const) {
    act(() => choice!.choose(tone));
  }
  await act(async () => undefined);
  expect(chosen).toEqual(['tetes', 'denting', 'ketuk']);
  expect(told).not.toHaveBeenCalled();
  await act(async () => choice!.done());
  expect(told).toHaveBeenCalledOnce();
  await act(async () => choice!.done());
  expect(told).toHaveBeenCalledOnce();
});
