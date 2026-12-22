import type { ChatChange, ChatRefusal, ChatSyncResponse } from '@bolusi/schemas';
import { describe, expect, it } from 'vitest';

import { DEMO_CHAT_DIRECT, DEMO_CHAT_GROUP, demoChatState } from './demo.js';
import { refusedNotices } from './refusals.js';
import { namesOf } from './rules.js';
import { syncRequestOf, withChange, withoutPending, withSyncResponse } from './state.js';
import type { ChatState } from './state.js';

const id = (n: number): string => `018f0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const CHANGE = id(77_001);
const NOWHERE = id(77_002);

const start = (): ChatState => ({ ...demoChatState(Date.UTC(2026, 11, 16, 3)), outbox: [] });

/** The server's answer to a change made over the demo's chats. */
function refuse(state: ChatState, change: ChatChange, reason: ChatRefusal): ChatState {
  const made = withChange(state, change);
  const response: ChatSyncResponse = {
    cursor: made.cursor,
    results: [{ changeId: change.changeId, status: 'refused', reason }],
    conversationIds: [...made.conversations.keys()],
    conversations: [],
    messages: [],
    opened: [],
    hasMore: false,
  } as unknown as ChatSyncResponse;
  return withSyncResponse(made, syncRequestOf(made), response);
}

const said = (state: ChatState, conversationId?: string): readonly string[] =>
  refusedNotices(state, namesOf(state), conversationId).map((notice) => notice.text);

const messageOf = (state: ChatState) => state.messages.get(DEMO_CHAT_DIRECT)![0]!;

describe('what the server refused is told to the person', () => {
  it('names a rewrite that came too late, in its chat and in the list, until it is read', () => {
    const before = start();
    const state = refuse(
      before,
      { type: 'message.edit', changeId: CHANGE, messageId: messageOf(before).id, body: 'Lima.' },
      'editWindowClosed',
    );
    expect(said(state)).toEqual([
      'Perubahan “Lima.” tidak disimpan. Sudah lewat 15 menit sejak dikirim.',
    ]);
    expect(said(state, DEMO_CHAT_DIRECT)).toHaveLength(1);
    expect(said(state, DEMO_CHAT_GROUP)).toEqual([]);
    expect(said(withoutPending(state, CHANGE))).toEqual([]);
  });

  it('quotes a long message up to a whole word', () => {
    const before = start();
    const edit = (body: string): string =>
      said(
        refuse(
          before,
          { type: 'message.edit', changeId: CHANGE, messageId: messageOf(before).id, body },
          'notAllowed',
        ),
      )[0]!;
    expect(edit('Sepuluh menit lagi, sedang saya pasang.')).toContain('“Sepuluh menit lagi…”');
    expect(edit('A'.repeat(40))).toContain(`“${'A'.repeat(24)}…”`);
  });

  it('names a refused delete, but not the delete of a message already gone', () => {
    const before = start();
    const change: ChatChange = {
      type: 'message.delete',
      changeId: CHANGE,
      messageId: messageOf(before).id,
    };
    expect(said(refuse(before, change, 'notAllowed'))[0]).toMatch(/tidak terhapus/);
    expect(refuse(before, change, 'deleted').outbox).toEqual([]);
    expect(refuse(before, change, 'notFound').outbox).toEqual([]);
  });

  it('names every refused change of a group, and a message to a chat never made', () => {
    const me = start().userId;
    const changes: readonly ChatChange[] = [
      {
        type: 'group.create',
        changeId: CHANGE,
        conversationId: NOWHERE,
        title: 'Kas',
        memberIds: [],
      },
      { type: 'group.rename', changeId: CHANGE, conversationId: DEMO_CHAT_GROUP, title: 'Kas' },
      { type: 'members.add', changeId: CHANGE, conversationId: DEMO_CHAT_GROUP, userIds: [me] },
      { type: 'members.remove', changeId: CHANGE, conversationId: DEMO_CHAT_GROUP, userId: me },
      { type: 'direct.open', changeId: CHANGE, peerId: me },
      {
        type: 'message.send',
        changeId: CHANGE,
        messageId: id(77_003),
        conversationId: NOWHERE,
        body: 'Halo',
        media: [],
        card: null,
        replyTo: null,
        mentions: [],
        announcement: false,
        sentAt: 1,
      },
    ];
    for (const change of changes) {
      const [text, ...more] = said(refuse(start(), change, 'notMember'));
      expect(more).toEqual([]);
      expect(text, change.type).toMatch(/tidak|belum/);
      expect(text, change.type).not.toMatch(/…|auth\./);
    }
  });

  it('leaves a refused message in a chat the person sees to its own line', () => {
    const state = demoChatState(Date.UTC(2026, 11, 16, 3));
    expect(state.outbox.some((item) => item.refused === 'notFound')).toBe(true);
    expect(said(state)).toHaveLength(1);
  });
});
