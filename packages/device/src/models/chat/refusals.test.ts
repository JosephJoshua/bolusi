import type { ChatChange, ChatRefusal, ChatSyncResponse } from '@bolusi/schemas';
import { describe, expect, it } from 'vitest';

import { DEMO_CHAT_DIRECT, DEMO_CHAT_GROUP, demoChatState } from './demo.js';
import { refusedNotices } from './refusals.js';
import { namesOf } from './rules.js';
import { syncRequestOf, withChange, withoutPending, withSyncResponse } from './state.js';
import type { ChatState } from './state.js';
import { eventText } from './words.js';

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
      'Gagal disimpan: perubahan “Lima.” Pesan hanya bisa diubah dalam 15 menit.',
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
    const long = 'Sepuluh menit lagi, sedang saya pasang kembali layar pelanggan yang tadi.';
    expect(edit(long)).toContain('“Sepuluh menit lagi, sedang saya pasang kembali layar…”');
    expect(edit('A'.repeat(80))).toContain(`“${'A'.repeat(60)}…”`);
  });

  it('names a refused delete, but not the delete of a message already gone', () => {
    const before = start();
    const change: ChatChange = {
      type: 'message.delete',
      changeId: CHANGE,
      messageId: messageOf(before).id,
    };
    expect(said(refuse(before, change, 'notAllowed'))[0]).toMatch(/^Gagal dihapus: /);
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
      {
        type: 'members.admin',
        changeId: CHANGE,
        conversationId: DEMO_CHAT_GROUP,
        userId: me,
        admin: false,
      },
      { type: 'direct.open', changeId: CHANGE, peerId: me },
      {
        type: 'message.send',
        changeId: CHANGE,
        messageId: id(77_003),
        conversationId: NOWHERE,
        body: 'Halo',
        media: [],
        card: null,
        location: null,
        replyTo: null,
        mentions: [],
        announcement: false,
        forwardOf: null,
        sentAt: 1,
      },
    ];
    for (const change of changes) {
      const [text, ...more] = said(refuse(start(), change, 'notMember'));
      expect(more).toEqual([]);
      expect(text, change.type).toMatch(/gagal/i);
      expect(text, change.type).not.toMatch(/…|auth\./);
    }
  });

  it('says a group needs an admin to its last one, and who stopped being one of their own will', () => {
    const before = start();
    const me = before.userId;
    const conversations = new Map(
      [...before.conversations].map(([id, one]) => [
        id,
        { ...one, members: one.members.map((member) => ({ ...member, admin: true })) },
      ]),
    );
    const change: ChatChange = {
      type: 'members.admin',
      changeId: CHANGE,
      conversationId: DEMO_CHAT_GROUP,
      userId: me,
      admin: false,
    };
    const [last] = said(refuse({ ...before, conversations }, change, 'notAllowed'));
    expect(last).toMatch(
      /^Anda masih menjadi admin di “.*”\. Grup harus punya minimal satu admin\.$/,
    );
    const names = namesOf(before);
    const event = { event: 'admin', userId: me, admin: false } as const;
    expect(eventText(event, me, me, names)).toBe('Anda tidak lagi menjadi admin');
    expect(eventText(event, NOWHERE, me, names)).toContain('mencabut Anda sebagai admin');
  });

  it('names the group a message did not reach, and gives back every word of it', () => {
    const before = start();
    const body =
      'Baris satu\nBaris dua yang panjang sekali supaya tidak muat di dalam pemberitahuan.';
    const made = withChange(before, {
      type: 'message.send',
      changeId: CHANGE,
      messageId: id(77_004),
      conversationId: DEMO_CHAT_GROUP,
      body,
      media: [],
      card: null,
      location: null,
      replyTo: null,
      mentions: [],
      announcement: false,
      forwardOf: null,
      sentAt: 1,
    });
    // Taken out of the group while it waited.
    const state = withSyncResponse(made, syncRequestOf(made), {
      cursor: made.cursor,
      results: [{ changeId: CHANGE, status: 'refused', reason: 'notMember' }],
      conversationIds: [DEMO_CHAT_DIRECT],
      conversations: [],
      messages: [],
      opened: [],
      tasks: [],
      hasMore: false,
    });
    const [notice] = refusedNotices(state, namesOf(state));
    expect(notice?.text).toContain('“Teknisi Papua Barat”');
    expect(notice?.copy).toBe(body);
  });

  it('says a task was not made, and whose it is when someone else was first', () => {
    const before = start();
    const list = before.messages.get(DEMO_CHAT_GROUP)!;
    const message = list.find((one) => one.event === null && one.deletedAt === null)!;
    const [ani] = [...before.people.values()].filter((one) => one.name === 'Ani Wijayanti');
    const change: ChatChange = {
      type: 'task.set',
      changeId: CHANGE,
      messageId: message.id,
      assigneeId: ani!.userId,
      dueDay: null,
    };
    expect(said(refuse(before, change, 'unknownPerson'), DEMO_CHAT_GROUP)[0]).toMatch(
      /^Gagal disimpan: tugas untuk Ani Wijayanti\. /,
    );
    const theirs = {
      assigneeId: before.userId,
      createdBy: ani!.userId,
      dueDay: null,
      doneAt: null,
    };
    const taken: ChatState = {
      ...before,
      messages: new Map(before.messages).set(
        DEMO_CHAT_GROUP,
        list.map((one) => (one.id === message.id ? { ...one, task: theirs } : one)),
      ),
    };
    expect(said(refuse(taken, change, 'notAllowed'), DEMO_CHAT_GROUP)).toEqual([
      'Gagal disimpan: tugas untuk Ani Wijayanti. Pesan ini sudah dijadikan tugas oleh Ani Wijayanti.',
    ]);
  });

  it('leaves a refused message in a chat the person sees to its own line', () => {
    const state = demoChatState(Date.UTC(2026, 11, 16, 3));
    expect(state.outbox.some((item) => item.refused === 'notFound')).toBe(true);
    expect(said(state)).toHaveLength(1);
  });
});
