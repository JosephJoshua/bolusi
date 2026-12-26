// The photos, files and links of one chat (screen-kit staff-chat-held.tsx): read a page at a time
// for the tab on show, from this device where the server cannot be reached.
import { useStaffChatMedia, type StaffChatSearchAnswer } from '@bolusi/modules/screen-kit';
import type { ChatMessage, ChatSearchAsk } from '@bolusi/schemas';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, test, vi } from 'vitest';

const VISIT = { conversationId: '018f0000-0000-7000-8000-0000000000aa' };
const at = (seq: number, body = ''): ChatMessage =>
  ({ id: `m${String(seq)}`, seq, body }) as unknown as ChatMessage;
const page = (messages: ChatMessage[], hasMore = false): StaffChatSearchAnswer => ({
  ok: true,
  value: { messages, hasMore },
});

test('reads the tab on show page by page, and drops an answer to the one left', async () => {
  let late: (answer: StaffChatSearchAnswer) => void = () => undefined;
  const search = vi
    .fn<(ask: ChatSearchAsk) => Promise<StaffChatSearchAnswer>>()
    .mockResolvedValueOnce(page([at(9), at(8)], true))
    .mockResolvedValueOnce(page([at(7)]))
    .mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
    .mockResolvedValueOnce(page([at(5)]));
  const { result } = renderHook(() =>
    useStaffChatMedia({ visit: VISIT, search, held: () => [], shows: () => true }),
  );
  await waitFor(() => expect(result.current.stage).toBe('found'));
  act(() => {
    result.current.more();
  });
  await waitFor(() => expect(result.current.messages.map(({ seq }) => seq)).toEqual([9, 8, 7]));
  expect(search).toHaveBeenLastCalledWith(expect.objectContaining({ before: 8 }));
  // The last page is in: scrolling on asks nothing.
  act(() => result.current.more());
  expect(search).toHaveBeenCalledTimes(2);

  act(() => result.current.setTab('file'));
  expect(result.current.messages).toEqual([]);
  act(() => result.current.setTab('link'));
  await waitFor(() => expect(result.current.messages.map(({ seq }) => seq)).toEqual([5]));
  await act(async () => late(page([at(6)])));
  expect(result.current.messages.map(({ seq }) => seq)).toEqual([5]);
});

test('reads on past a page whose words only looked like links', async () => {
  const search = vi
    .fn<(ask: ChatSearchAsk) => Promise<StaffChatSearchAnswer>>()
    .mockResolvedValueOnce(page([at(9)], true))
    .mockResolvedValueOnce(page([at(8, 'link')]));
  const { result } = renderHook(() =>
    useStaffChatMedia({
      visit: VISIT,
      search,
      held: () => [],
      shows: (message) => message.body === 'link',
    }),
  );
  await waitFor(() => expect(result.current.messages.map(({ seq }) => seq)).toEqual([8]));
  expect(result.current.stage).toBe('found');
});

test('says so, with a way to try again, when the page read by itself does not come', async () => {
  const search = vi
    .fn<(ask: ChatSearchAsk) => Promise<StaffChatSearchAnswer>>()
    .mockResolvedValueOnce(page([at(9)], true))
    .mockResolvedValueOnce({ ok: false, reason: 'failed' })
    .mockResolvedValueOnce(page([at(9)], true))
    .mockResolvedValueOnce(page([at(8, 'link')]));
  const { result } = renderHook(() =>
    useStaffChatMedia({
      visit: VISIT,
      search,
      held: () => [],
      shows: (message) => message.body === 'link',
    }),
  );
  await waitFor(() => expect(result.current.stage).toBe('failed'));
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.messages.map(({ seq }) => seq)).toEqual([8]));
  expect(result.current.stage).toBe('found');
});

test('shows what the device holds with no internet, and asks again after a failure', async () => {
  const search = vi
    .fn<(ask: ChatSearchAsk) => Promise<StaffChatSearchAnswer>>()
    .mockResolvedValueOnce({ ok: false, reason: 'failed' })
    .mockResolvedValueOnce({ ok: false, reason: 'offline' });
  const { result } = renderHook(() =>
    useStaffChatMedia({ visit: VISIT, search, held: () => [at(3)], shows: () => true }),
  );
  await waitFor(() => expect(result.current.stage).toBe('failed'));
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.stage).toBe('held'));
  expect(result.current.messages).toHaveLength(1);
});
