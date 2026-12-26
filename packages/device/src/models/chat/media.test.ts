import type { ChatMessage } from '@bolusi/schemas';
import { expect, it } from 'vitest';

import { demoChatState, DEMO_CHAT_GROUP } from './demo.js';
import { mediaMonths } from './media.js';
import { namesOf } from './rules.js';
import { heldFinds } from './search.js';
import type { ChatState } from './state.js';

const NOW = Date.UTC(2026, 11, 14, 5);
const state = demoChatState(NOW);
const like = state.messages.get(DEMO_CHAT_GROUP)!.find((message) => message.media.length > 1)!;
const months = (messages: readonly ChatMessage[], tab: 'media' | 'file' | 'link', at: ChatState) =>
  mediaMonths(messages, tab, at, namesOf(at), 'Anda', NOW);

it('groups what a chat holds by the month on the store clock, newest first', () => {
  const [photo] = like.media;
  const of = (id: string, at: number, seq: number): ChatMessage => ({
    ...like,
    id,
    seq,
    media: [photo!],
    sentAt: at,
    receivedAt: at,
  });
  // 15:30 UTC on 30 November is already 1 December in Papua.
  const messages = [
    of('a', Date.UTC(2026, 11, 3), 3),
    of('b', Date.UTC(2026, 10, 30, 15, 30), 2),
    of('c', Date.UTC(2026, 10, 30, 14, 30), 1),
  ];
  expect(months(messages, 'media', state).map(({ title, items }) => [title, items.length])).toEqual(
    [
      ['Desember 2026', 2],
      ['November 2026', 1],
    ],
  );
  // One deleted since the page was read is gone from it.
  const deleted = {
    ...state,
    messages: new Map([['x', [{ ...messages[0]!, deletedAt: NOW }]]]),
  };
  expect(months(messages, 'media', deleted)[0]?.items).toHaveLength(1);
});

it('lists every photo of a message, and each link once as it was written', () => {
  expect(months([like], 'media', state)[0]?.items).toHaveLength(like.media.length);
  const said = {
    ...like,
    media: [],
    body: 'Lihat https://a.example/x dan https://a.example/x, harganya Rp 85.000. WA 081234567890.',
  };
  const held = { ...state, messages: new Map([[DEMO_CHAT_GROUP, [said]]]) };
  const found = heldFinds(held, { kinds: ['link'], conversationId: DEMO_CHAT_GROUP });
  expect(found).toHaveLength(1);
  expect(months(found, 'link', held)[0]?.items.map(({ holds }) => holds)).toEqual([
    { kind: 'link', text: 'https://a.example/x' },
  ]);
  expect(heldFinds(held, { kinds: ['file'], conversationId: DEMO_CHAT_GROUP })).toEqual([]);
});
