// What an open chat does by itself (screen-kit staff-chat.tsx): an unread mark goes once as the chat
// is opened and not when it is made there, typing is told, and who is there is asked only while the
// chat is on show.
import {
  useStaffChatActive,
  useStaffChatPins,
  useStaffChatPresence,
  useStaffChatRoom,
  useStaffChatStart,
  useStaffChatStartOlder,
  useStaffChatTyping,
  type StaffChatRoomActions,
  type StaffChatTyping,
} from '@bolusi/modules/screen-kit';
import type { ChatPresence } from '@bolusi/schemas';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

const ROOM = '018f0000-0000-7000-8000-0000000000aa';

/** A server that has not answered. */
const never = () => new Promise<never>(() => undefined);

function actions() {
  return {
    send: vi.fn(() => 'm1'),
    edit: vi.fn(),
    setDraft: vi.fn(),
    stage: vi.fn(),
    filesGone: vi.fn(() => false),
    markRead: vi.fn(),
    typing: vi.fn(),
    loadOlder: vi.fn(() => Promise.resolve('none')),
  } satisfies StaffChatRoomActions;
}

test('opening a chat takes its unread mark away once, and a mark made there stays', () => {
  const chat = actions();
  const { rerender } = renderHook(
    (more: { marked: boolean; seen: boolean }) =>
      useStaffChatRoom({
        actions: chat,
        conversationId: ROOM,
        draft: '',
        unread: 0,
        lastSeq: 4,
        ...more,
      }),
    { initialProps: { marked: true, seen: false } },
  );
  expect(chat.markRead).not.toHaveBeenCalled();
  rerender({ marked: true, seen: true });
  expect(chat.markRead).toHaveBeenCalledTimes(1);
  rerender({ marked: false, seen: true });
  rerender({ marked: true, seen: true });
  expect(chat.markRead).toHaveBeenCalledTimes(1);
});

test('typing is told as the person writes, and ended when they clear the field or leave', () => {
  const chat = actions();
  const { result, unmount } = renderHook(() =>
    useStaffChatRoom({
      actions: chat,
      conversationId: ROOM,
      draft: 'kemarin belum dikirim',
      unread: 0,
      lastSeq: 4,
      seen: true,
    }),
  );
  // Words left from before are not typing.
  expect(chat.typing).not.toHaveBeenCalled();
  act(() => result.current.setText('Si'));
  act(() => result.current.setText(''));
  unmount();
  expect(chat.typing.mock.calls).toEqual([
    [ROOM, true],
    [ROOM, false],
    [ROOM, false],
  ]);
});

test('who is there is asked while the chat is on show, and forgotten when it is not', () => {
  let tell: (presence: ChatPresence | null) => void = () => undefined;
  const stop = vi.fn();
  const source = {
    watchPresence: vi.fn((_id: string, listener: typeof tell) => {
      tell = listener;
      return stop;
    }),
  };
  const { result, rerender } = renderHook(
    (watching: boolean) => useStaffChatPresence(source, ROOM, watching),
    { initialProps: false },
  );
  expect(source.watchPresence).not.toHaveBeenCalled();
  rerender(true);
  act(() => tell({ typing: ['a'], peer: null, rooms: [], mark: 'x' }));
  expect(result.current?.typing).toEqual(['a']);
  rerender(false);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(result.current).toBeNull();
});

test('being in front is said and taken back', () => {
  const setActive = vi.fn();
  const source = { setActive };
  const here = renderHook((active: boolean) => useStaffChatActive(source, active), {
    initialProps: true,
  });
  here.rerender(false);
  expect(setActive.mock.calls).toEqual([[true], [false]]);
});

test('typing ends when the app goes behind or the connection goes, and is not told until back', () => {
  const chat = actions();
  const { result, rerender } = renderHook(
    (here: boolean) =>
      useStaffChatRoom({
        actions: chat,
        conversationId: ROOM,
        draft: '',
        unread: 0,
        lastSeq: 4,
        seen: here,
        here,
      }),
    { initialProps: true },
  );
  act(() => result.current.setText('Si'));
  rerender(false);
  expect(chat.typing.mock.calls).toEqual([
    [ROOM, true],
    [ROOM, false],
  ]);
  act(() => result.current.setText('Siap'));
  expect(chat.typing).toHaveBeenCalledTimes(2);
  rerender(true);
  act(() => result.current.setText('Siap.'));
  expect(chat.typing).toHaveBeenLastCalledWith(ROOM, true);
});

test('who types is asked for the list only while it is on show, and forgotten when it is not', () => {
  let tell: (typing: StaffChatTyping) => void = () => undefined;
  const stop = vi.fn();
  const source = {
    watchTyping: vi.fn((listener: typeof tell) => {
      tell = listener;
      return stop;
    }),
  };
  const { result, rerender, unmount } = renderHook(
    (watching: boolean) => useStaffChatTyping(source, watching),
    { initialProps: false },
  );
  expect(source.watchTyping).not.toHaveBeenCalled();
  rerender(true);
  act(() => tell(new Map([[ROOM, ['a']]])));
  expect(result.current.get(ROOM)).toEqual(['a']);
  rerender(false);
  expect(stop).toHaveBeenCalledTimes(1);
  expect(result.current.size).toBe(0);
  rerender(true);
  expect(result.current.size).toBe(0);
  unmount();
  expect(stop).toHaveBeenCalledTimes(2);
});

const pin = (messageId: string) => ({ messageId });

test('each press on the pins goes to the one shown, then to the one before it', () => {
  const onGo = vi.fn();
  const onPin = vi.fn();
  const { result, rerender } = renderHook(
    (pins: readonly { messageId: string }[]) => useStaffChatPins({ pins, most: 3, onPin, onGo }),
    { initialProps: [pin('c'), pin('b')] },
  );
  expect([result.current.shown?.messageId, result.current.position]).toEqual(['c', 1]);
  // The bar keeps showing the message it went to.
  act(() => result.current.press());
  expect([result.current.shown?.messageId, result.current.position]).toEqual(['c', 1]);
  act(() => result.current.press());
  expect([result.current.shown?.messageId, result.current.position]).toEqual(['b', 2]);
  act(() => result.current.press());
  expect(onGo.mock.calls).toEqual([['c'], ['b'], ['c']]);
  // One more pinned is shown at once.
  act(() => result.current.pin('d'));
  expect(onPin).toHaveBeenCalledWith('d');
  rerender([pin('d'), pin('c'), pin('b')]);
  expect(result.current.shown?.messageId).toBe('d');
  rerender([]);
  expect(result.current.shown).toBeNull();
});

test('a pin over the most asks which goes: the oldest, and only once agreed', () => {
  const onPin = vi.fn();
  const { result } = renderHook(() =>
    useStaffChatPins({ pins: [pin('c'), pin('b'), pin('a')], most: 3, onPin, onGo: vi.fn() }),
  );
  act(() => result.current.pin('d'));
  expect(onPin).not.toHaveBeenCalled();
  expect(result.current.replacing?.messageId).toBe('a');
  act(() => result.current.keep());
  expect(result.current.replacing).toBeNull();
  act(() => result.current.pin('d'));
  act(() => result.current.replace());
  expect(onPin.mock.calls).toEqual([['d']]);
  expect(result.current.replacing).toBeNull();
});

test('"Pesan baru" stays at the place reading stopped when the chat was opened', () => {
  const first = vi.fn((after: number | null) => ({
    messageId: after === null ? null : `m${String(after + 1)}`,
    older: false,
  }));
  const { result, rerender } = renderHook(
    (readTo: number | null | undefined) => useStaffChatStart(readTo, first, false, never),
    { initialProps: undefined as number | null | undefined },
  );
  expect([result.current.newFrom, result.current.known]).toEqual([null, false]);
  rerender(7);
  expect([result.current.newFrom, result.current.known]).toEqual(['m8', true]);
  act(() => result.current.placed());
  rerender(null);
  expect([result.current.newFrom, result.current.placing]).toEqual(['m8', false]);
});

test('what comes with the first answer after the opening is new, and what comes later is not', async () => {
  const open = (sync: () => Promise<unknown>) =>
    renderHook(
      (readTo: number | null) =>
        useStaffChatStart(
          readTo,
          (after) => ({ messageId: after === null ? null : 'm', older: false }),
          false,
          sync,
        ),
      { initialProps: null as number | null },
    );
  // The device held nothing unread, but the message told of is still at the server.
  const first = open(never);
  expect([first.result.current.placing, first.result.current.known]).toEqual([true, false]);
  first.rerender(4);
  expect([first.result.current.newFrom, first.result.current.known]).toEqual(['m', true]);

  // Answered, or with no connection: it is as the device held it.
  for (const answer of [() => Promise.resolve('synced'), () => Promise.reject(new Error('x'))]) {
    const later = open(answer);
    await waitFor(() => expect(later.result.current.placing).toBe(false));
    later.rerender(4);
    expect([later.result.current.newFrom, later.result.current.placing]).toEqual([null, false]);
  }
});

test('a server that does not answer holds an opened chat for five seconds at most', () => {
  vi.useFakeTimers();
  try {
    const { result } = renderHook(() =>
      useStaffChatStart(null, () => ({ messageId: null, older: false }), false, never),
    );
    act(() => void vi.advanceTimersByTime(4_900));
    expect(result.current.placing).toBe(true);
    act(() => void vi.advanceTimersByTime(200));
    expect(result.current.placing).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

test.each(['failed', 'refused', 'updateRequired'])(
  'a page of older messages answered "%s" is not asked for again at once',
  async (outcome) => {
    const chat = { ...actions(), loadOlder: vi.fn(() => Promise.resolve(outcome)) };
    const { result } = renderHook(() => {
      const room = useStaffChatRoom({
        actions: chat,
        conversationId: ROOM,
        draft: '',
        unread: 3,
        lastSeq: 4,
        seen: false,
      });
      const start = useStaffChatStart(2, () => ({ messageId: 'm9', older: true }), false, never);
      useStaffChatStartOlder(start, room);
      return { room, start };
    });
    await waitFor(() => expect(result.current.room.older).toBe('failed'));
    expect(chat.loadOlder).toHaveBeenCalledTimes(1);
    expect(result.current.start.placing).toBe(false);
  },
);

test('nothing unread at the opening gives no line for what comes later', async () => {
  const { result, rerender } = renderHook(
    (readTo: number | null) =>
      useStaffChatStart(
        readTo,
        (after) => ({ messageId: after === null ? null : 'm', older: false }),
        false,
        () => Promise.resolve(),
      ),
    { initialProps: null as number | null },
  );
  await waitFor(() => expect(result.current.placing).toBe(false));
  rerender(4);
  expect([result.current.newFrom, result.current.placing]).toEqual([null, false]);
});

test('older messages are fetched until the place is known, and given up on with no connection', () => {
  const loadOlder = vi.fn();
  const { result, rerender } = renderHook(
    ({ older, stage }: { older: boolean; stage: 'idle' | 'loading' | 'offline' }) => {
      const start = useStaffChatStart(2, () => ({ messageId: 'm9', older }), false, never);
      useStaffChatStartOlder(start, { older: stage, loadOlder });
      return start;
    },
    { initialProps: { older: true, stage: 'idle' } },
  );
  expect(loadOlder).toHaveBeenCalledTimes(1);
  // Not a place that is only the oldest message held.
  expect(result.current.newFrom).toBeNull();
  rerender({ older: true, stage: 'loading' });
  expect(result.current.placing).toBe(true);
  rerender({ older: true, stage: 'offline' });
  expect(result.current.placing).toBe(false);
  expect(loadOlder).toHaveBeenCalledTimes(1);
});
