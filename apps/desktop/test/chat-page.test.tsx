// The chat page on the PC: what is being written stays with its conversation and its writer,
// messages count as seen only in front of the person, and a menu's choice goes on in the field.
import {
  createDemoChatController,
  DEMO_CHAT_DIRECT,
  DEMO_CHAT_GROUP,
  DEMO_CHAT_STORE,
  demoChatState,
} from '@bolusi/device/models/chat/demo';
import { TooltipProvider } from '@bolusi/ui-web';
import type { ChatState } from '@bolusi/device/models/chat/state';
import { initI18n } from '@bolusi/i18n';
import {
  useStaffChatRoom,
  useStaffChatVoice,
  useThumbnailState,
  type ThumbnailState,
} from '@bolusi/modules/screen-kit';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ChatPage } from '../src/renderer/chat/ChatPage.js';

const NOW = Date.UTC(2026, 11, 16, 3);
const T = 'desktop.chat';

beforeAll(() => initI18n({ locale: 'id' }));

let inFront = true;
beforeEach(() => {
  inFront = true;
  vi.spyOn(document, 'hasFocus').mockImplementation(() => inFront);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const controllerOf = (state: ChatState = demoChatState(NOW)) =>
  createDemoChatController(state, () => NOW);
const page = (controller: ReturnType<typeof controllerOf>, initialOpen?: string) =>
  render(
    <TooltipProvider>
      <ChatPage controller={controller} now={() => NOW} offline={false} initialOpen={initialOpen} />
    </TooltipProvider>,
  );
const field = () => screen.getByTestId<HTMLTextAreaElement>(`${T}.composer.field`);
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const open = (id: string) => fireEvent.click(screen.getByTestId(`${T}.row.${id}`));
const pickFromMenu = (label: string) => {
  const own = screen
    .getAllByTestId(`${T}.message`)
    .filter((one) => one.className.includes('items-end'))
    .at(-2)!;
  fireEvent.keyDown(own.querySelector(`[data-testid="${T}.more"]`)!, { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: label }));
};

describe('what is being written', () => {
  it('waits in its conversation, is named in the list, and is there again after leaving Chat', () => {
    const chat = controllerOf();
    const first = page(chat, DEMO_CHAT_DIRECT);
    type('Besok saya bawa LCD');
    open(DEMO_CHAT_GROUP);
    expect(field().value).toBe('');
    expect(screen.getByTestId(`${T}.row.${DEMO_CHAT_DIRECT}`).textContent).toContain(
      'Draf: Besok saya bawa LCD',
    );
    open(DEMO_CHAT_DIRECT);
    expect(field().value).toBe('Besok saya bawa LCD');
    // Another place and back: the same conversation, with its words.
    first.unmount();
    page(chat);
    expect(field().value).toBe('Besok saya bawa LCD');
    fireEvent.click(screen.getByTestId(`${T}.composer.send`));
    expect([...chat.state().drafts.values()]).not.toContain('Besok saya bawa LCD');
    expect(field().value).toBe('');
  });

  it('is never shown to the next person on the PC', () => {
    const mine = page(controllerOf(), DEMO_CHAT_DIRECT);
    type('Rahasia');
    mine.unmount();
    page(controllerOf());
    expect(screen.queryByTestId(`${T}.composer.field`)).toBeNull();
    open(DEMO_CHAT_DIRECT);
    expect(field().value).toBe('');
    expect(document.body.textContent).not.toContain('Rahasia');
  });

  it('stays while another message is answered, with the cursor in the field', async () => {
    page(controllerOf(), DEMO_CHAT_DIRECT);
    type('Belum selesai');
    field().blur();
    pickFromMenu('Balas');
    await waitFor(() => expect(document.activeElement).toBe(field()));
    expect(screen.getByTestId(`${T}.target`)).toBeTruthy();
    expect(field().value).toBe('Belum selesai');
  });
});

it('a rewrite leaves the message being put together as it was', () => {
  const chat = controllerOf();
  const edit = vi.spyOn(chat, 'edit');
  const hook = renderHook(() =>
    useStaffChatRoom({
      actions: chat,
      conversationId: DEMO_CHAT_DIRECT,
      draft: '',
      unread: 0,
      lastSeq: 0,
      seen: true,
    }),
  );
  const now = () => hook.result.current;
  const answered = { messageId: 'satu', author: 'Ani', text: 'Jam berapa?' };
  const rewritten = { messageId: 'dua', author: 'Anda', text: 'Jam lma' };
  act(() => now().setText('Belum selesai'));
  act(() => now().reply(answered));
  act(() => now().edit(rewritten));
  expect([now().text, now().replying]).toEqual(['Jam lma', null]);
  act(() => now().setText('Jam lima'));
  act(() => now().submit());
  expect(edit).toHaveBeenCalledWith('dua', 'Jam lima');
  expect([now().text, now().replying, now().editing]).toEqual(['Belum selesai', answered, null]);
  act(() => now().edit(rewritten));
  act(() => now().cancel());
  expect([now().text, now().replying]).toEqual(['Belum selesai', answered]);
});

describe('messages count as seen', () => {
  it('only once the window is in front of the person', () => {
    inFront = false;
    const chat = controllerOf();
    const markRead = vi.spyOn(chat, 'markRead');
    page(chat, DEMO_CHAT_STORE);
    expect(markRead).not.toHaveBeenCalled();
    inFront = true;
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(markRead).toHaveBeenCalledWith(DEMO_CHAT_STORE);
  });

  it('also when one more comes before the first is marked', () => {
    const chat = { ...controllerOf(), markRead: vi.fn() };
    const hook = renderHook(
      ({ lastSeq }) =>
        useStaffChatRoom({
          actions: chat,
          conversationId: DEMO_CHAT_STORE,
          draft: '',
          unread: 1,
          lastSeq,
          seen: true,
        }),
      { initialProps: { lastSeq: 8 } },
    );
    expect(chat.markRead).toHaveBeenCalledTimes(1);
    // The first mark lands as the second message does: still one unread.
    hook.rerender({ lastSeq: 9 });
    expect(chat.markRead).toHaveBeenCalledTimes(2);
  });
});

it('an older page of the same day leaves the lines on show where they are', () => {
  const full = demoChatState(NOW);
  const all = full.messages
    .get(DEMO_CHAT_DIRECT)!
    .map((message) => ({ ...message, sentAt: NOW - 1000, receivedAt: NOW - 1000 }));
  const held = (messages: typeof all, hasOlder: boolean): ChatState => ({
    ...full,
    messages: new Map(full.messages).set(DEMO_CHAT_DIRECT, messages),
    loaded: new Map(full.loaded).set(DEMO_CHAT_DIRECT, { from: messages[0]!.seq, hasOlder }),
  });
  let state = held(all.slice(2), true);
  const listeners = new Set<() => void>();
  const chat = {
    ...controllerOf(),
    state: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    loadOlder: vi.fn(() => Promise.resolve('none' as const)),
  };
  // Each line is 100 tall in a view of 100.
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.querySelectorAll(`[data-testid="${T}.message"]`).length * 100;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
  try {
    page(chat, DEMO_CHAT_DIRECT);
    const box = screen.getByTestId(`${T}.lines`);
    box.scrollTop = 40;
    fireEvent.scroll(box);
    state = held(all, false);
    act(() => listeners.forEach((listener) => listener()));
    expect(box.scrollTop).toBe(240);
  } finally {
    vi.restoreAllMocks();
  }
});

it('a chat with a closed account can be read and not written in', () => {
  const state = demoChatState(NOW);
  const direct = state.conversations.get(DEMO_CHAT_DIRECT)!;
  const chat = controllerOf({
    ...state,
    conversations: new Map(state.conversations).set(DEMO_CHAT_DIRECT, {
      ...direct,
      members: direct.members.map((member) =>
        member.userId === state.userId ? member : { ...member, active: false },
      ),
    }),
  });
  page(chat, DEMO_CHAT_DIRECT);
  expect(screen.getByTestId(`${T}.closed`).textContent).toContain('sudah tidak aktif');
  expect(screen.queryByTestId(`${T}.composer.field`)).toBeNull();
  expect(screen.getAllByTestId(`${T}.message`).length).toBeGreaterThan(3);
});

describe('a photo that is not with the server yet', () => {
  const photo = { kind: 'signed', mediaId: 'foto', sha256: 'a', mime: 'image/jpeg' } as const;

  it('is asked for again by itself, and at once when it arrives', async () => {
    vi.useFakeTimers();
    let answer: ThumbnailState = { kind: 'unavailable' };
    const load = vi.fn(() => Promise.resolve(answer));
    const hook = renderHook(({ arriving }) => useThumbnailState(load, photo, arriving), {
      initialProps: { arriving: true },
    });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current.kind).toBe('unavailable');
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(load).toHaveBeenCalledTimes(2);
    // It stops asking after a while; the sender may be offline all day.
    await act(() => vi.advanceTimersByTimeAsync(3_600_000));
    expect(load).toHaveBeenCalledTimes(5);
    answer = { kind: 'ready', uri: 'foto.jpg' };
    hook.rerender({ arriving: false });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(hook.result.current).toEqual(answer);
    hook.rerender({ arriving: true });
    await act(() => vi.advanceTimersByTimeAsync(3_600_000));
    expect(load).toHaveBeenCalledTimes(6);
  });
});

it('the first press on a voice note plays it once its file is here', async () => {
  const play = vi.fn();
  const load = (): Promise<ThumbnailState> => Promise.resolve({ kind: 'ready', uri: 'suara.m4a' });
  const voice = { mediaId: 'voice-1', sha256: 'c'.repeat(64), mime: 'audio/mp4', durationMs: 7000 };
  const hook = renderHook(() =>
    useStaffChatVoice(load, { ...voice, sizeBytes: 9000 } as never, () => ({
      playing: false,
      progress: 0,
      play,
      pause: vi.fn(),
    })),
  );
  act(() => hook.result.current.press());
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
});
