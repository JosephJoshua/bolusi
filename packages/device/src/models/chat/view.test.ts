// The order of a person's chats and of a chat's days follows the server, whatever a phone's clock
// said; an answer shows what it answers though the device does not hold it; a message says while
// what it carries is still being sent, and who can no longer be written to is known.
import {
  directConversationId,
  type ChatConversation,
  type ChatMessage,
  type ChatQuote,
} from '@bolusi/schemas';
import { expect, test } from 'vitest';

import { namesOf, peerGone } from './rules.js';
import { emptyChatState, withChange, type ChatState } from './state.js';
import { inboxOf } from './view.js';
import { conversationEntries, inboxEntries } from './words.js';

const id = (n: number): string => `018f0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ME = id(1);
const ANI = id(2);
const CITRA = id(3);
const EARLY = id(10);
const LATE = directConversationId(ME, ANI);
const HOUR = 3_600_000;
/** 12.00 at the stores (WIT, UTC+9). */
const NOON = Date.UTC(2026, 11, 16, 3);

const message = (
  conversationId: string,
  seq: number,
  sentAt: number,
  more: Partial<ChatMessage> = {},
): ChatMessage => ({
  id: id(1000 + seq),
  conversationId,
  seq,
  authorId: ANI,
  body: `pesan ${String(seq)}`,
  media: [],
  arriving: [],
  card: null,
  event: null,
  reactions: [],
  mentions: [],
  announcement: false,
  acks: [],
  task: null,
  replyTo: null,
  quote: null,
  sentAt,
  receivedAt: sentAt,
  editedAt: null,
  deletedAt: null,
  ...more,
});

function stateOf(messages: readonly ChatMessage[], active = true): ChatState {
  const conversation = (
    conversationId: string,
    kind: ChatConversation['kind'],
    others: string[],
  ) => ({
    id: conversationId,
    kind,
    storeId: null,
    title: kind === 'group' ? 'Grup' : null,
    createdAt: 1,
    members: [ME, ...others].map((userId) => ({
      userId,
      admin: false,
      readSeq: 100,
      active: userId === ANI ? active : true,
    })),
    lastSeq: Math.max(
      0,
      ...messages.filter((one) => one.conversationId === conversationId).map((one) => one.seq),
    ),
    unread: 0,
    muted: false,
    mentioned: 0,
  });
  return {
    ...emptyChatState(ME),
    cursor: 100,
    conversations: new Map([
      [EARLY, conversation(EARLY, 'group', [ANI, CITRA])],
      [LATE, conversation(LATE, 'direct', [ANI])],
    ]),
    loaded: new Map([EARLY, LATE].map((one) => [one, { from: 0, hasOlder: false }])),
    messages: new Map(
      [EARLY, LATE].map((one) => [one, messages.filter((held) => held.conversationId === one)]),
    ),
  };
}

const order = (state: ChatState) => inboxOf(state).map((row) => row.conversation.id);

test('the chat a message came into last is on top, however long the message waited on its phone', () => {
  const state = stateOf([
    message(EARLY, 5, NOON - HOUR),
    // Written yesterday, and only now with the server.
    message(LATE, 6, NOON - 20 * HOUR, { receivedAt: NOON }),
  ]);
  expect(order(state)).toEqual([LATE, EARLY]);
  const waits = withChange(state, {
    type: 'message.send',
    changeId: id(50),
    messageId: id(51),
    conversationId: EARLY,
    body: 'Siap',
    media: [],
    card: null,
    replyTo: null,
    mentions: [],
    announcement: false,
    // A phone clock far behind does not hide the person's own unsent message.
    sentAt: 1_000,
  });
  expect(order(waits)).toEqual([EARLY, LATE]);
});

test('days only go forward down a chat, and a late message says when it was written', () => {
  const day = 24 * HOUR;
  const state = stateOf([
    message(LATE, 1, NOON - day),
    message(LATE, 2, NOON - HOUR),
    message(LATE, 3, NOON - day - HOUR, { receivedAt: NOON }),
    message(LATE, 4, NOON - 2 * HOUR, { receivedAt: NOON }),
    message(LATE, 5, NOON - 3 * day, { receivedAt: NOON }),
    message(LATE, 6, NOON - 60_000, { receivedAt: NOON }),
  ]);
  const entries = conversationEntries(state, LATE, namesOf(state), NOON);
  expect(new Set(entries.map((entry) => entry.key)).size).toBe(entries.length);
  expect(
    entries.map((entry) =>
      entry.kind === 'day' ? entry.text : entry.kind === 'message' ? entry.time : '',
    ),
  ).toEqual([
    'Kemarin',
    '12.00',
    'Hari ini',
    '11.00',
    'Ditulis kemarin, 11.00',
    'Ditulis 10.00',
    'Ditulis 13\u00a0Desember\u00a02026, 12.00',
    '11.59',
  ]);
});

test('an answer shows what the server says it answers until the device holds that message', () => {
  const quote: ChatQuote = {
    id: id(1001),
    authorId: CITRA,
    body: 'LCD iPhone 11 ada?',
    photos: 0,
    voice: false,
    video: false,
    file: null,
    card: null,
    deleted: false,
  };
  const answer = message(EARLY, 90, NOON, { replyTo: quote.id, quote });
  const quoted = (state: ChatState) =>
    conversationEntries(state, EARLY, namesOf(state), NOON).flatMap((entry) =>
      entry.kind === 'message' && entry.line.seq === 90 ? [entry.quote] : [],
    )[0];
  expect(quoted(stateOf([answer]))).toMatchObject({
    messageId: quote.id,
    text: 'LCD iPhone 11 ada?',
  });
  // Here, the message itself is what counts.
  const here = message(EARLY, 1, NOON, { authorId: CITRA, body: '', deletedAt: NOON });
  expect(quoted(stateOf([here, answer]))).toMatchObject({ text: 'Pesan dihapus' });
  const gone = { ...quote, body: '', deleted: true };
  expect(quoted(stateOf([{ ...answer, quote: gone }]))).toMatchObject({ text: 'Pesan dihapus' });
});

test('a sent photo is named as still being sent until its file is with the server', () => {
  const photo = {
    kind: 'image',
    mediaId: id(700),
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg',
    sizeBytes: 9,
  } as const;
  const sent = message(LATE, 7, NOON, { authorId: ME, body: '', media: [photo] });
  const shown = (one: ChatMessage) => {
    const state = stateOf([one]);
    const [entry] = conversationEntries(state, LATE, namesOf(state), NOON).slice(-1);
    return [
      entry?.kind === 'message' ? entry.tickLabel : null,
      inboxEntries(state, namesOf(state), NOON)[0]?.tick,
    ];
  };
  // Everyone has read as far as this, and still nobody has seen the photo.
  expect(shown({ ...sent, arriving: [photo.mediaId] })).toEqual([
    'Foto masih dikirim',
    'uploading',
  ]);
  expect(shown(sent)).toEqual(['Dibaca', 'read']);
});

test('a one-to-one chat with a closed account is known, and a group is not closed by it', () => {
  const gone = stateOf([], false);
  expect(peerGone(gone, gone.conversations.get(LATE)!)).toBe(true);
  expect(peerGone(gone, gone.conversations.get(EARLY)!)).toBe(false);
  const here = stateOf([]);
  expect(peerGone(here, here.conversations.get(LATE)!)).toBe(false);
  // Opened again: the conversation says so before the list of people is read anew.
  const people = new Map([[ANI, { userId: ANI, name: 'Ani', storeIds: [], active: false }]]);
  expect(peerGone({ ...here, people }, here.conversations.get(LATE)!)).toBe(false);
});
