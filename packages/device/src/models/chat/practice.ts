// The staff chat of Latihan's made-up store: a colleague's question waits for an answer, and what is
// written arrives at once. It lives in memory and reaches nobody.
import {
  directConversationId,
  storeConversationId,
  type ChatChange,
  type ChatConversation,
  type ChatMessage,
} from '@bolusi/schemas';
import {
  PRACTICE_CHAT_MARIA,
  PRACTICE_CHAT_ME,
  PRACTICE_CHAT_OWNER,
  PRACTICE_CHAT_STORE,
  PRACTICE_CHAT_WITH,
} from '@bolusi/modules/repair/practice';

import type { ChatController } from '../../bootstrap/chat.js';
import { createDemoChatController, DEMO_CHAT_PLACE } from './demo.js';
import { emptyChatState, withChange, type ChatState } from './state.js';

const MIN = 60_000;

const withMessages = (
  state: ChatState,
  conversationId: string,
  messages: readonly ChatMessage[],
): ChatState => ({ ...state, messages: new Map(state.messages).set(conversationId, messages) });

/** What was written is there at once, as with a good connection; the rest waits as it does offline. */
function delivered(state: ChatState, change: ChatChange, now: number): ChatState {
  const rewritten = (
    messageId: string,
    to: (message: ChatMessage) => ChatMessage | null,
  ): ChatState => {
    for (const [conversationId, held] of state.messages) {
      if (!held.some(({ id }) => id === messageId)) continue;
      return withMessages(
        state,
        conversationId,
        held.flatMap((message) => (message.id === messageId ? (to(message) ?? []) : message)),
      );
    }
    return state;
  };
  const opened = (conversation: Pick<ChatConversation, 'id' | 'kind' | 'title' | 'members'>) => ({
    ...withMessages(state, conversation.id, []),
    conversations: new Map(state.conversations).set(conversation.id, {
      ...conversation,
      storeId: null,
      createdAt: now,
      lastSeq: 0,
      unread: 0,
      muted: false,
      mentioned: 0,
      marked: false,
      pins: [],
    }),
    loaded: new Map(state.loaded).set(conversation.id, { from: 0, hasOlder: false }),
  });
  const members = (userIds: readonly string[]): ChatConversation['members'] =>
    [state.userId, ...userIds].map((userId) => ({
      userId,
      admin: userId === state.userId,
      readSeq: 0,
      startSeq: 0,
      active: true,
    }));
  switch (change.type) {
    case 'message.send': {
      const conversation = state.conversations.get(change.conversationId);
      if (conversation === undefined || change.card !== null) return withChange(state, change);
      const seq = conversation.lastSeq + 1;
      const said = withMessages(state, conversation.id, [
        ...(state.messages.get(conversation.id) ?? []),
        {
          id: change.messageId,
          conversationId: conversation.id,
          seq,
          authorId: state.userId,
          body: change.body,
          media: change.media,
          arriving: [],
          lost: [],
          card: null,
          location: change.location,
          event: null,
          reactions: [],
          mentions: change.mentions,
          announcement: change.announcement,
          forwarded: change.forwardOf !== null,
          acks: [],
          task: null,
          replyTo: change.replyTo,
          quote: null,
          sentAt: change.sentAt,
          receivedAt: change.sentAt,
          editedAt: null,
          deletedAt: null,
        },
      ]);
      return {
        ...said,
        conversations: new Map(said.conversations).set(conversation.id, {
          ...conversation,
          lastSeq: seq,
        }),
      };
    }
    case 'message.edit':
      return rewritten(change.messageId, (message) => ({
        ...message,
        body: change.body,
        editedAt: now,
      }));
    case 'message.delete':
      return rewritten(change.messageId, (message) => ({ ...message, body: '', deletedAt: now }));
    case 'message.react': {
      const { emoji } = change;
      return rewritten(change.messageId, (message) => ({
        ...message,
        reactions: [
          ...message.reactions.filter(({ userId }) => userId !== state.userId),
          ...(emoji === null ? [] : [{ userId: state.userId, emoji }]),
        ],
      }));
    }
    case 'direct.open':
      return opened({
        id: directConversationId(state.userId, change.peerId),
        kind: 'direct',
        title: null,
        members: members([change.peerId]),
      });
    case 'group.create':
      return opened({
        id: change.conversationId,
        kind: 'group',
        title: change.title,
        members: members(change.memberIds),
      });
    default:
      return withChange(state, change);
  }
}

export function createPracticeChat({
  name,
  storeName,
  now,
  hear,
}: {
  /** The person practising, who goes by their own name. */
  readonly name: string;
  readonly storeName: string;
  readonly now: () => number;
  /** Told each message sent, as of the made-up store's commands. */
  readonly hear: (command: string, input: Readonly<Record<string, unknown>>) => void;
}): ChatController {
  const store = storeConversationId(PRACTICE_CHAT_STORE);
  const at = now();
  const said = (
    n: number,
    conversationId: string,
    authorId: string,
    ago: number,
    body: string,
    more: Partial<ChatMessage> = {},
  ): ChatMessage => ({
    id: `01920000-0000-7000-8000-00000000c2${String(n).padStart(2, '0')}`,
    conversationId,
    seq: 1,
    authorId,
    body,
    media: [],
    arriving: [],
    lost: [],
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
    sentAt: at - ago,
    receivedAt: at - ago,
    editedAt: null,
    deletedAt: null,
    ...more,
  });
  const conversation = (
    id: string,
    kind: ChatConversation['kind'],
    members: readonly string[],
    unread: number,
    lastSeq = 1,
  ): ChatConversation => ({
    id,
    kind,
    storeId: kind === 'store' ? PRACTICE_CHAT_STORE : null,
    title: null,
    createdAt: at - 60 * MIN,
    members: members.map((userId) => ({
      userId,
      admin: false,
      readSeq: userId === PRACTICE_CHAT_ME ? lastSeq - unread : lastSeq,
      startSeq: 0,
      active: true,
    })),
    lastSeq,
    unread,
    muted: false,
    mentioned: 0,
    marked: false,
    pins: [],
  });
  const conversations = [
    conversation(PRACTICE_CHAT_WITH, 'direct', [PRACTICE_CHAT_ME, PRACTICE_CHAT_MARIA], 1),
    conversation(
      store,
      'store',
      [PRACTICE_CHAT_ME, PRACTICE_CHAT_MARIA, PRACTICE_CHAT_OWNER],
      0,
      2,
    ),
  ];
  const state: ChatState = {
    ...emptyChatState(PRACTICE_CHAT_ME),
    cursor: 1,
    people: new Map(
      [
        { userId: PRACTICE_CHAT_ME, name },
        { userId: PRACTICE_CHAT_MARIA, name: 'Maria Kogoya' },
        { userId: PRACTICE_CHAT_OWNER, name: 'Andi Pratama' },
      ].map((person) => [
        person.userId,
        { ...person, storeIds: [PRACTICE_CHAT_STORE], active: true, roles: [] },
      ]),
    ),
    stores: new Map([[PRACTICE_CHAT_STORE, storeName]]),
    conversations: new Map(conversations.map((one) => [one.id, one])),
    loaded: new Map(conversations.map(({ id }) => [id, { from: 0, hasOlder: false }])),
    messages: new Map([
      [
        PRACTICE_CHAT_WITH,
        [said(1, PRACTICE_CHAT_WITH, PRACTICE_CHAT_MARIA, 3 * MIN, 'Anda sudah sampai di toko?')],
      ],
      [
        store,
        [
          said(2, store, PRACTICE_CHAT_OWNER, 40 * MIN, 'Selamat pagi. Selamat bekerja!'),
          said(3, store, PRACTICE_CHAT_OWNER, 38 * MIN, 'Kiriman hari ini dijemput di sini.', {
            seq: 2,
            location: DEMO_CHAT_PLACE,
          }),
        ],
      ],
    ]),
  };
  const chat = createDemoChatController(state, now, (before, change) =>
    delivered(before, change, now()),
  );
  return {
    ...chat,
    sync: () => Promise.resolve('synced'),
    // Maria just wrote, so she is there.
    watchPresence(conversationId, listener) {
      let open = true;
      void Promise.resolve().then(() => {
        const direct = chat.state().conversations.get(conversationId)?.kind === 'direct';
        const peer = direct ? { online: true, seenAt: now() } : null;
        if (open) listener({ typing: [], peer, rooms: [], mark: 'practice' });
      });
      return () => {
        open = false;
      };
    },
    send: (...message) => {
      const messageId = chat.send(...message);
      hear('sendChat', { conversationId: message[0] });
      return messageId;
    },
  };
}
