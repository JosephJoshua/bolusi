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

import { lineActions, lineMenu, namesOf, peerGone } from './rules.js';
import { emptyChatState, withChange, type ChatState } from './state.js';
import {
  endsWithOwn,
  inboxOf,
  newGroups,
  timelineOf,
  unreadMessages,
  unreadTotal,
} from './view.js';
import {
  conversationEntries,
  forwardTargets,
  inboxEntries,
  pinEntries,
  presenceText,
  readerNames,
  chosenTitles,
} from './words.js';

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
      startSeq: 0,
      active: userId === ANI ? active : true,
    })),
    lastSeq: Math.max(
      0,
      ...messages.filter((one) => one.conversationId === conversationId).map((one) => one.seq),
    ),
    unread: 0,
    muted: false,
    mentioned: 0,
    marked: false,
    pins: [],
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
    location: null,
    replyTo: null,
    mentions: [],
    announcement: false,
    forwardOf: null,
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
    location: false,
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

test('names, addresses and phone numbers stand beside each other in one message', () => {
  const said = message(LATE, 1, NOON, {
    authorId: ANI,
    mentions: [ME],
    body: '@Budi Santoso, telepon +62 812-3456-7890 soal SRV-0412, lihat tokopedia.com/lcd-a12.',
  });
  const people = new Map([
    [ME, { userId: ME, name: 'Budi Santoso', storeIds: [], active: true, roles: [] }],
  ]);
  const state = { ...stateOf([said]), people };
  const [entry] = conversationEntries(state, LATE, namesOf(state), NOON).slice(-1);
  const web = { kind: 'web', url: 'https://tokopedia.com/lcd-a12' };
  expect(entry?.kind === 'message' ? entry.parts : null).toEqual([
    { text: '@Budi\u00a0Santoso', mention: true, me: true },
    { text: ', telepon ', mention: false },
    {
      text: '+62\u00a0812\u20113456\u20117890',
      mention: false,
      link: { kind: 'phone', number: '6281234567890' },
    },
    { text: ' soal SRV\u20110412, lihat ', mention: false },
    // The address keeps its own dashes.
    { text: 'tokopedia.com/lcd-a12', mention: false, link: web },
    { text: '.', mention: false },
  ]);
  // A deleted message says only that.
  const gone = stateOf([{ ...said, body: '', deletedAt: NOON }]);
  const [removed] = conversationEntries(gone, LATE, namesOf(gone), NOON).slice(-1);
  expect(removed?.kind === 'message' ? removed.parts : null).toEqual([
    { text: 'Pesan dihapus', mention: false },
  ]);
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
  // The phone that took it stopped trying: its writer is told what to do, a reader only that.
  const lost = { ...sent, arriving: [photo.mediaId], lost: [photo.mediaId] };
  expect(shown(lost)).toEqual(['Foto gagal dikirim.', 'lost']);
  const saidLost = (one: ChatMessage) => {
    const state = stateOf([one]);
    const [entry] = conversationEntries(state, LATE, namesOf(state), NOON).slice(-1);
    return entry?.kind === 'message' ? entry.lost : undefined;
  };
  expect(saidLost(lost)).toBe('Foto gagal dikirim. Kirim lagi sebagai pesan baru.');
  expect(saidLost({ ...lost, authorId: ANI })).toBe('Foto gagal dikirim.');
  expect(saidLost(sent)).toBeNull();
});

test('a one-to-one chat with a closed account is known, and a group is not closed by it', () => {
  const gone = stateOf([], false);
  expect(peerGone(gone, gone.conversations.get(LATE)!)).toBe(true);
  expect(peerGone(gone, gone.conversations.get(EARLY)!)).toBe(false);
  const here = stateOf([]);
  expect(peerGone(here, here.conversations.get(LATE)!)).toBe(false);
  // Opened again: the conversation says so before the list of people is read anew.
  const people = new Map([
    [ANI, { userId: ANI, name: 'Ani', storeIds: [], active: false, roles: [] }],
  ]);
  expect(peerGone({ ...here, people }, here.conversations.get(LATE)!)).toBe(false);
});

const named = (state: ChatState): ChatState => ({
  ...state,
  people: new Map(
    [
      [ME, 'Budi'],
      [ANI, 'Ani'],
      [CITRA, 'Citra'],
    ].map(([userId, name]) => [
      userId as string,
      { userId: userId as string, name: name as string, storeIds: [], active: true, roles: [] },
    ]),
  ),
});

test('"Info pesan" names who has read and who has not, not someone who came later', () => {
  const base = named(stateOf([message(EARLY, 5, NOON, { authorId: ME })]));
  const room = base.conversations.get(EARLY)!;
  const at = (readSeq: number, startSeq: number): ChatState => ({
    ...base,
    conversations: new Map(base.conversations).set(EARLY, {
      ...room,
      members: room.members.map((one) =>
        one.userId === CITRA ? { ...one, readSeq, startSeq } : one,
      ),
    }),
  });
  const readers = (state: ChatState) => {
    const { read, waiting } = readerNames(state, timelineOf(state, EARLY)[0]!, namesOf(state));
    return { read: read.map(({ name }) => name), waiting: waiting.map(({ name }) => name) };
  };
  expect(readers(base)).toEqual({ read: ['Ani', 'Citra'], waiting: [] });
  expect(readers(at(4, 0))).toEqual({ read: ['Ani'], waiting: ['Citra'] });
  expect(readers(at(6, 6))).toEqual({ read: ['Ani'], waiting: [] });
  // Asked only of one's own message where several people read it.
  const [own] = timelineOf(base, EARLY);
  expect(lineActions(own!, NOON)).toContain('info');
  const direct = stateOf([message(LATE, 5, NOON, { authorId: ME })]);
  expect(lineActions(timelineOf(direct, LATE)[0]!, NOON)).not.toContain('info');
});

test('a pin reads as the message does now, or as the server told of one not held here', () => {
  const base = named(stateOf([message(EARLY, 5, NOON), message(EARLY, 6, NOON)]));
  const quote = (seq: number, body: string): ChatQuote => ({
    id: id(1000 + seq),
    authorId: ANI,
    body,
    photos: 0,
    voice: false,
    video: false,
    file: null,
    card: null,
    location: false,
    deleted: false,
  });
  const state: ChatState = {
    ...base,
    conversations: new Map(base.conversations).set(EARLY, {
      ...base.conversations.get(EARLY)!,
      pins: [
        { seq: 5, message: quote(5, 'sebelum diubah') },
        { seq: 2, message: quote(2, 'jauh di atas') },
      ],
    }),
  };
  expect(pinEntries(state, EARLY, namesOf(state)).map(({ text }) => text)).toEqual([
    'pesan 5',
    'jauh di atas',
  ]);
  // Deleting it here takes it from the top at once; a fourth takes the place of the oldest.
  const gone = withChange(state, {
    type: 'message.delete',
    changeId: id(50),
    messageId: id(1005),
  });
  expect(pinEntries(gone, EARLY, namesOf(state)).map(({ seq }) => seq)).toEqual([2]);
});

test('a message sent on whose original is gone says so, and is not offered again', () => {
  const state = withChange(stateOf([]), {
    type: 'message.send',
    changeId: id(50),
    messageId: id(51),
    conversationId: EARLY,
    body: 'Siap',
    media: [],
    card: null,
    location: null,
    replyTo: null,
    mentions: [],
    announcement: false,
    forwardOf: id(1005),
    sentAt: NOON,
  });
  const refused: ChatState = {
    ...state,
    outbox: state.outbox.map((item) => ({ ...item, refused: 'notFound' as const })),
  };
  expect(lineActions(timelineOf(refused, EARLY)[0]!, NOON)).toEqual(
    expect.not.arrayContaining(['retry']),
  );
  expect(conversationEntries(refused, EARLY, namesOf(refused), NOON).at(-1)).toMatchObject({
    refusal: 'Pesan aslinya sudah tidak ada.',
  });
});

test('what can be sent on to: every chat still written in, and every colleague without one', () => {
  const found = (state: ChatState, query: string) => {
    const { chats, people } = forwardTargets(state, namesOf(state), query, NOON);
    return [chats, people].map((targets) => targets.map(({ title }) => title));
  };
  // Ani's account is closed: neither their chat nor their name is offered.
  const closed = named(stateOf([], false));
  expect(found(closed, '')[0]).toEqual(['Grup']);
  expect(found(closed, 'ani')).toEqual([[], []]);
  const open = named(stateOf([]));
  expect(found(open, 'ani')).toEqual([['Ani'], []]);
  // With no chat yet, the colleague is offered under the id their chat will have.
  const ani = [...open.people.values()].find((person) => person.name === 'Ani')!;
  const direct = directConversationId(open.userId, ani.userId);
  const never = {
    ...open,
    conversations: new Map([...open.conversations].filter(([id]) => id !== direct)),
  };
  expect(found(never, 'ani')).toEqual([[], ['Ani']]);
  expect(forwardTargets(never, namesOf(never), 'ani', NOON).people[0]?.id).toBe(direct);
  expect(chosenTitles(never, namesOf(never), new Set([direct]), NOON)).toBe('Ani');
});

test('who is there is said in words, and nothing is said of someone never seen', () => {
  const names = namesOf(named(stateOf([])));
  const say = (typing: string[], peer: { online: boolean; seenAt: number } | null = null) =>
    presenceText(
      { typing, peer, rooms: [], mark: '' },
      peer === null ? 'group' : 'direct',
      names,
      NOON,
    );
  expect(say([])).toBeNull();
  expect(presenceText(null, 'direct', names, NOON)).toBeNull();
  expect(say([ANI])).toBe('Ani mengetik…');
  expect(say([ANI, CITRA])).toBe('Ani dan Citra mengetik…');
  expect(say([ANI, CITRA, id(9)])).toBe('3 orang mengetik…');
  expect(say([ANI], { online: true, seenAt: NOON })).toBe('Sedang mengetik…');
  expect(say([], { online: true, seenAt: NOON })).toBe('Sedang aktif');
  expect(say([], { online: false, seenAt: NOON - HOUR })?.replace(/\u00a0/g, ' ')).toBe(
    'Aktif 11.00',
  );
  expect(say([], { online: false, seenAt: NOON - 24 * HOUR })).toMatch(/^Aktif kemarin/);
});

test('a message menu ends with what deletes, and folds what is seldom done', () => {
  const own = stateOf([message(EARLY, 1, NOON, { authorId: ME })]);
  const menu = lineMenu(lineActions(timelineOf(own, EARLY)[0]!, NOON));
  expect(menu.last).toEqual(['delete']);
  expect(menu.rare).toEqual(expect.arrayContaining(['select', 'pin', 'info']));
  expect(menu.usual).toEqual(expect.arrayContaining(['reply', 'copy', 'forward', 'edit']));
  // One alone is no shorter behind "Lainnya".
  expect(lineMenu(['reply', 'select'])).toEqual({
    usual: ['reply', 'select'],
    rare: [],
    last: [],
  });
});

test('a chat opens at its end where the person wrote last, unread messages or not', () => {
  const theirs = message(LATE, 1, NOON);
  const mine = message(LATE, 2, NOON, { authorId: ME });
  expect(endsWithOwn(stateOf([theirs, mine]), LATE)).toBe(true);
  expect(endsWithOwn(stateOf([mine, message(LATE, 3, NOON)]), LATE)).toBe(false);
  expect(endsWithOwn(stateOf([]), LATE)).toBe(false);
});

test('"Pesan baru" stands over the message it is asked for', () => {
  const state = stateOf([message(LATE, 1, NOON), message(LATE, 2, NOON)]);
  const kinds = conversationEntries(state, LATE, namesOf(state), NOON, id(1002)).map(
    (entry) => entry.kind,
  );
  expect(kinds).toEqual(['day', 'message', 'new', 'message']);
});

test('a group the person was just added to is news until they open it; their own mark is not', () => {
  const held = stateOf([message(EARLY, 100, NOON)]);
  const group = held.conversations.get(EARLY)!;
  const added = (more: Partial<ChatConversation>, readSeq = 100, startSeq = 100): ChatState => ({
    ...held,
    conversations: new Map([
      ...held.conversations,
      [
        EARLY,
        {
          ...group,
          members: group.members.map((one) =>
            one.userId === ME ? { ...one, readSeq, startSeq } : one,
          ),
          ...more,
        },
      ],
    ]),
  });
  expect(newGroups(added({ marked: true }))).toEqual([EARLY]);
  expect(newGroups(added({ marked: false }))).toEqual([]);
  // Read before: the person marked it themselves. It counts once on Chat, and is no new message.
  const own = added({ marked: true }, 100, 0);
  expect(newGroups(own)).toEqual([]);
  expect([unreadTotal(own), unreadMessages(own)]).toEqual([1, 0]);
  expect(unreadMessages(added({ unread: 2 }))).toBe(2);
});
