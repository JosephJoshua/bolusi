// What a device reads of chat from a server that knows more or less than it does: an emoji added
// later is left out, and what an older server or cache does not say reads as nothing.
import { describe, expect, it } from 'vitest';

import {
  CHAT_REACTIONS_ALL,
  zChatChange,
  zChatConversation,
  zChatMessage,
  zChatPresenceRequest,
} from '../src/index.js';

const ID = '018f0000-0000-7000-8000-000000000001';
const message = {
  id: ID,
  conversationId: ID,
  seq: 1,
  authorId: ID,
  body: 'Halo',
  media: [],
  event: null,
  replyTo: null,
  sentAt: 1,
  editedAt: null,
  deletedAt: null,
};

describe('chat on the wire', () => {
  it('drops a reaction it does not know and keeps the others', () => {
    const read = zChatMessage.parse({
      ...message,
      reactions: [
        { userId: ID, emoji: '🦄' },
        { userId: ID, emoji: '✅' },
      ],
    });
    expect(read.reactions).toEqual([{ userId: ID, emoji: '✅' }]);
  });

  it('takes from a person only a reaction of the set, which names each once', () => {
    const react = (emoji: string) =>
      zChatChange.safeParse({ type: 'message.react', changeId: ID, messageId: ID, emoji }).success;
    expect(react('🔥')).toBe(true);
    expect(react('🦄')).toBe(false);
    expect(new Set(CHAT_REACTIONS_ALL).size).toBe(CHAT_REACTIONS_ALL.length);
  });

  it('reads what an older server says', () => {
    expect(zChatMessage.parse(message).forwarded).toBe(false);
    const conversation = zChatConversation.parse({
      id: ID,
      kind: 'group',
      storeId: null,
      title: 'Teknisi',
      createdAt: 1,
      members: [{ userId: ID, admin: true, readSeq: 1 }],
      lastSeq: 1,
      unread: 0,
    });
    expect(conversation).toMatchObject({ marked: false, pins: [] });
    expect(conversation.members[0]?.startSeq).toBe(0);
    expect(zChatPresenceRequest.parse({ conversationId: ID }).known).toBeNull();
  });
});
