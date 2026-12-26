// What a person keeps for themselves in chat, as a device shows it before the server answers:
// chats at the top, stars, several messages ticked at once, and where a day begins.
import { CHAT_CHANGES_MAX, CHAT_FORWARD_MAX, CHAT_SELECT_MAX } from '@bolusi/schemas';
import type { ChatChange, ChatMessage } from '@bolusi/schemas';
import { describe, expect, it } from 'vitest';

import { heldDay } from './day.js';
import { DEMO_CHAT_DIRECT, DEMO_CHAT_GROUP, DEMO_CHAT_STORE, demoChatState } from './demo.js';
import { refusedNotices } from './refusals.js';
import { heldFinds, starredNow } from './search.js';
import { copiedText, lineSelects, selectedLines, selectionOffers } from './selection.js';
import { forwardsOf, withChange, withSyncResponse, type ChatState } from './state.js';
import { timelineOf } from './view.js';
import { inboxEntries, type ChatNames } from './words.js';

const NOW = Date.UTC(2026, 11, 16, 3);
const HOUR = 3_600_000;
const state = demoChatState(NOW);
const names: ChatNames = {
  person: (userId) => state.people.get(userId)?.name ?? null,
  store: (storeId) => state.stores.get(storeId) ?? null,
};

let n = 0;
const changeId = (): string => `018f0000-0000-7000-9000-${String((n += 1)).padStart(12, '0')}`;
const top = (conversationId: string, on: boolean): ChatChange => ({
  changeId: changeId(),
  type: 'top',
  conversationId,
  top: on,
});
const star = (messageId: string, starred: boolean): ChatChange => ({
  changeId: changeId(),
  type: 'message.star',
  messageId,
  starred,
});
const answered = (from: ChatState, reason: 'notAllowed' | 'notMember' | 'deleted'): ChatState => {
  const changes = from.outbox.filter((item) => item.refused === null).map((item) => item.change);
  return withSyncResponse(
    from,
    { cursor: from.cursor, changes, want: [] },
    {
      results: changes.map((change) => ({ changeId: change.changeId, status: 'refused', reason })),
      conversationIds: [...from.conversations.keys()],
      conversations: [],
      messages: [],
      opened: [],
      tasks: [],
      cursor: from.cursor,
      hasMore: false,
    },
  );
};
const messagesIn = (from: ChatState, conversationId: string): readonly ChatMessage[] =>
  from.messages.get(conversationId) ?? [];
const rows = (from: ChatState) => inboxEntries(from, names, NOW);

describe('chats at the top of the list', () => {
  it('stand before the rest at once, among each other by what was written last', () => {
    expect(rows(state)[0]).toMatchObject({ id: DEMO_CHAT_STORE, top: true });
    const last = rows(state).at(-1)!.id;
    const put = withChange(state, top(last, true));
    expect(
      rows(put)
        .slice(0, 3)
        .map((row) => [row.id, row.top]),
    ).toEqual([
      [DEMO_CHAT_STORE, true],
      [last, true],
      [rows(state)[1]!.id, false],
    ]);
    expect(rows(withChange(put, top(last, false))).map((row) => row.id)).toEqual(
      rows(state).map((row) => row.id),
    );
  });

  it('are let go and put up in the order it was done, so there is room when the server reads it', () => {
    const changes = [top('a', false), top('b', true), top('a', true), top('b', false)];
    const outbox = changes.reduce(withChange, { ...state, outbox: [] }).outbox;
    expect(outbox.map((item) => item.change)).toEqual(changes);
  });

  it('say when there was no room, and go quietly when the person left the chat', () => {
    const asked = withChange({ ...state, outbox: [] }, top(DEMO_CHAT_GROUP, true));
    expect(refusedNotices(answered(asked, 'notAllowed'), names).map((one) => one.text)).toEqual([
      'Gagal menaruh “Teknisi Papua Barat” di atas. Paling banyak 3 chat.',
    ]);
    expect(answered(asked, 'notMember').outbox).toEqual([]);
  });
});

describe('starred messages', () => {
  const given = messagesIn(state, DEMO_CHAT_GROUP).find((message) => message.starred === true)!;
  const other = messagesIn(state, DEMO_CHAT_STORE).find((message) => message.event === null)!;
  const ask = { starred: true } as const;

  it('show at once, and only the last choice for a message is sent', () => {
    const line = (from: ChatState) =>
      timelineOf(from, DEMO_CHAT_STORE).find((one) => one.id === other.id)!;
    expect(line(state).starred).toBe(false);
    const put = withChange(withChange(state, star(other.id, false)), star(other.id, true));
    expect(line(put).starred).toBe(true);
    expect(put.outbox.filter((item) => item.change.type === 'message.star')).toHaveLength(1);
    expect(
      answered(put, 'deleted').outbox.some((item) => item.change.type === 'message.star'),
    ).toBe(false);
  });

  it('are listed from the server’s finds as they stand now', () => {
    expect(heldFinds(state, ask)).toEqual([given]);
    const older = { ...given, id: 'older', seq: 0 };
    // The server had not heard of either choice yet when it answered.
    const chosen = [star(given.id, false), star(other.id, true)].reduce(withChange, state);
    expect(starredNow([given, older], chosen, ask, false)).toEqual([other, older]);
    // One further back than the finds reach comes with its own page.
    const newest = { ...given, id: 'newest', seq: 9_999 };
    expect(starredNow([newest], chosen, ask, true)).toEqual([newest]);
    // Deleted since, it is no longer there.
    const deleted = new Map(state.messages).set(DEMO_CHAT_GROUP, [{ ...given, deletedAt: NOW }]);
    expect(starredNow([given], { ...state, messages: deleted }, ask, false)).toEqual([]);
  });
});

describe('several messages ticked at once', () => {
  const lines = timelineOf(state, DEMO_CHAT_GROUP);
  const pick = (test: (line: (typeof lines)[number]) => boolean) => lines.filter(test);
  const offer = (picked: typeof lines) =>
    Object.fromEntries(selectionOffers(picked).map((one) => [one.step, one]));

  it('are only what the server has: no notice, deleted, waiting or refused line', () => {
    expect(lines.some((line) => line.event !== null && lineSelects(line))).toBe(false);
    expect(lines.some((line) => line.seq === null && lineSelects(line))).toBe(false);
    const all = new Set(lines.map((line) => line.id));
    expect(selectedLines(lines, all).every((line) => line.seq !== null)).toBe(true);
  });

  it('offer what some allow and count the rest, and nothing none allows', () => {
    const mine = pick((line) => line.mine && lineSelects(line));
    const theirs = pick((line) => !line.mine && lineSelects(line));
    const voice = pick((line) => line.voice !== null);
    expect(offer([...mine, ...theirs])['delete']).toMatchObject({
      ids: mine.map((line) => line.id),
      skipped: theirs.length,
    });
    expect(offer(theirs)['delete']).toBeUndefined();
    expect(offer(voice)['copy']).toBeUndefined();
    expect(offer([...voice, mine[0]!])['copy']).toMatchObject({ skipped: 1 });
    expect(offer([...voice, mine[0]!])['forward']).toMatchObject({ skipped: 0 });
  });

  it('take the star back only once every one has it', () => {
    const starred = pick((line) => line.starred);
    const plain = pick((line) => lineSelects(line) && !line.starred).slice(0, 1);
    expect(Object.keys(offer(starred))).toContain('unstar');
    expect(Object.keys(offer(starred))).not.toContain('star');
    const both = offer([...starred, ...plain]);
    expect(both['unstar']).toBeUndefined();
    expect(both['star']).toMatchObject({ ids: plain.map((line) => line.id), skipped: 0 });
  });

  it('copy oldest first, naming the writers where there are several', () => {
    const [ask, answer] = pick((line) => line.body !== '' && lineSelects(line));
    const both = [ask!, answer!];
    const ids = both.map((line) => line.id);
    expect(copiedText(state, names, both, ids)).toBe(
      `Eko Prasetyo: ${ask!.body}\nBudi Santoso: ${answer!.body}`,
    );
    expect(copiedText(state, names, both, [ids[0]!])).toBe(ask!.body);
  });

  it('all go to the most chats in one call to the server', () => {
    expect(CHAT_SELECT_MAX * CHAT_FORWARD_MAX).toBeLessThanOrEqual(CHAT_CHANGES_MAX);
  });

  it('go on to each chat in the order they were written, however they were ticked', () => {
    const [first, second] = pick((line) => line.body !== '' && lineSelects(line));
    const sent = forwardsOf(
      state,
      [second!.id, first!.id],
      [DEMO_CHAT_DIRECT, DEMO_CHAT_STORE],
      changeId,
      NOW,
    );
    expect(sent.map((one) => [one.conversationId, one.forwardOf])).toEqual([
      [DEMO_CHAT_DIRECT, first!.id],
      [DEMO_CHAT_DIRECT, second!.id],
      [DEMO_CHAT_STORE, first!.id],
      [DEMO_CHAT_STORE, second!.id],
    ]);
  });

  it('take an Excel file and a place along, and copy only what has words', () => {
    const { id: chat } = [...state.messages.entries()]
      .map(([id, held]) => ({ id, place: held.find((message) => message.location !== null) }))
      .find(({ place }) => place !== undefined)!;
    const carrying = timelineOf(state, chat).filter(
      (line) => line.location !== null || line.file !== null,
    );
    expect(carrying).toHaveLength(2);
    expect(offer(carrying)).toMatchObject({
      forward: { skipped: 0 },
      star: { skipped: 0 },
      copy: { skipped: 1 },
    });
    const ids = carrying.map((line) => line.id);
    const sent = forwardsOf(state, ids, [DEMO_CHAT_STORE], changeId, NOW);
    expect(sent.map((one) => [one.location, one.media.map((item) => item.kind)])).toEqual(
      carrying.map((line) => [line.location, line.file === null ? [] : ['file']]),
    );
  });
});

describe('where a day begins', () => {
  const held = messagesIn(state, DEMO_CHAT_GROUP);
  const written = held.filter((message) => message.event === null);
  const first = written[0]!;

  it('is its first message, not a notice, or the next day’s', () => {
    expect(heldDay(state, DEMO_CHAT_GROUP, NOW - 200 * HOUR)).toMatchObject({ id: first.id });
    const later = written.find((message) => message.sentAt >= NOW - 10 * HOUR)!;
    expect(heldDay(state, DEMO_CHAT_GROUP, NOW - 10 * HOUR)).toEqual({
      id: later.id,
      seq: later.seq,
      receivedAt: later.receivedAt,
    });
    expect(heldDay(state, DEMO_CHAT_GROUP, NOW + HOUR)).toBeNull();
  });

  it('is the server’s to say while older messages than that day are not held', () => {
    const partly: ChatState = {
      ...state,
      loaded: new Map([[DEMO_CHAT_GROUP, { from: first.seq, hasOlder: true }]]),
      messages: new Map([[DEMO_CHAT_GROUP, written]]),
    };
    expect(heldDay(partly, DEMO_CHAT_GROUP, first.sentAt - HOUR)).toBeUndefined();
    expect(heldDay(partly, DEMO_CHAT_GROUP, first.sentAt + 1)).toMatchObject({
      id: written[1]!.id,
    });
    expect(heldDay(state, 'unknown', NOW)).toBeUndefined();
  });
});
