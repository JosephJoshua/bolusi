// Every conversation, opened at one message (a Tanya AI answer): its older pages are read until it
// is there.
import { useStaffChatOversight } from '@bolusi/modules/screen-kit';
import type { ChatOverseenConversation, ChatOverseenMessage } from '@bolusi/schemas';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

const CONVERSATION: ChatOverseenConversation = {
  id: 'percakapan',
  kind: 'group',
  storeId: null,
  title: 'Gudang',
  memberIds: [],
  lastAt: 6,
  messages: 6,
  deleted: 0,
};
const message = (seq: number): ChatOverseenMessage => ({
  id: `pesan-${seq}`,
  conversationId: CONVERSATION.id,
  seq,
  authorId: 'andi',
  body: `Pesan ${seq}`,
  media: [],
  card: null,
  location: null,
  event: null,
  reactions: [],
  mentions: [],
  announcement: false,
  forwarded: false,
  acks: [],
  task: null,
  replyTo: null,
  quote: null,
  arriving: [],
  sentAt: seq,
  receivedAt: seq,
  editedAt: null,
  deletedAt: null,
  versions: [],
});

/** Six messages, two a page; the page before a place in `failing` does not come, once. */
function opened(messageId: string, failing = new Set<number>()) {
  const asked: number[] = [];
  const start = { conversationId: CONVERSATION.id, messageId };
  const oversee = () =>
    Promise.resolve({ ok: true as const, value: { conversations: [CONVERSATION] } });
  const overseeHistory = (_id: string, before: number) => {
    asked.push(before);
    if (failing.delete(before)) {
      return Promise.resolve({ ok: false as const, reason: 'offline' as const });
    }
    const older = [6, 5, 4, 3, 2, 1].filter((seq) => seq < before);
    return Promise.resolve({
      ok: true as const,
      value: { messages: older.slice(0, 2).map(message), hasMore: older.length > 2 },
    });
  };
  const hook = renderHook(() => useStaffChatOversight({ oversee, overseeHistory, start }));
  return { asked, now: () => hook.result.current };
}

it('reads older pages until the message is there, and no further', async () => {
  const { asked, now } = opened('pesan-3');
  await waitFor(() => expect(now().room?.found).toBe('pesan-3'));
  expect(asked).toEqual([Number.MAX_SAFE_INTEGER, 5]);
});

it('goes on looking when a page that did not come is asked for again', async () => {
  const { asked, now } = opened('pesan-1', new Set([5]));
  await waitFor(() => expect(asked).toHaveLength(2));
  await waitFor(() => expect(now().room?.loadingOlder).toBe(false));
  // It does not ask by itself over and over.
  expect(asked).toHaveLength(2);
  expect(now().room?.found).toBeNull();
  act(() => now().room?.loadOlder());
  await waitFor(() => expect(now().room?.found).toBe('pesan-1'));
});

it('stops at the first message when the one asked for is not there', async () => {
  const { asked, now } = opened('tidak-ada');
  await waitFor(() => expect(now().room?.hasOlder).toBe(false));
  expect(now().room?.messages).toHaveLength(6);
  expect(asked).toHaveLength(3);
  expect(now().room?.found).toBeNull();
});
