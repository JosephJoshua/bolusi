// A person's chats on a device (bootstrap/chat.ts, models/chat) against a fake server that follows
// the real one's contract: what the person writes shows at once and waits offline, is sent once,
// and what the server says replaces it; the cache brings it all back, sealed, on the next run.
import { encryptColumnValue, openColumnValue } from '@bolusi/core';
import { closeClientDb, openClientDb, runClientMigrations, type ClientDb } from '@bolusi/db-client';
import {
  CHAT_NOTHING_STAGED,
  CHAT_OPENING_PAGE,
  CHAT_RECENT_SEARCHES_MAX,
  CHAT_LEVEL,
  directConversationId,
  type ChatConversation,
  type ChatMessage,
  type ChatPresence,
  type ChatSyncRequest,
  type ChatSyncResponse,
} from '@bolusi/schemas';
import { nodeColumnAead } from '@bolusi/test-support';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { openBetterSqlite3Driver } from '../../test/better-sqlite3-driver.js';
import { refusedNotices } from '../models/chat/refusals.js';
import { lineAcks, lineActions, namesOf } from '../models/chat/rules.js';
import { emptyChatState, stagedIn, withDraft, withRead, withStaged } from '../models/chat/state.js';
import {
  firstUnread,
  inboxOf,
  pinsOf,
  readUpTo,
  timelineOf,
  unreadTotal,
} from '../models/chat/view.js';
import { fileSize, inboxEntries, voiceLength } from '../models/chat/words.js';

import { sendWaitingChats } from './chat-background.js';
import { createChatController, type ChatCache, type ChatController } from './chat.js';
import {
  CHAT_CACHE_MESSAGES_MAX,
  createChatCache,
  deleteChatCacheExcept,
  type KeptChatCache,
} from './chat-cache.js';
import type { ChatAnswer, ChatTransport } from './chat-transport.js';

const ME = '018f0000-0000-7000-8000-000000000001';
const ANI = '018f0000-0000-7000-8000-000000000002';
const ROOM = '018f0000-0000-7000-8000-0000000000aa';

/** A server with one store room holding `ME` and `ANI`, enough of the contract to drive a device. */
function server() {
  // The real server's counter has moved by the time a conversation exists.
  let seq = 1;
  let online = true;
  const messages: (ChatMessage & { changeSeq: number })[] = [];
  const conversations = new Map<string, ChatConversation>();
  const reads = new Map<string, number>();
  const calls: ChatSyncRequest[] = [];
  const marks = new Set<string>();
  const pins = new Map<string, (typeof messages)[number][]>();
  const said: string[] = [];
  let photos: string | undefined;
  const days: string[] = [];
  const presence: { answers: ChatAnswer<ChatPresence>[]; known: (string | null)[] } = {
    answers: [],
    known: [],
  };
  const room = (id: string, kind: ChatConversation['kind'], members: string[]): void => {
    if (conversations.has(id)) return;
    conversations.set(id, {
      id,
      kind,
      storeId: null,
      title: kind === 'group' ? 'Grup' : null,
      createdAt: 1,
      members: members.map((userId) => ({
        userId,
        admin: false,
        readSeq: 0,
        startSeq: 0,
        active: true,
      })),
      lastSeq: 0,
      unread: 0,
      muted: false,
      mentioned: 0,
      marked: false,
      pins: [],
    });
  };
  room(ROOM, 'group', [ME, ANI]);
  const changed = new Map<string, number>([[ROOM, 1]]);
  const add = (
    conversationId: string,
    authorId: string,
    body: string,
    id: string,
    media: ChatMessage['media'] = [],
    card: ChatMessage['card'] = null,
    mentions: string[] = [],
    announcement = false,
    forwarded = false,
  ): void => {
    seq += 1;
    messages.push({
      id,
      conversationId,
      seq,
      authorId,
      body,
      media,
      card,
      location: null,
      event: null,
      reactions: [],
      mentions,
      announcement,
      forwarded,
      acks: [],
      task: null,
      replyTo: null,
      quote: null,
      arriving: [],
      lost: [],
      sentAt: seq,
      receivedAt: seq,
      editedAt: null,
      deletedAt: null,
      changeSeq: seq,
    });
    changed.set(conversationId, seq);
  };
  const wire = (message: (typeof messages)[number]): ChatMessage => {
    const copy: Partial<(typeof messages)[number]> = { ...message };
    delete copy.changeSeq;
    return copy as ChatMessage;
  };
  const transport: ChatTransport = {
    sync(request) {
      if (!online) return Promise.resolve({ ok: false, reason: 'offline' });
      calls.push(request);
      const results: ChatSyncResponse['results'] = [];
      for (const change of request.changes) {
        if (change.type === 'message.send') {
          if (change.body === 'ditolak') {
            results.push({ changeId: change.changeId, status: 'refused', reason: 'notMember' });
            continue;
          }
          if (!messages.some((m) => m.id === change.messageId)) {
            // Sent on: the words and files are the original's, whatever the device wrote.
            const from = messages.find((m) => m.id === change.forwardOf);
            if (change.forwardOf !== null && from === undefined) {
              results.push({ changeId: change.changeId, status: 'refused', reason: 'notFound' });
              continue;
            }
            add(
              change.conversationId,
              ME,
              from?.body ?? change.body,
              change.messageId,
              from?.media ?? change.media,
              // The server writes the title everyone reads, whatever the device called it.
              change.card === null
                ? null
                : { kind: change.card.kind, id: change.card.id, title: 'K7Q-0012', storeId: null },
              // The server keeps only the people who are in the conversation.
              change.mentions.filter((userId) => userId === ANI),
              change.announcement,
              from !== undefined,
            );
            reads.set(change.conversationId, seq);
            marks.delete(change.conversationId);
          }
        } else if (change.type === 'message.edit') {
          const message = messages.find((m) => m.id === change.messageId);
          if (message === undefined) {
            results.push({ changeId: change.changeId, status: 'refused', reason: 'notFound' });
            continue;
          }
          if (message.body !== change.body) {
            seq += 1;
            message.body = change.body;
            message.editedAt = seq;
            message.changeSeq = seq;
            changed.set(message.conversationId, seq);
          }
        } else if (change.type === 'message.react') {
          const message = messages.find((m) => m.id === change.messageId);
          // The fake refuses this one emoji, as the real server refuses a deleted message's.
          if (message === undefined || change.emoji === '😢') {
            results.push({ changeId: change.changeId, status: 'refused', reason: 'deleted' });
            continue;
          }
          seq += 1;
          message.reactions = [
            ...message.reactions.filter((r) => r.userId !== ME),
            ...(change.emoji === null ? [] : [{ userId: ME, emoji: change.emoji }]),
          ];
          message.changeSeq = seq;
          changed.set(message.conversationId, seq);
        } else if (change.type === 'message.ack') {
          const message = messages.find((m) => m.id === change.messageId);
          if (message === undefined || !message.announcement) {
            results.push({ changeId: change.changeId, status: 'refused', reason: 'notAllowed' });
            continue;
          }
          if (!message.acks.includes(ME)) {
            seq += 1;
            message.acks = [...message.acks, ME];
            message.changeSeq = seq;
            changed.set(message.conversationId, seq);
          }
        } else if (
          change.type === 'task.set' ||
          change.type === 'task.done' ||
          change.type === 'task.remove'
        ) {
          const message = messages.find((m) => m.id === change.messageId);
          // The fake refuses a task for a stranger, as the real server refuses one outside the chat.
          if (
            message === undefined ||
            (change.type === 'task.set' && change.assigneeId === 'stranger')
          ) {
            results.push({ changeId: change.changeId, status: 'refused', reason: 'unknownPerson' });
            continue;
          }
          seq += 1;
          message.task =
            change.type === 'task.remove'
              ? null
              : change.type === 'task.set'
                ? {
                    assigneeId: change.assigneeId,
                    createdBy: message.task?.createdBy ?? ME,
                    dueDay: change.dueDay,
                    doneAt: message.task?.doneAt ?? null,
                  }
                : message.task === null
                  ? null
                  : { ...message.task, doneAt: change.done ? seq : null };
          message.changeSeq = seq;
          changed.set(message.conversationId, seq);
        } else if (change.type === 'message.pin') {
          const message = messages.find((m) => m.id === change.messageId);
          if (message === undefined) {
            results.push({ changeId: change.changeId, status: 'refused', reason: 'notFound' });
            continue;
          }
          const others = (pins.get(message.conversationId) ?? []).filter((m) => m !== message);
          pins.set(message.conversationId, change.pinned ? [message, ...others] : others);
          seq += 1;
          changed.set(message.conversationId, seq);
        } else if (change.type === 'unread') {
          if (change.marked) marks.add(change.conversationId);
          else marks.delete(change.conversationId);
          seq += 1;
          changed.set(change.conversationId, seq);
        } else if (change.type === 'mute') {
          const muted = conversations.get(change.conversationId);
          if (muted !== undefined) muted.muted = change.muted;
          seq += 1;
          changed.set(change.conversationId, seq);
        } else if (change.type === 'direct.open') {
          const id = directConversationId(ME, change.peerId);
          room(id, 'direct', [ME, change.peerId]);
          seq += 1;
          changed.set(id, seq);
        } else if (change.type === 'read') {
          reads.set(change.conversationId, change.throughSeq);
          marks.delete(change.conversationId);
          seq += 1;
          changed.set(change.conversationId, seq);
        }
        results.push({ changeId: change.changeId, status: 'ok' });
      }
      const out = new Map<string, ChatMessage>();
      if (request.cursor > 0) {
        for (const m of messages) if (m.changeSeq > request.cursor) out.set(m.id, wire(m));
      }
      for (const id of request.want) {
        const newest = messages.filter((m) => m.conversationId === id).slice(-CHAT_OPENING_PAGE);
        for (const m of newest) out.set(m.id, wire(m));
      }
      const sent = [...conversations.values()]
        .filter((c) => (changed.get(c.id) ?? 0) > request.cursor || request.want.includes(c.id))
        .map((c) => {
          const mine = reads.get(c.id) ?? 0;
          const here = messages.filter((m) => m.conversationId === c.id);
          return {
            ...c,
            lastSeq: here[here.length - 1]?.seq ?? 0,
            unread: here.filter((m) => m.authorId !== ME && m.seq > mine).length,
            mentioned: here.filter((m) => m.seq > mine && m.mentions.includes(ME)).length,
            marked: marks.has(c.id),
            pins: (pins.get(c.id) ?? []).map((m) => ({
              seq: m.seq,
              message: {
                id: m.id,
                authorId: m.authorId,
                body: m.body,
                photos: 0,
                voice: false,
                video: false,
                file: null,
                card: null,
                location: false,
                deleted: false,
              },
            })),
            members: c.members.map((member) =>
              member.userId === ME ? { ...member, readSeq: mine } : member,
            ),
          };
        });
      return Promise.resolve({
        ok: true,
        value: {
          results,
          conversationIds: [...conversations.keys()].sort(),
          conversations: sent,
          messages: [...out.values()],
          tasks: messages.flatMap((m) =>
            m.task === null
              ? []
              : [
                  {
                    ...m.task,
                    messageId: m.id,
                    conversationId: m.conversationId,
                    text: m.body,
                    createdAt: m.sentAt,
                  },
                ],
          ),
          opened: request.want,
          ...(photos === undefined ? {} : { photos }),
          cursor: seq,
          hasMore: false,
        },
      });
    },
    history(conversationId, before, limit) {
      if (!online) return Promise.resolve({ ok: false, reason: 'offline' });
      const older = messages
        .filter((m) => m.conversationId === conversationId && m.seq < before)
        .reverse();
      return Promise.resolve({
        ok: true,
        value: { messages: older.slice(0, limit).map(wire), hasMore: older.length > limit },
      });
    },
    versions: () => Promise.resolve({ ok: true, value: { versions: [] } }),
    search: () => Promise.resolve({ ok: true, value: { messages: [], hasMore: false } }),
    day(conversationId, day) {
      days.push(`${conversationId} ${day}`);
      return Promise.resolve({ ok: true, value: { message: null } });
    },
    oversee: () => Promise.resolve({ ok: false, reason: 'refused' }),
    overseeHistory: () => Promise.resolve({ ok: false, reason: 'gone' }),
    overseeSearch: () => Promise.resolve({ ok: false, reason: 'refused' }),
    active: (active) => {
      said.push(`active ${String(active)}`);
      return Promise.resolve({ ok: true, value: { ok: true } });
    },
    typing: (_conversationId, typing) => {
      said.push(`typing ${String(typing)}`);
      return Promise.resolve({ ok: true, value: { ok: true } });
    },
    // Answers what the test lined up, then holds the question until it is given up.
    presence: ({ known }, gone) => {
      presence.known.push(known);
      const next = presence.answers.shift();
      if (next !== undefined) return Promise.resolve(next);
      return new Promise((resolve) => {
        gone?.addEventListener('abort', () => resolve({ ok: false, reason: 'offline' }));
      });
    },
    people: () =>
      online
        ? Promise.resolve({
            ok: true,
            value: {
              people: [ME, ANI].map((userId) => ({
                userId,
                name: userId === ME ? 'Budi' : 'Ani',
                storeIds: [],
                active: true,
                roles: [],
              })),
              stores: [],
            },
          })
        : Promise.resolve({ ok: false, reason: 'offline' }),
  };
  return {
    transport,
    calls,
    said,
    days,
    presence,
    say: (body: string, conversationId = ROOM, mentions: string[] = [], announcement = false) =>
      add(
        conversationId,
        ANI,
        body,
        `018f0000-0000-7000-8000-${String(seq + 1).padStart(12, '0')}`,
        [],
        null,
        mentions,
        announcement,
      ),
    setOnline: (value: boolean) => {
      online = value;
    },
    setPhotos: (mark: string) => {
      photos = mark;
    },
    removeRoom: (id: string) => conversations.delete(id),
    bodies: () => messages.map((m) => m.body),
  };
}

const memory = (): ChatCache => {
  let kept: Awaited<ReturnType<ChatCache['load']>> = null;
  return {
    load: () => Promise.resolve(kept),
    save: (state) => {
      kept = state;
      return Promise.resolve();
    },
  };
};

function device(
  s: ReturnType<typeof server>,
  cache: ChatCache = memory(),
  holdMedia?: (messageId: string, media: ChatMessage['media']) => void,
): ChatController {
  let n = 0;
  return createChatController({
    userId: ME,
    transport: s.transport,
    cache,
    ...(holdMedia === undefined ? {} : { holdMedia: (id, media) => holdMedia(id, [...media]) }),
    now: () => 1_000 + n,
    newId: () => {
      n += 1;
      return `018f0000-0000-7000-9000-${String(n).padStart(12, '0')}`;
    },
  });
}

const bodies = (chat: ChatController, id = ROOM) => timelineOf(chat.state(), id).map((l) => l.body);
const ticks = (chat: ChatController, id = ROOM) => timelineOf(chat.state(), id).map((l) => l.tick);

test('a message shows at once, waits while offline and is sent once the server is reached', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  s.setOnline(false);

  chat.send(ROOM, 'LCD ada?');
  expect(bodies(chat)).toEqual(['LCD ada?']);
  expect(ticks(chat)).toEqual(['waiting']);
  expect(await chat.sync()).toBe('offline');
  expect(ticks(chat)).toEqual(['waiting']);
  expect(inboxOf(chat.state())[0]?.last?.body).toBe('LCD ada?');

  s.setOnline(true);
  expect(await chat.sync()).toBe('synced');
  expect(bodies(chat)).toEqual(['LCD ada?']);
  expect(ticks(chat)).toEqual(['sent']);
  expect(chat.state().outbox).toEqual([]);
  // Asked again, nothing is sent twice.
  await chat.sync();
  expect(s.bodies()).toEqual(['LCD ada?']);
});

test('a refused message stays visible as refused until it is dropped', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  chat.send(ROOM, 'ditolak');
  await chat.sync();
  const line = timelineOf(chat.state(), ROOM)[0];
  expect(line).toMatchObject({ tick: 'refused', refused: 'notMember' });
  // It is not sent again on its own.
  const calls = s.calls.length;
  await chat.sync();
  expect(s.calls.slice(calls).every((call) => call.changes.length === 0)).toBe(true);
  chat.discard(line?.changeId ?? '');
  expect(bodies(chat)).toEqual([]);
});

test('what others write arrives, counts as unread, and reading clears it', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  s.say('Halo');
  s.say('Ada orang?');
  await chat.sync();
  expect(bodies(chat)).toEqual(['Halo', 'Ada orang?']);
  expect(unreadTotal(chat.state())).toBe(2);

  chat.markRead(ROOM);
  // Cleared at once, before the server answers.
  expect(unreadTotal(chat.state())).toBe(0);
  await chat.sync();
  expect(unreadTotal(chat.state())).toBe(0);
  // Nothing new to read: no second mark is sent.
  const calls = s.calls.length;
  chat.markRead(ROOM);
  expect(s.calls.length).toBe(calls);
});

test('a message a notification told of is read before this device has fetched it', async () => {
  const s = server();
  const chat = device(s);
  expect(chat.fetched()).toBe(false);
  await chat.start();
  expect(chat.fetched()).toBe(true);
  s.setOnline(false);
  const told = (chat.state().conversations.get(ROOM)?.lastSeq ?? 0) + 5;
  chat.markRead(ROOM, told);
  expect(chat.state().outbox.map((item) => item.change)).toMatchObject([
    { type: 'read', conversationId: ROOM, throughSeq: told },
  ]);
});

test('a new one-to-one chat is usable before the server knows it', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  s.setOnline(false);
  const id = chat.openDirect(ANI);
  chat.send(id, 'Bu Ani');
  expect(inboxOf(chat.state()).map((row) => row.conversation.id)).toContain(id);
  expect(bodies(chat, id)).toEqual(['Bu Ani']);
  // Opening it again makes no second request.
  expect(chat.openDirect(ANI)).toBe(id);
  expect(chat.state().outbox.filter((p) => p.change.type === 'direct.open')).toHaveLength(1);

  s.setOnline(true);
  await chat.sync();
  expect(bodies(chat, id)).toEqual(['Bu Ani']);
  expect(ticks(chat, id)).toEqual(['sent']);
});

test('a long conversation opens on its newest page and older pages come when asked', async () => {
  const s = server();
  for (let i = 1; i <= CHAT_OPENING_PAGE + 12; i += 1) s.say(`pesan ${i}`);
  const chat = device(s);
  await chat.start();
  expect(bodies(chat)).toHaveLength(CHAT_OPENING_PAGE);
  expect(bodies(chat)[0]).toBe('pesan 13');

  expect(await chat.loadOlder(ROOM)).toBe('loaded');
  expect(bodies(chat)).toHaveLength(CHAT_OPENING_PAGE + 12);
  expect(bodies(chat)[0]).toBe('pesan 1');
  expect(await chat.loadOlder(ROOM)).toBe('none');
});

test('on the way to a message far back, the biggest page is asked for', async () => {
  const s = server();
  for (let i = 1; i <= CHAT_OPENING_PAGE + 150; i += 1) s.say(`pesan ${i}`);
  const chat = device(s);
  await chat.start();
  expect(await chat.loadOlder(ROOM, true)).toBe('loaded');
  expect(bodies(chat)[0]).toBe('pesan 1');
});

test('a conversation the person is no longer in disappears with its messages', async () => {
  const s = server();
  s.say('rahasia');
  const chat = device(s);
  await chat.start();
  expect(bodies(chat)).toEqual(['rahasia']);
  s.removeRoom(ROOM);
  await chat.sync();
  expect(inboxOf(chat.state())).toEqual([]);
  expect(chat.state().messages.has(ROOM)).toBe(false);
});

test('someone taken out of a group is told, with the words they had not sent there', async () => {
  const s = server();
  s.say('rahasia');
  const chat = device(s);
  await chat.start();
  chat.setDraft(ROOM, 'Besok saya bawa LCD.');
  s.removeRoom(ROOM);
  await chat.sync();
  expect(chat.state().drafts.size).toBe(0);
  const notices = () => refusedNotices(chat.state(), namesOf(chat.state()));
  expect(notices()).toMatchObject([
    {
      text: 'Anda sudah bukan anggota “Grup”. Belum terkirim: “Besok saya bawa LCD.”',
      copy: 'Besok saya bawa LCD.',
    },
  ]);
  // The field closes after the chat did: its last letters are in the notice too.
  chat.setDraft(ROOM, 'Besok saya bawa LCD dan baterai');
  expect(notices()[0]?.copy).toBe('Besok saya bawa LCD dan baterai');
  await chat.sync();
  chat.discard(notices()[0]!.changeId);
  expect(notices()).toEqual([]);
});

test('a chat that closed while the shared PC was off gives its draft back too, a new one is left', async () => {
  const s = server();
  const kept = diskCache(false);
  const first = device(s, kept);
  await first.start();
  first.setDraft(ROOM, 'Belum selesai');
  s.setOnline(false);
  const direct = first.openDirect(ANI);
  first.setDraft(direct, 'Bu Ani');
  await settle();
  s.removeRoom(ROOM);
  const again = device(s, diskCache(false));
  await again.start();
  s.setOnline(true);
  await again.sync();
  expect(refusedNotices(again.state(), namesOf(again.state()))).toMatchObject([
    { copy: 'Belum selesai' },
  ]);
  expect(again.state().drafts.get(direct)).toBe('Bu Ani');
});

test('files waiting in a chat are named in the list and there on the next run, for a day', async () => {
  const s = server();
  const photo = {
    mediaId: '018f0000-0000-7000-8000-0000000000f1',
    sha256: 'a'.repeat(64),
    kind: 'image',
    mime: 'image/jpeg',
    sizeBytes: 1200,
  } as const;
  const first = device(s, diskCache(false));
  await first.start();
  first.setDraft(ROOM, '', {
    ...CHAT_NOTHING_STAGED,
    photos: [photo],
    replying: { messageId: ROOM, author: 'Ani', text: 'Mana fotonya?' },
  });
  expect(inboxEntries(first.state(), namesOf(first.state()), 1_000)[0]?.draft).toBe('Foto');
  await settle();
  const again = device(s, diskCache(false));
  await again.start();
  const day = 24 * 60 * 60 * 1000;
  expect(stagedIn(again.state(), ROOM, day)).toMatchObject({
    filesGone: false,
    staged: { photos: [photo], replying: { author: 'Ani' } },
  });
  // By then the device has deleted the file: only what it answers is left.
  expect(stagedIn(again.state(), ROOM, day + 2_000)).toMatchObject({
    filesGone: true,
    staged: { photos: [], replying: { author: 'Ani' } },
  });
});

test('names are read again after a while, not with every sync', async () => {
  const s = server();
  const people = vi.spyOn(s.transport, 'people');
  let now = 1_000;
  const chat = createChatController({
    userId: ME,
    transport: s.transport,
    cache: memory(),
    now: () => now,
    newId: () => ROOM,
  });
  await chat.start();
  await chat.sync();
  await chat.sync();
  expect(people).toHaveBeenCalledTimes(1);
  const listed = await s.transport.people();
  people.mockClear();
  if (!listed.ok) throw new Error('offline');
  people.mockResolvedValue({
    ok: true,
    value: {
      ...listed.value,
      people: listed.value.people.map((one) =>
        one.userId === ANI ? { ...one, name: 'Ani Baru', active: false } : one,
      ),
    },
  });
  now += 16 * 60_000;
  await chat.sync();
  await chat.sync();
  expect(people).toHaveBeenCalledTimes(1);
  expect(chat.state().people.get(ANI)).toMatchObject({ name: 'Ani Baru', active: false });
});

test('names are read again as soon as the server says a photo changed, once for each change', async () => {
  const s = server();
  const people = vi.spyOn(s.transport, 'people');
  const chat = device(s);
  s.setPhotos('0:0');
  await chat.start();
  await chat.sync();
  expect(people).toHaveBeenCalledTimes(1);
  s.setPhotos('1:5');
  await chat.sync();
  await chat.sync();
  expect(people).toHaveBeenCalledTimes(2);
});

test('a list of people asked for before the person changed something in it is not taken', async () => {
  const s = server();
  const listed = await s.transport.people();
  if (!listed.ok) throw new Error('offline');
  const named = (name: string) => ({
    ...listed,
    value: {
      ...listed.value,
      people: listed.value.people.map((one) => (one.userId === ME ? { ...one, name } : one)),
    },
  });
  let answer: (value: typeof listed) => void = () => undefined;
  vi.spyOn(s.transport, 'people')
    .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    .mockResolvedValueOnce(named('baru'));
  const seen: (string | undefined)[] = [];
  const chat = device(s);
  chat.subscribe(() => seen.push(chat.state().people.get(ME)?.name));
  const started = chat.start();
  await settle();
  chat.peopleChanged();
  answer(named('lama'));
  await started;
  await chat.sync();
  expect(chat.state().people.get(ME)?.name).toBe('baru');
  expect(seen).not.toContain('lama');
});

let db: ClientDb;
beforeEach(async () => {
  await closeClientDb();
  db = await openClientDb({
    driverFactory: openBetterSqlite3Driver,
    keyStore: { getDatabaseEncryptionKey: () => Promise.resolve('a'.repeat(64)) },
    aead: nodeColumnAead,
    location: ':memory:',
  });
  await runClientMigrations(db.driver, { now: () => 1 });
});
afterEach(async () => {
  await closeClientDb();
});

const diskCache = (keepConversations: boolean): KeptChatCache =>
  createChatCache(db.db, {
    keepConversations,
    now: () => 5,
    transaction: (fn) => db.transaction(() => fn()),
  });

/** Wait for the controller's queued cache writes. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('a person’s own phone brings their chats back offline, sealed on disk', async () => {
  const s = server();
  s.say('Stok LCD tinggal dua');
  const first = device(s, diskCache(true));
  await first.start();
  s.setOnline(false);
  first.send(ROOM, 'Siap, saya pesan');
  await settle();

  const raw = await db.driver.execute('SELECT body FROM chat_cache_conversations');
  expect(JSON.stringify(raw.rows)).not.toContain('Stok LCD');
  const head = await db.driver.execute('SELECT body FROM chat_cache');
  expect(JSON.stringify(head.rows)).not.toContain('Siap, saya pesan');

  // The app restarts with no connection: everything is there, the unsent message still waiting.
  const second = device(s, diskCache(true));
  await second.start();
  expect(bodies(second)).toEqual(['Stok LCD tinggal dua', 'Siap, saya pesan']);
  expect(ticks(second)).toEqual([null, 'waiting']);
  s.setOnline(true);
  await second.sync();
  expect(s.bodies()).toEqual(['Stok LCD tinggal dua', 'Siap, saya pesan']);
});

test('chats fetched by an app that could show less are fetched again whole', async () => {
  const s = server();
  s.say('Stok LCD tinggal dua');
  const first = device(s, diskCache(true));
  await first.start();
  s.setOnline(false);
  first.send(ROOM, 'Siap, saya pesan');
  await settle();
  const { rows } = await db.driver.execute('SELECT body FROM chat_cache');
  const opened = openColumnValue(db.db, (rows[0] as { body: string }).body);
  const head = JSON.parse(String(opened.value)) as { level?: number };
  expect(head.level).toBe(CHAT_LEVEL);
  delete head.level;
  await db.driver.execute('UPDATE chat_cache SET body = ?', [
    encryptColumnValue(db.db, JSON.stringify(head)),
  ]);

  const second = device(s, diskCache(true));
  s.setOnline(true);
  await second.start();
  expect(s.calls.at(-1)?.cursor === 0 || s.calls.some((call) => call.cursor === 0)).toBe(true);
  expect(bodies(second)).toEqual(['Stok LCD tinggal dua', 'Siap, saya pesan']);
});

test('a shared device keeps only what waits to be sent', async () => {
  const s = server();
  s.say('obrolan pribadi');
  const first = device(s, diskCache(false));
  await first.start();
  s.setOnline(false);
  first.send(ROOM, 'belum terkirim');
  await settle();
  const kept = await db.driver.execute('SELECT count(*) AS n FROM chat_cache_conversations');
  expect(Number((kept.rows[0] as { n: number }).n)).toBe(0);

  const second = device(s, diskCache(false));
  await second.start();
  expect(inboxOf(second.state())).toEqual([]);
  expect(second.state().outbox.map((p) => p.change.type)).toEqual(['message.send']);
  s.setOnline(true);
  await second.sync();
  expect(bodies(second)).toEqual(['obrolan pribadi', 'belum terkirim']);
});

test('a reaction shows at once, only the last one waiting is sent, and a refused one just goes', async () => {
  const s = server();
  s.say('LCD sudah datang');
  const mine = device(s);
  await mine.start();
  const messageId = timelineOf(mine.state(), ROOM)[0]?.id ?? '';
  s.setOnline(false);
  mine.react(messageId, '👍');
  mine.react(messageId, '🙏');
  expect(timelineOf(mine.state(), ROOM)[0]?.reactions).toEqual([{ userId: ME, emoji: '🙏' }]);
  expect(mine.state().outbox.map((p) => p.change.type)).toEqual(['message.react']);
  s.setOnline(true);
  await mine.sync();
  expect(
    s.calls.flatMap((call) => call.changes.filter((c) => c.type === 'message.react')),
  ).toHaveLength(1);
  expect(mine.state().outbox).toEqual([]);
  expect(timelineOf(mine.state(), ROOM)[0]?.reactions).toEqual([{ userId: ME, emoji: '🙏' }]);
  mine.react(messageId, null);
  expect(timelineOf(mine.state(), ROOM)[0]?.reactions).toEqual([]);
  await mine.sync();

  // The server refuses one (the message is gone there): nothing is left waiting or marked.
  mine.react(messageId, '😢');
  await mine.sync();
  expect(mine.state().outbox).toEqual([]);
  expect(timelineOf(mine.state(), ROOM)[0]?.reactions).toEqual([]);
});

test('a muted chat is marked at once, stays off the unread total, and only the last choice is sent', async () => {
  const s = server();
  s.say('LCD sudah datang');
  const mine = device(s);
  await mine.start();
  expect(unreadTotal(mine.state())).toBe(1);
  s.setOnline(false);
  mine.mute(ROOM, true);
  expect(inboxOf(mine.state())[0]?.conversation.muted).toBe(true);
  expect(inboxOf(mine.state())[0]?.unread).toBe(1);
  expect(unreadTotal(mine.state())).toBe(0);
  mine.mute(ROOM, false);
  mine.mute(ROOM, true);
  expect(mine.state().outbox.map((p) => p.change.type)).toEqual(['mute']);
  s.setOnline(true);
  await mine.sync();
  expect(s.calls.flatMap((call) => call.changes.filter((c) => c.type === 'mute'))).toHaveLength(1);
  expect(mine.state().outbox).toEqual([]);
  expect(inboxOf(mine.state())[0]?.conversation.muted).toBe(true);
  s.say('Sudah saya cek');
  await mine.sync();
  expect(unreadTotal(mine.state())).toBe(0);
  mine.mute(ROOM, false);
  expect(unreadTotal(mine.state())).toBe(2);
});

test('a message carries who it names, and one that names the person counts even in a muted chat', async () => {
  const s = server();
  const mine = device(s);
  await mine.start();
  s.setOnline(false);
  mine.send(ROOM, '@Ani tolong cek', null, [], null, { mentions: [ANI, 'someone-else'] });
  expect(timelineOf(mine.state(), ROOM)[0]?.mentions).toEqual([ANI, 'someone-else']);
  s.setOnline(true);
  await mine.sync();
  // What the server kept stands once it answers.
  expect(timelineOf(mine.state(), ROOM)[0]?.mentions).toEqual([ANI]);

  mine.mute(ROOM, true);
  await mine.sync();
  s.say('Sudah saya cek');
  s.say('@Saya tolong ke depan', ROOM, [ME]);
  await mine.sync();
  expect(inboxOf(mine.state())[0]?.unread).toBe(2);
  expect(inboxOf(mine.state())[0]?.mentioned).toBe(1);
  expect(unreadTotal(mine.state())).toBe(1);
  mine.markRead(ROOM);
  expect(unreadTotal(mine.state())).toBe(0);
});

test('an announcement is confirmed once, at once, and a confirmation the server refuses just goes', async () => {
  const s = server();
  s.say('Besok toko buka pukul 08.00', ROOM, [], true);
  s.say('Baik');
  const mine = device(s);
  await mine.start();
  const [news, plain] = timelineOf(mine.state(), ROOM);
  expect(news?.announcement).toBe(true);
  expect(lineAcks(news!, ME)).toBe(true);
  // An ordinary message is not confirmed, and neither is one's own announcement.
  expect(lineAcks(plain!, ME)).toBe(false);

  s.setOnline(false);
  mine.ack(news!.id);
  mine.ack(news!.id);
  expect(timelineOf(mine.state(), ROOM)[0]?.acks).toEqual([ME]);
  expect(lineAcks(timelineOf(mine.state(), ROOM)[0]!, ME)).toBe(false);
  expect(mine.state().outbox.map((p) => p.change.type)).toEqual(['message.ack']);
  s.setOnline(true);
  await mine.sync();
  expect(mine.state().outbox).toEqual([]);
  expect(timelineOf(mine.state(), ROOM)[0]?.acks).toEqual([ME]);

  mine.ack(plain!.id);
  await mine.sync();
  expect(mine.state().outbox).toEqual([]);

  const sentId = mine.send(ROOM, 'Stok opname hari Sabtu', null, [], null, { announcement: true });
  await mine.sync();
  const sent = timelineOf(mine.state(), ROOM).find((line) => line.id === sentId);
  expect(sent?.announcement).toBe(true);
  expect(lineAcks(sent!, ME)).toBe(false);
});

test('a message becomes a task at once, is finished while offline, and a refused one is told', async () => {
  const s = server();
  s.say('Tolong cek stok LCD');
  const mine = device(s);
  await mine.start();
  const messageId = timelineOf(mine.state(), ROOM)[0]!.id;

  s.setOnline(false);
  mine.setTask(messageId, ANI, '2026-12-18');
  expect(timelineOf(mine.state(), ROOM)[0]?.task).toMatchObject({
    assigneeId: ANI,
    createdBy: ME,
    dueDay: '2026-12-18',
    doneAt: null,
  });
  expect(mine.state().tasks).toEqual([]);
  s.setOnline(true);
  await mine.sync();
  expect(mine.state().outbox).toEqual([]);
  // The server's own list now carries it, with the message's words.
  expect(mine.state().tasks).toMatchObject([
    { messageId, conversationId: ROOM, text: 'Tolong cek stok LCD', assigneeId: ANI },
  ]);

  s.setOnline(false);
  mine.doneTask(messageId, true);
  expect(timelineOf(mine.state(), ROOM)[0]?.task?.doneAt).not.toBeNull();
  s.setOnline(true);
  await mine.sync();
  expect(mine.state().tasks[0]?.doneAt).not.toBeNull();

  // Someone who is not in the chat: the server refuses, and the task stays as it was.
  mine.setTask(messageId, 'stranger', null);
  await mine.sync();
  const [refused] = refusedNotices(mine.state(), namesOf(mine.state()));
  expect(refused?.text).toContain('tugas');
  mine.discard(refused!.changeId);
  expect(mine.state().outbox).toEqual([]);
  expect(timelineOf(mine.state(), ROOM)[0]?.task?.assigneeId).toBe(ANI);

  mine.removeTask(messageId);
  expect(timelineOf(mine.state(), ROOM)[0]?.task).toBeNull();
  await mine.sync();
  expect(mine.state().tasks).toEqual([]);
});

test('the last searches are remembered newest first, once each, on a person’s own phone only', async () => {
  const s = server();
  const own = device(s, diskCache(true));
  await own.start();
  own.rememberSearch('  lcd   redmi ');
  own.rememberSearch('nota');
  own.rememberSearch('LCD Redmi');
  own.rememberSearch('   ');
  expect(own.state().searches).toEqual(['LCD Redmi', 'nota']);
  // A shorter search the new words carry on from is replaced by them.
  own.rememberSearch('nota supplier');
  expect(own.state().searches).toEqual(['nota supplier', 'LCD Redmi']);
  for (let i = 1; i <= CHAT_RECENT_SEARCHES_MAX + 2; i += 1) own.rememberSearch(`kata ${i}`);
  expect(own.state().searches).toHaveLength(CHAT_RECENT_SEARCHES_MAX);
  expect(own.state().searches[0]).toBe(`kata ${CHAT_RECENT_SEARCHES_MAX + 2}`);
  await settle();
  const head = await db.driver.execute('SELECT body FROM chat_cache');
  expect(JSON.stringify(head.rows)).not.toContain('kata 5');

  const again = device(s, diskCache(true));
  await again.start();
  expect(again.state().searches).toEqual(own.state().searches);
  again.forgetSearches();
  await settle();
  const cleared = device(s, diskCache(true));
  await cleared.start();
  expect(cleared.state().searches).toEqual([]);

  // A shared device holds them only while the person stays signed in.
  const shared = device(s, diskCache(false));
  await shared.start();
  shared.rememberSearch('gaji');
  expect(shared.state().searches).toEqual(['gaji']);
  await settle();
  const next = device(s, diskCache(false));
  await next.start();
  expect(next.state().searches).toEqual([]);
});

test('only the newest messages are kept, and the rest is fetched again', async () => {
  const s = server();
  const total = CHAT_CACHE_MESSAGES_MAX + 30;
  for (let i = 1; i <= total; i += 1) s.say(`pesan ${i}`);
  const first = device(s, diskCache(true));
  await first.start();
  while ((await first.loadOlder(ROOM)) === 'loaded');
  expect(bodies(first)).toHaveLength(total);
  await settle();

  s.setOnline(false);
  const second = device(s, diskCache(true));
  await second.start();
  expect(bodies(second)).toHaveLength(CHAT_CACHE_MESSAGES_MAX);
  expect(bodies(second)[0]).toBe('pesan 31');
  s.setOnline(true);
  expect(await second.loadOlder(ROOM)).toBe('loaded');
  expect(bodies(second)[0]).toBe('pesan 1');
});

test('a personal phone sends what waits while it is locked, and not over the open app', async () => {
  const s = server();
  const first = device(s, diskCache(true));
  await first.start();
  s.setOnline(false);
  first.send(ROOM, 'Sudah saya antar');
  await settle();
  let open = true;
  const pass = (owner: string | null) =>
    sendWaitingChats({
      personalUserId: () => Promise.resolve(owner),
      cache: diskCache(true),
      transport: () => s.transport,
      open: () => open,
    });
  s.setOnline(true);
  await pass(ME);
  open = false;
  // A shared device has no owner to send as.
  await pass(null);
  expect(s.bodies()).toEqual([]);
  await pass(ME);
  expect(s.bodies()).toEqual(['Sudah saya antar']);
  expect((await diskCache(true).load(ME))?.outbox).toEqual([]);
  // Nothing waits: the server is not asked.
  const calls = s.calls.length;
  await pass(ME);
  expect(s.calls).toHaveLength(calls);
});

test('what is written while a locked phone waits for its answer is kept, and goes out next', async () => {
  const s = server();
  const chat = device(s, diskCache(true));
  await chat.start();
  s.setOnline(false);
  chat.send(ROOM, 'Sudah saya antar');
  await settle();
  s.setOnline(true);
  const pass = (meanwhile: () => Promise<void>) =>
    sendWaitingChats({
      personalUserId: () => Promise.resolve(ME),
      cache: diskCache(true),
      transport: () => ({
        ...s.transport,
        sync: async (request) => {
          const answer = await s.transport.sync(request);
          await meanwhile();
          return answer;
        },
      }),
      open: () => false,
    });
  // Unlocked, written with no connection and locked again, all before the answer is kept.
  let written = false;
  await pass(async () => {
    if (written) return;
    written = true;
    s.setOnline(false);
    chat.send(ROOM, 'Barangnya kurang satu');
    await settle();
  });
  const kept = await diskCache(true).load(ME);
  expect(
    kept?.outbox.map(({ change }) => (change.type === 'message.send' ? change.body : change.type)),
  ).toEqual(['Barangnya kurang satu']);
  s.setOnline(true);
  await pass(() => Promise.resolve());
  expect(s.bodies()).toEqual(['Sudah saya antar', 'Barangnya kurang satu']);
});

test('someone who left the roster leaves no chats on the device', async () => {
  const s = server();
  s.say('halo');
  const chat = device(s, diskCache(true));
  await chat.start();
  await settle();
  await deleteChatCacheExcept(db.db, [ANI], (fn) => db.transaction(() => fn()));
  expect(await diskCache(true).load(ME)).toBeNull();
});

test('a message not sent yet outlives its writer leaving the roster, and nothing else does', async () => {
  const s = server();
  s.say('halo');
  const chat = device(s, diskCache(true));
  await chat.start();
  chat.setDraft(ROOM, 'belum selesai');
  s.setOnline(false);
  chat.send(ROOM, 'Stok LCD habis');
  await settle();
  const leave = () => deleteChatCacheExcept(db.db, [ANI], (fn) => db.transaction(() => fn()));
  await leave();
  await leave();
  const left = await diskCache(true).load(ME);
  expect(left?.conversations.size).toBe(0);
  expect(left?.drafts.size).toBe(0);
  expect(left?.outbox).toHaveLength(1);
  // Given their place here again, it goes out at their next sign-in.
  s.setOnline(true);
  const back = device(s, diskCache(true));
  await back.start();
  expect(s.bodies()).toEqual(['halo', 'Stok LCD habis']);
});

test('what was being written comes back after a restart, for its writer only', async () => {
  // A shared device keeps it too: it is the person's own, as what waits to be sent is.
  const s = server();
  const first = device(s, diskCache(false));
  await first.start();
  first.setDraft(ROOM, 'Besok saya  bawa');
  await settle();
  const again = device(s, diskCache(false));
  await again.start();
  expect(again.state().drafts.get(ROOM)).toBe('Besok saya  bawa');
  const [row] = inboxEntries(again.state(), namesOf(again.state()), 5_000);
  expect(row?.draft).toBe('Besok saya bawa');
  expect(await diskCache(false).load(ANI)).toBeNull();
  again.setDraft(ROOM, '  ');
  await settle();
  expect((await diskCache(false).load(ME))?.drafts.size).toBe(0);
  // Taken out of the group, it goes with the chat.
  again.setDraft(ROOM, 'lagi');
  s.removeRoom(ROOM);
  await again.sync();
  expect(again.state().drafts.size).toBe(0);
});

test('the people a chat names are listed with it, and kept only on a personal device', async () => {
  for (const keepConversations of [true, false]) {
    const s = server();
    const cache = diskCache(keepConversations);
    const first = device(s, cache);
    await first.start();
    expect(first.state().people.get(ANI)?.name).toBe('Ani');
    await settle();
    const kept = await diskCache(keepConversations).load(ME);
    expect(kept?.people.has(ANI) ?? false).toBe(keepConversations);
  }
});

test('a photo goes out with its message, is held for upload, and stays with the line', async () => {
  const s = server();
  const held: [string, string[]][] = [];
  const chat = device(s, memory(), (messageId, media) =>
    held.push([messageId, media.map((item) => item.mediaId)]),
  );
  await chat.start();
  s.setOnline(false);
  const photo = {
    kind: 'image' as const,
    mediaId: '018f0000-0000-7000-8000-0000000000f1',
    sha256: 'a'.repeat(64),
    mime: 'image/jpeg' as const,
    sizeBytes: 9_000,
  };

  const messageId = chat.send(ROOM, '', null, [photo]);
  // Held under the message at once, so the upload does not wait for a connection.
  expect(held).toEqual([[messageId, [photo.mediaId]]]);
  expect(timelineOf(chat.state(), ROOM).map((l) => [l.tick, l.media])).toEqual([
    ['waiting', [photo]],
  ]);
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 2_000)[0]?.preview).toContain('Foto');

  s.setOnline(true);
  await chat.sync();
  expect(timelineOf(chat.state(), ROOM).map((l) => [l.tick, l.media])).toEqual([['sent', [photo]]]);
  // Text alone holds nothing.
  chat.send(ROOM, 'tanpa foto');
  expect(held).toHaveLength(1);
});

test('a video is kept apart from photos, held for upload, and named in the list when it has no words', async () => {
  const s = server();
  const held: string[] = [];
  const chat = device(s, memory(), (_, media) => held.push(...media.map((item) => item.mediaId)));
  await chat.start();
  const video = {
    kind: 'video' as const,
    mediaId: '018f0000-0000-7000-8000-0000000000f3',
    sha256: 'c'.repeat(64),
    mime: 'video/mp4' as const,
    sizeBytes: 3_200_000,
    durationMs: 12_000,
  };

  chat.send(ROOM, '', null, [video]);
  await chat.sync();
  expect(held).toEqual([video.mediaId]);
  const [line] = timelineOf(chat.state(), ROOM);
  expect(line).toMatchObject({ tick: 'sent', media: [], voice: null, video });
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 2_000)[0]?.preview).toContain('Video');

  // With words beside it, the list reads the words.
  chat.send(ROOM, 'Layarnya berkedip', null, [
    { ...video, mediaId: video.mediaId.replace('f3', 'f4') },
  ]);
  await chat.sync();
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 3_000)[0]?.preview).toContain(
    'Layarnya berkedip',
  );
});

test('a document is kept apart from photos, held for upload, and read by its name in the list', async () => {
  const s = server();
  const held: string[] = [];
  const chat = device(s, memory(), (_, media) => held.push(...media.map((item) => item.mediaId)));
  await chat.start();
  const file = {
    kind: 'file' as const,
    mediaId: '018f0000-0000-7000-8000-0000000000e3',
    sha256: 'e'.repeat(64),
    mime: 'application/pdf' as const,
    sizeBytes: 420_000,
    name: 'Daftar harga LCD Desember.pdf',
  };

  chat.send(ROOM, '', null, [file]);
  await chat.sync();
  expect(held).toEqual([file.mediaId]);
  const [line] = timelineOf(chat.state(), ROOM);
  expect(line).toMatchObject({ tick: 'sent', media: [], voice: null, video: null, file });
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 2_000)[0]?.preview).toContain(
    'Daftar harga LCD Desember.pdf',
  );
  expect(fileSize(file.sizeBytes)).toBe('410 KB');
  expect(fileSize(1_300_000)).toBe('1,2 MB');

  // With words beside it, the list reads the words.
  chat.send(ROOM, 'Harga baru mulai besok', null, [
    { ...file, mediaId: file.mediaId.replace('e3', 'e4') },
  ]);
  await chat.sync();
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 3_000)[0]?.preview).toContain(
    'Harga baru mulai besok',
  );
});

test('a card waits under the name its sender found it by, then reads as the server names it', async () => {
  const s = server();
  const chat = device(s, memory());
  await chat.start();
  s.setOnline(false);
  const card = {
    kind: 'repair.ticket' as const,
    id: '018f0000-0000-7000-8000-0000000000c1',
    title: 'K7Q-12',
  };

  chat.send(ROOM, '', null, [], card);
  const [waiting] = timelineOf(chat.state(), ROOM);
  expect(waiting).toMatchObject({ tick: 'waiting', card: { ...card, storeId: null } });
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 2_000)[0]?.preview).toContain(
    'Servisan K7Q-12',
  );

  s.setOnline(true);
  await chat.sync();
  const [sent] = timelineOf(chat.state(), ROOM);
  expect(sent).toMatchObject({ tick: 'sent', card: { id: card.id, title: 'K7Q-0012' } });
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 3_000)[0]?.preview).toContain(
    'Servisan K7Q-0012',
  );
});

test('a voice note stands as its own line: named in the list, with nothing to copy or change', async () => {
  const s = server();
  const held: string[] = [];
  const chat = device(s, memory(), (_, media) => held.push(...media.map((item) => item.mediaId)));
  await chat.start();
  const voice = {
    kind: 'audio' as const,
    mediaId: '018f0000-0000-7000-8000-0000000000f2',
    sha256: 'b'.repeat(64),
    mime: 'audio/mp4' as const,
    sizeBytes: 14_000,
    durationMs: 85_000,
  };

  chat.send(ROOM, '', null, [voice]);
  await chat.sync();
  expect(held).toEqual([voice.mediaId]);
  const [line] = timelineOf(chat.state(), ROOM);
  // Kept apart from photos, so a screen never tries to draw it as one.
  expect(line).toMatchObject({ tick: 'sent', media: [], voice });
  if (line === undefined) return;
  expect(lineActions(line, line.sentAt + 1_000)).toEqual([
    'reply',
    'forward',
    'select',
    'star',
    'pin',
    'info',
    'delete',
  ]);
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 2_000)[0]?.preview).toContain(
    'Pesan suara',
  );
  expect(voiceLength(voice.durationMs)).toBe('1 menit 25 detik');
  expect(voiceLength(7_200)).toBe('7 detik');
  expect(voiceLength(120_000)).toBe('2 menit');

  // Deleted, the note is gone from the line as its words would be.
  chat.remove(line.id);
  expect(timelineOf(chat.state(), ROOM)[0]).toMatchObject({ deleted: true, voice: null });
});

test('a sync asked for before the kept chats are read misses no message written meanwhile', async () => {
  const s = server();
  s.say('satu');
  const kept = memory();
  await device(s, kept).start();

  // The app opens again after new messages; the last sync's time asks for a sync at once.
  s.say('dua');
  s.say('tiga');
  const slow: ChatCache = {
    load: async (userId) => {
      await new Promise((done) => setTimeout(done, 20));
      return kept.load(userId);
    },
    save: (state) => kept.save(state),
  };
  const answer = s.transport.sync;
  const slower: ChatTransport = {
    ...s.transport,
    sync: async (request) => {
      const told = await answer(request);
      await new Promise((done) => setTimeout(done, 40));
      return told;
    },
  };
  const chat = createChatController({
    userId: ME,
    transport: slower,
    cache: slow,
    now: () => 1_000,
    newId: () => ROOM,
  });
  await Promise.all([chat.start(), chat.sync()]);
  expect(bodies(chat)).toEqual(['satu', 'dua', 'tiga']);
});

test('what waited from an earlier run is sent, also when the person writes before it is read', async () => {
  const s = server();
  s.setOnline(false);
  const kept = memory();
  const before = device(s, kept);
  await before.start();
  before.send(ROOM, 'kemarin');
  await before.sync();

  const later = createChatController({
    userId: ME,
    transport: s.transport,
    cache: kept,
    now: () => 2_000,
    newId: (
      (n) => () =>
        `018f0000-0000-7000-a000-${String((n += 1)).padStart(12, '0')}`
    )(0),
  });
  const started = later.start();
  later.send(ROOM, 'sekarang');
  await started;
  s.setOnline(true);
  await later.sync();
  expect(s.bodies()).toEqual(['kemarin', 'sekarang']);
});

test('text the server cannot store is dropped from what is written, and the rest is sent', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  chat.send(ROOM, 'halo\u0000 semua \ud83d');
  chat.send(ROOM, 'baik 👍');
  await chat.sync();
  expect(s.bodies()).toEqual(['halo semua ', 'baik 👍']);
});

test('a message is sent on with what it carries, waits offline, and holds no file again', async () => {
  const s = server();
  s.say('Rak dua kosong');
  const held: string[] = [];
  const chat = device(s, memory(), (messageId) => held.push(messageId));
  await chat.start();
  const other = chat.openDirect(ANI);
  await chat.sync();
  const original = timelineOf(chat.state(), ROOM)[0]!;
  s.setOnline(false);
  const [sentOn] = chat.forward([original.id], [other, other]);
  expect(timelineOf(chat.state(), other)).toMatchObject([
    { id: sentOn, body: 'Rak dua kosong', forwarded: true, tick: 'waiting' },
  ]);
  expect(held).toEqual([]);

  s.setOnline(true);
  await chat.sync();
  expect(timelineOf(chat.state(), other)).toMatchObject([
    { id: sentOn, body: 'Rak dua kosong', forwarded: true, tick: 'sent' },
  ]);
  // Its words are someone else's: the person can take it back, not rewrite it.
  const [line] = timelineOf(chat.state(), other);
  expect(lineActions(line!, line!.sentAt)).toContain('delete');
  expect(lineActions(line!, line!.sentAt)).not.toContain('edit');
  expect(chat.forward(['018f0000-0000-7000-8000-00000000ffff'], [other])).toEqual([]);
  // Five conversations at most in one go.
  const many = Array.from({ length: 7 }, (_, n) => `018f0000-0000-7000-8000-0000000001${n}0`);
  s.setOnline(false);
  expect(chat.forward([original.id], many)).toHaveLength(5);
});

test('a message is sent on to a colleague never chatted with, offline too', async () => {
  const s = server();
  s.say('Rak dua kosong');
  const chat = device(s);
  await chat.start();
  const original = timelineOf(chat.state(), ROOM)[0]!;
  const other = directConversationId(ME, ANI);
  s.setOnline(false);
  const [sentOn] = chat.forward([original.id], [other]);
  expect(chat.state().outbox.map((item) => item.change.type)).toEqual([
    'direct.open',
    'message.send',
  ]);
  s.setOnline(true);
  await chat.sync();
  expect(timelineOf(chat.state(), other)).toMatchObject([
    { id: sentOn, body: 'Rak dua kosong', forwarded: true, tick: 'sent' },
  ]);
  // The chat is there now: writing in it opens nothing again.
  s.setOnline(false);
  chat.send(other, 'Tolong diisi.');
  expect(chat.state().outbox.map((item) => item.change.type)).toEqual(['message.send']);
});

test('a message still waiting is rewritten, and goes out once with its last words', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  await chat.sync();
  s.setOnline(false);
  const id = chat.send(ROOM, 'Stok habsi');
  const [line] = timelineOf(chat.state(), ROOM);
  expect(lineActions(line!, line!.sentAt + 60 * 60_000)).toContain('edit');
  chat.edit(id, 'Stok habis');
  chat.edit(id, 'Stok habis.');
  expect(timelineOf(chat.state(), ROOM)).toMatchObject([
    { id, body: 'Stok habis.', edited: false, tick: 'waiting' },
  ]);
  s.setOnline(true);
  await chat.sync();
  expect(timelineOf(chat.state(), ROOM)).toMatchObject([
    { id, body: 'Stok habis.', edited: false, tick: 'sent' },
  ]);
  expect(chat.state().outbox).toEqual([]);
});

test('a rewrite made while the message is on its way still reaches the others', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  await chat.sync();
  // The call that carries the old words has left; the rewrite is made before its answer.
  const id = chat.send(ROOM, 'Buka jam 8');
  await vi.waitFor(() => expect(s.bodies()).toEqual(['Buka jam 8']));
  chat.edit(id, 'Buka jam 9');
  await chat.sync();
  expect(s.bodies()).toEqual(['Buka jam 9']);
  expect(timelineOf(chat.state(), ROOM)).toMatchObject([{ id, body: 'Buka jam 9', edited: true }]);
  expect(chat.state().outbox).toEqual([]);
});

test('a rewritten message that is refused is one refusal, and dropping it drops its rewrite', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  s.setOnline(false);
  const id = chat.send(ROOM, 'halo');
  chat.edit(id, 'ditolak');
  const dropped = chat.send(ROOM, 'salah');
  chat.edit(dropped, 'salah lagi');
  chat.discard(
    chat
      .state()
      .outbox.find(({ change }) => change.type === 'message.send' && change.messageId === dropped)!
      .change.changeId,
  );
  expect(chat.state().outbox).toHaveLength(2);
  s.setOnline(true);
  await chat.sync();
  expect(chat.state().outbox).toMatchObject([
    { change: { type: 'message.send', body: 'ditolak' }, refused: 'notMember' },
  ]);
});

test('words rewritten as the message is refused are the ones it keeps', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  s.setOnline(false);
  const id = chat.send(ROOM, 'ditolak');
  s.setOnline(true);
  await chat.sync();
  // The form was open while the refusal came.
  chat.edit(id, 'kata terakhir');
  await chat.sync();
  expect(chat.state().outbox).toMatchObject([
    { change: { type: 'message.send', body: 'kata terakhir' }, refused: 'notMember' },
  ]);
});

test('someone whose name is taken out before it is sent is not called', async () => {
  const s = server();
  const chat = device(s);
  await chat.start();
  s.setOnline(false);
  const name = chat.state().people.get(ANI)!.name;
  const id = chat.send(ROOM, `@${name} tolong`, null, [], null, { mentions: [ANI] });
  chat.edit(id, `@${name} tolong dicek`);
  expect(timelineOf(chat.state(), ROOM).at(-1)?.mentions).toEqual([ANI]);
  chat.edit(id, 'tolong dicek');
  expect(timelineOf(chat.state(), ROOM).at(-1)?.mentions).toEqual([]);
});

test('a day is told from what the device holds, and asked of the server only beyond that', async () => {
  const s = server();
  for (let n = 0; n < 40; n += 1) s.say(`pesan ${String(n)}`);
  const chat = device(s);
  await chat.start();
  // The newest page is held, all of it written in 1970: any later day has nothing after it.
  expect(await chat.findDay(ROOM, '2026-12-01')).toEqual({ ok: true, value: { message: null } });
  expect(s.days).toEqual([]);
  await chat.findDay(ROOM, '1970-01-01');
  expect(s.days).toEqual([`${ROOM} 1970-01-01`]);
  // With all of it held, the device knows.
  while ((await chat.loadOlder(ROOM)) === 'loaded');
  expect(await chat.findDay(ROOM, '1970-01-01')).toMatchObject({
    value: { message: { id: timelineOf(chat.state(), ROOM)[0]!.id } },
  });
  expect(s.days).toHaveLength(1);
});

test('a pin shows at once, only the last choice is sent, and a refused one goes quietly', async () => {
  const s = server();
  s.say('Kunci di laci kiri');
  const chat = device(s);
  await chat.start();
  const line = () => timelineOf(chat.state(), ROOM)[0]!;
  s.setOnline(false);
  chat.pin(line().id, true);
  expect(line().pinned).toBe(true);
  expect(lineActions(line(), 0)).toContain('unpin');
  expect(lineActions(line(), 0)).not.toContain('pin');
  expect(pinsOf(chat.state(), ROOM).map((pin) => pin.message.body)).toEqual(['Kunci di laci kiri']);
  chat.pin(line().id, false);
  chat.pin(line().id, true);
  expect(chat.state().outbox).toHaveLength(1);
  s.setOnline(true);
  await chat.sync();
  expect(chat.state().outbox).toEqual([]);
  expect(pinsOf(chat.state(), ROOM)).toHaveLength(1);
  chat.pin('018f0000-0000-7000-8000-00000000ffff', true);
  await chat.sync();
  expect(chat.state().outbox).toEqual([]);
});

test('a chat marked unread counts once until it is opened, offline too', async () => {
  const s = server();
  s.say('Halo');
  const chat = device(s);
  await chat.start();
  chat.markRead(ROOM);
  await chat.sync();
  s.setOnline(false);
  chat.markUnread(ROOM, true);
  expect(unreadTotal(chat.state())).toBe(1);
  expect(inboxEntries(chat.state(), namesOf(chat.state()), 1)[0]).toMatchObject({
    marked: true,
    unread: 0,
  });
  chat.markRead(ROOM);
  expect(unreadTotal(chat.state())).toBe(0);
  // Opened again with nothing new, nothing more is asked of the server.
  const waits = chat.state().outbox.length;
  chat.markRead(ROOM);
  expect(chat.state().outbox).toHaveLength(waits);

  s.setOnline(true);
  chat.markUnread(ROOM, true);
  await chat.sync();
  expect(unreadTotal(chat.state())).toBe(1);
  chat.mute(ROOM, true);
  expect(unreadTotal(chat.state())).toBe(0);
  chat.markRead(ROOM);
  await chat.sync();
  expect(inboxOf(chat.state())[0]?.marked).toBe(false);
});

test('"Pesan baru" stands over the first unread message, and says when older ones are due', async () => {
  const s = server();
  s.say('lama');
  const chat = device(s);
  await chat.start();
  chat.markRead(ROOM);
  await chat.sync();
  expect(readUpTo(chat.state(), ROOM)).toBeNull();
  s.say('baru satu');
  s.say('baru dua');
  await chat.sync();
  const after = readUpTo(chat.state(), ROOM);
  chat.markRead(ROOM);
  const first = firstUnread(chat.state(), ROOM, after ?? null);
  expect(timelineOf(chat.state(), ROOM).find(({ id }) => id === first.messageId)?.body).toBe(
    'baru satu',
  );
  expect(first.older).toBe(false);
  expect(readUpTo(chat.state(), '018f0000-0000-7000-8000-00000000ffff')).toBeUndefined();

  const long = server();
  for (let i = 1; i <= CHAT_OPENING_PAGE + 3; i += 1) long.say(`pesan ${i}`);
  const other = device(long);
  await other.start();
  const from = readUpTo(other.state(), ROOM) ?? null;
  expect(firstUnread(other.state(), ROOM, from).older).toBe(true);
  await other.loadOlder(ROOM);
  expect(firstUnread(other.state(), ROOM, from).older).toBe(false);
});

test('typing is told now and then, and ends with the message', async () => {
  vi.useFakeTimers();
  try {
    const s = server();
    let now = 100_000;
    const chat = createChatController({
      userId: ME,
      transport: s.transport,
      cache: memory(),
      now: () => now,
      newId: () => `018f0000-0000-7000-9000-${String((now += 1)).padStart(12, '0')}`,
    });
    // A conversation the server has not told of yet has nobody to tell.
    chat.typing(ROOM, true);
    await chat.start();
    chat.typing(ROOM, true);
    chat.typing(ROOM, true);
    now += 4_000;
    chat.typing(ROOM, true);
    chat.typing(ROOM, false);
    chat.typing(ROOM, false);
    chat.typing(ROOM, true);
    chat.send(ROOM, 'Siap');
    chat.typing(ROOM, false);
    expect(s.said).toEqual(['typing true', 'typing true', 'typing false', 'typing true']);

    s.said.length = 0;
    chat.setActive(true);
    chat.setActive(true);
    vi.advanceTimersByTime(120_000);
    chat.setActive(false);
    vi.advanceTimersByTime(120_000);
    expect(s.said).toEqual(['active true', 'active true', 'active true', 'active false']);
  } finally {
    vi.useRealTimers();
  }
});

test('who is there is asked again with what is shown, and is unknown without a connection', async () => {
  vi.useFakeTimers();
  try {
    const s = server();
    const at = (mark: string, typing: string[]): ChatAnswer<ChatPresence> => ({
      ok: true,
      value: { typing, peer: null, rooms: [], mark },
    });
    s.presence.answers.push(
      at('a', [ANI]),
      at('b', []),
      { ok: false, reason: 'offline' },
      at('b', []),
      at('b', []),
    );
    const chat = device(s);
    const heard: (readonly string[] | null)[] = [];
    const stop = chat.watchPresence(ROOM, (presence) => heard.push(presence?.typing ?? null));
    await vi.advanceTimersByTimeAsync(0);
    expect(heard).toEqual([[ANI], [], null]);
    expect(s.presence.known).toEqual([null, 'a', 'b']);
    // After a failure it starts over; an answer that was not held is not asked for again at once.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(heard).toEqual([[ANI], [], null, []]);
    expect(s.presence.known).toEqual([null, 'a', 'b', null, 'b']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.presence.known).toHaveLength(6);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.presence.known).toHaveLength(6);
    expect(heard).toHaveLength(4);
  } finally {
    vi.useRealTimers();
  }
});

test('who types is told for the list of conversations, by conversation, until stopped', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
    const s = server();
    s.presence.answers.push(
      {
        ok: true,
        value: {
          typing: [],
          peer: null,
          rooms: [{ conversationId: ROOM, typing: [ANI] }],
          mark: 'a',
        },
      },
      { ok: false, reason: 'offline' },
    );
    const chat = device(s);
    const heard: (readonly string[] | undefined)[] = [];
    const stop = chat.watchTyping((typing) => heard.push(typing.get(ROOM)));
    await vi.advanceTimersByTimeAsync(0);
    // With no connection nobody is said to type.
    expect(heard).toEqual([[ANI], undefined]);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.presence.known).toEqual([null, 'a']);
  } finally {
    vi.useRealTimers();
  }
});

const PHOTO = {
  kind: 'image',
  mediaId: '018f0000-0000-7000-8000-0000000000f1',
  sha256: 'a'.repeat(64),
  mime: 'image/jpeg',
  sizeBytes: 1200,
} as const;

test('the day of a waiting photo runs from when it was added, however often the field is kept', async () => {
  const day = 24 * 60 * 60 * 1000;
  let state = withDraft(
    emptyChatState(ME),
    ROOM,
    '',
    { ...CHAT_NOTHING_STAGED, photos: [PHOTO] },
    1,
  );
  // The open screen does not know when: it keeps the field again hours later.
  state = withDraft(state, ROOM, 'LCD', { ...CHAT_NOTHING_STAGED, photos: [PHOTO] }, day / 2);
  expect(stagedIn(state, ROOM, day).filesGone).toBe(false);
  expect(stagedIn(state, ROOM, day + 1)).toMatchObject({ filesGone: true, staged: { photos: [] } });
  // One added after that has a day of its own.
  const next = { ...PHOTO, mediaId: ROOM };
  state = withStaged(state, ROOM, (was) => ({ photos: [...was.photos, next] }), day + 1);
  expect(stagedIn(state, ROOM, day * 2)).toMatchObject({ staged: { photos: [next] } });
  expect(state.drafts.get(ROOM)).toBe('LCD');
});

test('someone taken out of a group with only photos waiting there is told they are gone', async () => {
  const s = server();
  s.say('rahasia');
  const chat = device(s);
  await chat.start();
  chat.setDraft(ROOM, '', { ...CHAT_NOTHING_STAGED, photos: [PHOTO] });
  s.removeRoom(ROOM);
  await chat.sync();
  // One more was still being made ready.
  chat.stage(ROOM, (was) => ({ photos: [...was.photos, { ...PHOTO, mediaId: ANI }] }));
  expect(refusedNotices(chat.state(), namesOf(chat.state()))).toMatchObject([
    {
      text: 'Anda sudah bukan anggota “Grup”. 2 foto yang belum terkirim sudah dihapus.',
      copy: null,
    },
  ]);
});

test('a pin put back stands in its place at once, offline or not', async () => {
  const s = server();
  s.say('satu');
  s.say('dua');
  s.say('tiga');
  const chat = device(s);
  await chat.start();
  const lines = timelineOf(chat.state(), ROOM);
  for (const { id } of lines) chat.pin(id, true);
  await chat.sync();
  const pins = (state = chat.state()) => pinsOf(state, ROOM).map((pin) => pin.message.body);
  expect(pins()).toEqual(['tiga', 'dua', 'satu']);
  s.setOnline(false);
  chat.pin(lines[1]!.id, false);
  expect(pins()).toEqual(['tiga', 'satu']);
  chat.pin(lines[1]!.id, true, true);
  expect(pins()).toEqual(['tiga', 'dua', 'satu']);

  // Taken off at the server already: the lines the chat wrote about the pins say where it stood.
  const state = chat.state();
  const conversation = state.conversations.get(ROOM)!;
  const [first] = state.messages.get(ROOM)!;
  const noted = {
    ...state,
    conversations: new Map([
      [ROOM, { ...conversation, pins: conversation.pins.filter((_, at) => at !== 1) }],
    ]),
    messages: new Map([
      [
        ROOM,
        [
          ...state.messages.get(ROOM)!,
          ...lines.map((line, n) => ({
            ...first!,
            id: `018f0000-0000-7000-8000-0000000001a${String(n)}`,
            seq: 100 + n,
            event: { event: 'pinned' as const, messageId: line.id },
          })),
        ],
      ],
    ]),
  };
  expect(pins(noted)).toEqual(['tiga', 'dua', 'satu']);
});

test('reading a chat names the unread mark this device knew of', async () => {
  const s = server();
  s.say('Halo');
  const chat = device(s);
  await chat.start();
  const conversation = chat.state().conversations.get(ROOM)!;
  const mark = (marked: boolean, markedAt?: number | null) => {
    const state = {
      ...chat.state(),
      conversations: new Map([[ROOM, { ...conversation, marked, markedAt }]]),
    };
    const sent = withRead(state, ROOM, 2, 'c1').outbox.at(-1)?.change;
    return sent?.type === 'read' ? sent.mark : 'none';
  };
  expect(mark(false)).toBeNull();
  expect(mark(true, 900)).toBe(900);
  // From a server that does not name it: any mark goes, as before.
  expect(mark(true)).toBeUndefined();
  // Just made here: the server has not named it.
  s.setOnline(false);
  chat.markUnread(ROOM, true);
  chat.markRead(ROOM);
  expect(chat.state().outbox.at(-1)?.change).toMatchObject({ type: 'read' });
  expect(chat.state().outbox.at(-1)?.change).not.toHaveProperty('mark', null);
});
