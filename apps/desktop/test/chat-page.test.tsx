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
  within,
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

describe('nothing being written is dropped unasked', () => {
  it('a rewrite is there again after another chat was opened', () => {
    page(controllerOf(), DEMO_CHAT_DIRECT);
    pickFromMenu('Ubah');
    const whole = field().value;
    type(`${whole} Besok`);
    open(DEMO_CHAT_GROUP);
    expect(field().value).toBe('');
    expect(screen.getByTestId(`${T}.row.${DEMO_CHAT_DIRECT}`).textContent).toContain('Besok');
    open(DEMO_CHAT_DIRECT);
    expect(field().value).toBe(`${whole} Besok`);
    expect(screen.getByTestId(`${T}.target`).textContent).toContain('Mengubah pesan');
  });

  it('a voice note being recorded: leaving its chat asks first', async () => {
    const recorder = {
      start: () => Promise.resolve('recording'),
      stop: () => Promise.resolve(null),
      cancel: () => undefined,
      level: () => 0,
    };
    const guard = vi.fn();
    render(
      <TooltipProvider>
        <ChatPage
          controller={controllerOf()}
          now={() => NOW}
          offline={false}
          initialOpen={DEMO_CHAT_GROUP}
          onRegisterLeaveGuard={guard}
          voices={
            {
              recorder,
              keep: () => Promise.resolve(null),
              load: () => Promise.resolve({ kind: 'unavailable' }),
              usePlayback: () => ({ playing: false, progress: 0 }),
            } as never
          }
        />
      </TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rekam pesan suara' }));
    await screen.findByText(/Merekam/);
    const shown = () => screen.getByTestId(`${T}.room`).dataset['conversation'];
    open(DEMO_CHAT_DIRECT);
    expect(shown()).toBe(DEMO_CHAT_GROUP);
    fireEvent.click(screen.getByRole('button', { name: 'Jangan hapus' }));
    // Another place of the app asks the same.
    const elsewhere = vi.fn();
    act(() => (guard.mock.lastCall![0] as (go: () => void) => void)(elsewhere));
    expect(elsewhere).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Hapus rekaman' }));
    expect(elsewhere).toHaveBeenCalledTimes(1);
  });
});

it('a long paste is cut at what a message holds, the words around it kept, and it is said', () => {
  page(controllerOf(), DEMO_CHAT_DIRECT);
  type('Awal akhir');
  expect(screen.queryByTestId(`${T}.tooLong`)).toBeNull();
  type(`Awal ${'x'.repeat(5000)}akhir`);
  expect(field().value).toBe(`Awal ${'x'.repeat(4000 - 10)}akhir`);
  expect(screen.getByTestId(`${T}.tooLong`).textContent).toContain('4.000');
  type('Awal akhir');
  expect(screen.queryByTestId(`${T}.tooLong`)).toBeNull();
});

it('a message opened again from the list of tasks is brought into view again', async () => {
  const goTo = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
  page(controllerOf(), DEMO_CHAT_STORE);
  const openTask = async (): Promise<void> => {
    fireEvent.click(screen.getByTestId(`${T}.tasksOpen`));
    fireEvent.click(screen.getAllByTestId(`${T}.task.open`)[0]!);
    await waitFor(() => expect(goTo).toHaveBeenCalled());
  };
  await openTask();
  // Whatever the first opening still had to do is done.
  await act(() => new Promise((done) => setTimeout(done, 100)));
  goTo.mockClear();
  await openTask();
  goTo.mockRestore();
});

it('of two colleagues with one name, the one picked is the one told', () => {
  const state = demoChatState(NOW);
  const twin = [...state.people.values()].find((one) => one.name === 'Citra Rumbiak')!;
  const chat = controllerOf({
    ...state,
    people: new Map(state.people).set(twin.userId, { ...twin, name: 'Eko Prasetyo' }),
  });
  const send = vi.spyOn(chat, 'send');
  page(chat, DEMO_CHAT_GROUP);
  type('@Eko');
  const offered = screen.getAllByTestId(`${T}.name`);
  expect(offered).toHaveLength(2);
  for (const at of [1, 0]) {
    type('@Eko');
    const one = screen.getAllByTestId(`${T}.name`)[at]!;
    expect(one.textContent).toContain('Teknisi');
    fireEvent.click(one);
    fireEvent.click(screen.getByTestId(`${T}.composer.send`));
  }
  const told = send.mock.calls.map((call) => call[5]?.mentions);
  expect(told.flat()).toHaveLength(2);
  expect(told[0]).not.toEqual(told[1]);
});

it('typing draws no line of the conversation again', () => {
  const usePlayback = vi.fn(() => ({ playing: false, progress: 0 }));
  render(
    <TooltipProvider>
      <ChatPage
        controller={controllerOf()}
        now={() => NOW}
        offline={false}
        initialOpen={DEMO_CHAT_GROUP}
        voices={{ load: () => Promise.resolve({ kind: 'unavailable' }), usePlayback } as never}
      />
    </TooltipProvider>,
  );
  expect(usePlayback).toHaveBeenCalled();
  usePlayback.mockClear();
  type('S');
  type('Si');
  expect(field().value).toBe('Si');
  expect(usePlayback).not.toHaveBeenCalled();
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

describe('a group the person was just added to, opened from its notice', () => {
  /** A device that has not heard of the group, whose fetch ends when the test says. */
  function without() {
    const whole = controllerOf();
    const all = whole.state();
    const conversations = new Map(all.conversations);
    conversations.delete(DEMO_CHAT_GROUP);
    let state: ChatState = { ...all, conversations, cursor: 1 };
    const listeners = new Set<() => void>();
    let end: () => void = () => undefined;
    const controller: ReturnType<typeof controllerOf> = {
      ...whole,
      state: () => state,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      sync: () =>
        new Promise((resolve) => {
          end = () => resolve('synced');
        }),
    };
    const answer = (found: boolean) =>
      act(async () => {
        if (found) {
          state = all;
          for (const listener of listeners) listener();
        }
        end();
        await Promise.resolve();
      });
    return { controller, answer };
  }

  it('opens once it is fetched', async () => {
    const { controller, answer } = without();
    page(controller, DEMO_CHAT_GROUP);
    expect(screen.queryByTestId(`${T}.room`)).toBeNull();
    await answer(true);
    expect(screen.getByTestId(`${T}.room`).dataset['conversation']).toBe(DEMO_CHAT_GROUP);
  });

  it('leaves the list on show when it is not there after all', async () => {
    const { controller, answer } = without();
    page(controller, DEMO_CHAT_GROUP);
    await answer(false);
    expect(screen.queryByTestId(`${T}.room`)).toBeNull();
    expect(screen.getByTestId(`${T}.list`)).toBeTruthy();
  });
});

it('a message sent on whose original was deleted is only thrown away, never sent again', () => {
  const state = demoChatState(NOW);
  const refused = (n: number, forwardOf: string | null) => ({
    change: {
      type: 'message.send' as const,
      changeId: `c${String(n)}`,
      messageId: `m${String(n)}`,
      conversationId: DEMO_CHAT_DIRECT,
      body: 'Nomor rekening toko',
      media: [],
      card: null,
      location: null,
      replyTo: null,
      mentions: [],
      announcement: false,
      forwardOf,
      sentAt: NOW,
    },
    refused: 'notFound' as const,
    title: null,
  });
  const buttons = (forwardOf: string | null) => {
    page(controllerOf({ ...state, outbox: [refused(1, forwardOf)] }), DEMO_CHAT_DIRECT);
    const names = within(screen.getByTestId(`${T}.refused`))
      .getAllByRole('button')
      .map((one) => one.textContent);
    cleanup();
    return names;
  };
  expect(buttons(null)).toHaveLength(2);
  expect(buttons('gone')).toEqual(['Hapus']);
});
