// A person's chats for the visual harness: a technician at one store with a store chat, two
// people, and a group, holding every kind of line a conversation can show (an answer, an edited
// and a deleted message, a waiting and a refused one, lines the app wrote). Nothing here talks to
// a server: what is done on screen joins the outbox and stays waiting.
import { normalizeText } from '@bolusi/core';
import {
  directConversationId,
  storeConversationId,
  storeDayOf,
  storeDayStart,
  type ChatConversation,
  type ChatAttachment,
  type ChatCard,
  type ChatChange,
  type ChatLocation,
  type ChatMessage,
  type ChatOverseenConversation,
  type ChatOverseenMessage,
  type ChatPin,
  type ChatPresence,
} from '@bolusi/schemas';

import type { ChatController } from '../../bootstrap/chat.js';

import { heldDay } from './day.js';
import {
  emptyChatState,
  forwardsOf,
  withChange,
  stagedIn,
  withDraft,
  withStaged,
  withoutPending,
  withoutSearches,
  withRetry,
  withSearch,
  type ChatState,
} from './state.js';
import { heldFinds } from './search.js';
import { conversationsOf, opensOf } from './view.js';

const id = (n: number): string => `018f0000-0000-7000-8000-${String(n).padStart(12, '0')}`;

export const DEMO_CHAT_ME = id(1);
/** Ani, who works at the demo person's own store. */
export const DEMO_CHAT_ANI = id(2);
const ANI = DEMO_CHAT_ANI;
const CITRA = id(3);
export const DEMO_CHAT_JOSEPH = id(4);
const JOSEPH = DEMO_CHAT_JOSEPH;
const DEWI = id(5);
const EKO = id(6);
const FITRI = id(7);
/** Someone who worked here and whose account is closed. */
const GITA = id(8);
const SORONG = id(101);
const MANOKWARI = id(102);
const GUDANG = id(103);

export const DEMO_CHAT_STORE = storeConversationId(SORONG);
export const DEMO_CHAT_GROUP = id(201);
export const DEMO_CHAT_DIRECT = directConversationId(DEMO_CHAT_ME, ANI);

const MIN = 60_000;
const HOUR = 60 * MIN;

/** `size: 'none'` is a person nobody has written to yet. */
/** A made-up photo of a message: no such file exists, the harness draws a stand-in for it. */
export function demoChatPhoto(n: number): ChatAttachment {
  const hex = n.toString(16).padStart(12, '0');
  return {
    kind: 'image',
    mediaId: `01920000-0000-7000-8000-${hex}`,
    sha256: hex.padStart(64, 'c'),
    mime: 'image/jpeg',
    sizeBytes: 120_000,
  };
}

/** A voice note that stands in for a recording: seven seconds long. */
export const DEMO_CHAT_VOICE: ChatAttachment = {
  kind: 'audio',
  mediaId: '01920000-0000-7000-8000-0000000000a1',
  sha256: 'a1'.padStart(64, 'd'),
  mime: 'audio/mp4',
  sizeBytes: 14_000,
  durationMs: 7_000,
};

/** A short video that stands in for a recording. */
export const DEMO_CHAT_VIDEO: ChatAttachment = {
  kind: 'video',
  mediaId: '01920000-0000-7000-8000-0000000000b1',
  sha256: 'b1'.padStart(64, 'd'),
  mime: 'video/mp4',
  sizeBytes: 3_200_000,
  durationMs: 12_000,
};

/** A PDF that stands in for a sent document. */
export const DEMO_CHAT_FILE: ChatAttachment = {
  kind: 'file',
  mediaId: '01920000-0000-7000-8000-0000000000c1',
  sha256: 'c1'.padStart(64, 'd'),
  mime: 'application/pdf',
  sizeBytes: 420_000,
  name: 'Daftar harga LCD Desember.pdf',
};

/** An Excel file that stands in for a sent one. */
export const DEMO_CHAT_SHEET: ChatAttachment = {
  kind: 'file',
  mediaId: '01920000-0000-7000-8000-0000000000c2',
  sha256: 'c2'.padStart(64, 'd'),
  mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  sizeBytes: 86_000,
  name: 'Isi kiriman Desember.xlsx',
};

/** The harbour of Sorong, where a colleague waits for a kiriman. */
export const DEMO_CHAT_PLACE: ChatLocation = {
  lat: -0.876_31,
  lng: 131.247_82,
  accuracyMeters: 14,
};

/**
 * Two records sent as cards, named as the demo shop's own servisan and Barang name them, so the
 * card reads and opens there as a real one does.
 */
export const DEMO_CHAT_CARDS = {
  ticket: { kind: 'repair.ticket', id: 't-1', title: 'K7Q-0012', storeId: SORONG },
  /** A servisan of another store: its reader here sees the number and the store, no more. */
  elsewhere: { kind: 'repair.ticket', id: 't-elsewhere', title: 'M4P-0031', storeId: MANOKWARI },
  item: {
    kind: 'inventory.item',
    id: 'item-demo-ic-power',
    title: 'IC power Redmi Note 12',
    storeId: null,
  },
  /** A customer: every reader gets only whose store's it is; the name is the reader's own read. */
  customer: { kind: 'repair.customer', id: 'cust-demo-yance', title: '', storeId: SORONG },
  /** Another store's customer: nobody here reads the name. */
  customerElsewhere: {
    kind: 'repair.customer',
    id: 'cust-demo-elsewhere',
    title: '',
    storeId: MANOKWARI,
  },
  sale: { kind: 'sales.sale', id: 'sale-demo-0231', title: 'J-SRG-0231', storeId: SORONG },
  /** A supplier's bill, which a technician does not read: the number and the store, no more. */
  bill: { kind: 'purchasing.bill', id: 'bill-demo-0018', title: 'TG-GJ-0018', storeId: GUDANG },
  transfer: {
    kind: 'inventory.transfer',
    id: 'transfer-demo-0045',
    title: 'KR-GJ-0045',
    storeId: GUDANG,
  },
} as const satisfies Record<string, ChatCard>;

/** The demo person's one-to-one chat with a colleague who has left: read, and no longer written in. */
export const DEMO_CHAT_LEFT = directConversationId(DEMO_CHAT_ME, GITA);

export function demoChatState(now: number, size: 'some' | 'none' = 'some'): ChatState {
  const people = [
    {
      userId: DEMO_CHAT_ME,
      name: 'Budi Santoso',
      storeIds: [SORONG],
      active: true,
      roles: ['technician'],
    },
    { userId: ANI, name: 'Ani Wijayanti', storeIds: [SORONG], active: true, roles: ['cashier'] },
    {
      userId: CITRA,
      name: 'Citra Rumbiak',
      storeIds: [MANOKWARI],
      active: true,
      roles: ['technician'],
    },
    {
      userId: JOSEPH,
      name: 'Joseph',
      storeIds: [SORONG, MANOKWARI, GUDANG],
      active: true,
      roles: ['main_owner'],
    },
    { userId: DEWI, name: 'Dewi Lestari', storeIds: [GUDANG], active: true, roles: ['cashier'] },
    {
      userId: EKO,
      name: 'Eko Prasetyo',
      storeIds: [MANOKWARI],
      active: true,
      roles: ['technician'],
    },
    {
      userId: FITRI,
      name: 'Fitri Handayani',
      storeIds: [SORONG],
      active: true,
      roles: ['cashier'],
    },
    { userId: GITA, name: 'Gita Maharani', storeIds: [SORONG], active: false, roles: ['cashier'] },
  ];
  const base: ChatState = {
    ...emptyChatState(DEMO_CHAT_ME),
    cursor: 1,
    people: new Map(people.map((person) => [person.userId, person])),
    stores: new Map([
      [SORONG, 'Bolusi Sorong'],
      [MANOKWARI, 'Bolusi Manokwari'],
      [GUDANG, 'Gudang Jakarta'],
    ]),
  };
  if (size === 'none') return base;

  let seq = 0;
  const messages = new Map<string, ChatMessage[]>();
  const say = (
    conversationId: string,
    authorId: string,
    ago: number,
    body: string,
    more: Partial<ChatMessage> = {},
  ): ChatMessage => {
    seq += 1;
    const message: ChatMessage = {
      id: id(1000 + seq),
      conversationId,
      seq,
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
      sentAt: now - ago,
      receivedAt: now - ago,
      editedAt: null,
      deletedAt: null,
      ...more,
    };
    messages.set(conversationId, [...(messages.get(conversationId) ?? []), message]);
    return message;
  };

  const direct2 = directConversationId(DEMO_CHAT_ME, JOSEPH);
  const direct3 = directConversationId(DEMO_CHAT_ME, DEWI);

  say(DEMO_CHAT_LEFT, GITA, 56 * HOUR, 'Kunci lemari sudah saya titipkan ke Ani.');
  // Written on a phone with no connection, and with the server only much later.
  say(DEMO_CHAT_LEFT, GITA, 74 * HOUR, 'Hari ini hari terakhir saya di toko.', {
    receivedAt: now - 55 * HOUR,
  });
  say(DEMO_CHAT_LEFT, DEMO_CHAT_ME, 54 * HOUR, '', {
    media: [demoChatPhoto(7)],
    arriving: [demoChatPhoto(7).mediaId],
    lost: [],
  });
  // Two whose photo will never come: Gita's, and one of the person's own.
  say(DEMO_CHAT_LEFT, GITA, 57 * HOUR, 'Ini foto lemarinya.', {
    media: [demoChatPhoto(8)],
    arriving: [demoChatPhoto(8).mediaId],
    lost: [demoChatPhoto(8).mediaId],
  });
  say(DEMO_CHAT_LEFT, DEMO_CHAT_ME, 55 * HOUR, '', {
    media: [demoChatPhoto(9)],
    arriving: [demoChatPhoto(9).mediaId],
    lost: [demoChatPhoto(9).mediaId],
  });
  say(DEMO_CHAT_GROUP, CITRA, 50 * HOUR, '', { event: { event: 'created' } });
  say(DEMO_CHAT_GROUP, CITRA, 50 * HOUR, '', {
    event: { event: 'added', userIds: [DEMO_CHAT_ME, EKO] },
  });
  say(
    DEMO_CHAT_GROUP,
    EKO,
    26 * HOUR,
    'Ada yang pernah ganti konektor cas Redmi Note 12? Jalurnya putus.',
    {
      task: {
        assigneeId: DEMO_CHAT_ME,
        createdBy: CITRA,
        dueDay: null,
        doneAt: now - 24 * HOUR,
      },
    },
  );
  const jumper = say(
    DEMO_CHAT_GROUP,
    DEMO_CHAT_ME,
    25 * HOUR,
    'Pernah. Jumper dari kapasitor di sebelahnya, nanti saya kirim fotonya.',
    { starred: true },
  );
  say(DEMO_CHAT_GROUP, DEMO_CHAT_ME, 24 * HOUR, 'Ini jalurnya.', { media: [demoChatPhoto(1)] });
  say(DEMO_CHAT_GROUP, EKO, 23 * HOUR, '', {
    media: [2, 3, 4, 5, 6].map((n) => demoChatPhoto(n)),
  });
  say(DEMO_CHAT_GROUP, CITRA, 3 * HOUR, 'Terima kasih, Mas Budi. Sangat membantu.');
  say(DEMO_CHAT_GROUP, EKO, 2 * HOUR, '', { media: [DEMO_CHAT_VOICE] });
  say(DEMO_CHAT_GROUP, CITRA, 100 * MIN, 'Speakernya berbunyi seperti ini.', {
    media: [DEMO_CHAT_VIDEO],
  });
  say(DEMO_CHAT_GROUP, EKO, 95 * MIN, '', { media: [DEMO_CHAT_FILE], forwarded: true });

  say(direct3, DEWI, 28 * HOUR, 'Kiriman LCD untuk Sorong berangkat besok pagi.', {
    task: { assigneeId: DEWI, createdBy: DEMO_CHAT_ME, dueDay: null, doneAt: null },
  });
  say(direct3, DEMO_CHAT_ME, 27 * HOUR, 'Baik, terima kasih.');
  say(direct3, DEWI, 27 * HOUR - 20 * MIN, 'Ini kirimannya.', { card: DEMO_CHAT_CARDS.transfer });
  say(direct3, DEWI, 27 * HOUR - 25 * MIN, 'Pelanggan Manokwari ini menunggu barang yang sama.', {
    forwarded: true,
    card: DEMO_CHAT_CARDS.customerElsewhere,
  });
  say(direct3, DEWI, 27 * HOUR - 30 * MIN, 'Tagihannya sudah masuk ke Pak Joseph.', {
    card: DEMO_CHAT_CARDS.bill,
  });
  say(direct3, DEWI, 27 * HOUR - 32 * MIN, '', { media: [DEMO_CHAT_SHEET] });
  say(direct3, DEWI, 27 * HOUR - 34 * MIN, 'Kirimannya dijemput di sini.', {
    location: DEMO_CHAT_PLACE,
  });
  say(direct3, DEWI, 26 * HOUR, '', { card: DEMO_CHAT_CARDS.item });

  say(direct2, JOSEPH, 5 * HOUR, 'Budi, servisan iPhone 13 milik Pak Yance tolong didahulukan.', {
    task: {
      assigneeId: DEMO_CHAT_ME,
      createdBy: JOSEPH,
      dueDay: storeDayOf(now - 24 * HOUR),
      doneAt: null,
    },
  });
  say(direct2, DEMO_CHAT_ME, 5 * HOUR - 4 * MIN, 'Siap, Pak. Hari ini selesai.');
  const seenOfJoseph = say(
    direct2,
    JOSEPH,
    30 * MIN,
    'Terima kasih. Kabari saya setelah diserahkan.',
  );
  say(direct2, JOSEPH, 28 * MIN, 'Yang ini masih menunggu sparepart dari Anda.', {
    card: DEMO_CHAT_CARDS.elsewhere,
  });

  const asked = say(DEMO_CHAT_STORE, ANI, 30 * HOUR, 'LCD iPhone 11 masih ada?');
  say(
    DEMO_CHAT_STORE,
    DEMO_CHAT_ME,
    30 * HOUR - 2 * MIN,
    'Masih dua. Satu sudah dipesan pelanggan.',
    {
      reactions: [
        { userId: ANI, emoji: '👍' },
        { userId: FITRI, emoji: '👍' },
        { userId: CITRA, emoji: '🙏' },
      ],
      replyTo: asked.id,
    },
  );
  say(DEMO_CHAT_STORE, FITRI, 29 * HOUR, 'Pesan ini salah kirim', {
    body: '',
    deletedAt: now - 29 * HOUR + MIN,
  });
  const opening = say(
    DEMO_CHAT_STORE,
    JOSEPH,
    5 * HOUR,
    'Mulai Senin toko buka pukul 08.00. Mohon datang 15 menit lebih awal.',
    { announcement: true, acks: [ANI] },
  );
  say(
    DEMO_CHAT_STORE,
    DEMO_CHAT_ME,
    4 * HOUR,
    'Stok opname hari Sabtu pukul 18.00. Semua teknisi ikut.',
    { announcement: true, acks: [ANI, FITRI] },
  );
  say(DEMO_CHAT_STORE, ANI, 2 * HOUR, 'Pelanggan servisan SRV-0412 menanyakan kapan selesai.', {
    task: { assigneeId: DEMO_CHAT_ME, createdBy: ANI, dueDay: storeDayOf(now), doneAt: null },
  });
  say(
    DEMO_CHAT_STORE,
    DEMO_CHAT_ME,
    2 * HOUR - 3 * MIN,
    'Sedang saya kerjakan, selesai pukul 16.00.',
    {
      editedAt: now - 2 * HOUR + 5 * MIN,
    },
  );
  say(DEMO_CHAT_STORE, ANI, 60 * MIN, 'Pelanggan ini minta dikabari kalau LCD sudah datang.', {
    card: DEMO_CHAT_CARDS.customer,
  });
  say(DEMO_CHAT_STORE, FITRI, 55 * MIN, 'Mohon cetak ulang notanya.', {
    card: DEMO_CHAT_CARDS.sale,
  });
  const customer = say(
    DEMO_CHAT_STORE,
    ANI,
    50 * MIN,
    'Baterai A12 dibeli di mana? Nomor Pak Yance 0812-3456-7890.',
  );
  const seenInStore = say(
    DEMO_CHAT_STORE,
    DEMO_CHAT_ME,
    46 * MIN,
    'Di https://www.sumberjaya.example/katalog/baterai/a12-original, Rp 85.000 sebuah.',
  );
  say(
    DEMO_CHAT_STORE,
    FITRI,
    40 * MIN,
    'Baterai Samsung A12 habis. @Budi Santoso tolong masuk daftar belanja.',
    { mentions: [DEMO_CHAT_ME] },
  );
  say(DEMO_CHAT_STORE, ANI, 12 * MIN, 'Sudah saya catat di Belanja.');

  say(DEMO_CHAT_DIRECT, ANI, 25 * MIN, 'Mas, yang ini mohon didahulukan.', {
    card: DEMO_CHAT_CARDS.ticket,
  });
  say(DEMO_CHAT_DIRECT, ANI, 20 * MIN, 'Mas, pelanggan sudah datang untuk mengambil iPhone 13.');
  const mine = say(
    DEMO_CHAT_DIRECT,
    DEMO_CHAT_ME,
    18 * MIN,
    'Lima menit lagi, sedang saya pasang kembali.',
  );
  say(DEMO_CHAT_DIRECT, DEMO_CHAT_ME, 6 * MIN, 'Sudah selesai, silakan diserahkan.');
  say(DEMO_CHAT_DIRECT, ANI, 2 * MIN, 'Baik, terima kasih. Pelanggan membayar dengan QRIS.');

  const member = (userId: string, admin: boolean, readSeq: number) => ({
    userId,
    admin,
    readSeq,
    startSeq: 0,
    active: true,
  });
  const pin = (message: ChatMessage): ChatPin => ({
    seq: message.seq,
    message: {
      id: message.id,
      authorId: message.authorId,
      body: message.body,
      photos: 0,
      voice: false,
      video: false,
      file: null,
      card: message.card,
      location: false,
      deleted: false,
    },
  });
  const conversation = (
    conversationId: string,
    kind: ChatConversation['kind'],
    members: ChatConversation['members'],
    more: Partial<ChatConversation> = {},
  ): ChatConversation => {
    const held = messages.get(conversationId) ?? [];
    return {
      id: conversationId,
      kind,
      storeId: null,
      title: null,
      createdAt: now - 60 * HOUR,
      members,
      lastSeq: held[held.length - 1]?.seq ?? 0,
      unread: 0,
      muted: false,
      mentioned: 0,
      marked: false,
      pins: [],
      ...more,
    };
  };
  const conversations = [
    conversation(
      DEMO_CHAT_STORE,
      'store',
      [
        member(DEMO_CHAT_ME, false, seenInStore.seq),
        member(ANI, false, seq),
        member(FITRI, false, seq),
        member(JOSEPH, false, opening.seq),
      ],
      {
        storeId: SORONG,
        unread: 2,
        mentioned: 1,
        top: true,
        // As many as a chat keeps: one more asks to take the oldest's place.
        pins: [pin(customer), pin(opening), pin(asked)],
      },
    ),
    conversation(DEMO_CHAT_DIRECT, 'direct', [
      member(DEMO_CHAT_ME, false, seq),
      member(ANI, false, mine.seq),
    ]),
    conversation(
      DEMO_CHAT_GROUP,
      'group',
      [member(CITRA, true, seq), member(DEMO_CHAT_ME, true, seq), member(EKO, false, seq)],
      { title: 'Teknisi Papua Barat', pins: [pin(jumper)] },
    ),
    conversation(
      direct2,
      'direct',
      [member(DEMO_CHAT_ME, false, seenOfJoseph.seq), member(JOSEPH, false, seq)],
      {
        unread: 1,
      },
    ),
    conversation(direct3, 'direct', [member(DEMO_CHAT_ME, false, seq), member(DEWI, false, 0)], {
      marked: true,
    }),
    conversation(DEMO_CHAT_LEFT, 'direct', [
      member(DEMO_CHAT_ME, false, seq),
      { ...member(GITA, false, 0), active: false },
    ]),
  ];

  let state: ChatState = {
    ...base,
    cursor: seq,
    conversations: new Map(conversations.map((one) => [one.id, one])),
    messages,
    loaded: new Map(conversations.map((one) => [one.id, { from: 1, hasOlder: false }])),
    drafts: new Map([[direct2, 'Laporan minggu ini saya kirim besok pagi.']]),
    tasks: [...messages.values()].flat().flatMap((message) =>
      message.task === null ||
      (message.task.assigneeId !== DEMO_CHAT_ME && message.task.createdBy !== DEMO_CHAT_ME)
        ? []
        : [
            {
              ...message.task,
              messageId: message.id,
              conversationId: message.conversationId,
              text: message.body,
              createdAt: message.sentAt,
            },
          ],
    ),
  };
  // One message the server turned down, and one still waiting for a connection.
  state = withChange(state, {
    changeId: id(901),
    type: 'message.send',
    messageId: id(1901),
    conversationId: DEMO_CHAT_GROUP,
    body: 'Fotonya menyusul.',
    media: [],
    card: null,
    location: null,
    mentions: [],
    announcement: false,
    forwardOf: null,
    replyTo: id(1999),
    sentAt: now - 90 * MIN,
  });
  state = {
    ...state,
    outbox: state.outbox.map((pending) => ({ ...pending, refused: 'notFound' as const })),
  };
  // And a rewrite of their own message that came too late.
  state = {
    ...state,
    outbox: [
      ...state.outbox,
      {
        change: {
          changeId: id(903),
          type: 'message.edit',
          messageId: mine.id,
          body: 'Sepuluh menit lagi, sedang saya pasang kembali.',
          writtenAt: now - MIN,
        },
        refused: 'editWindowClosed',
        title: null,
      },
    ],
  };
  return withChange(state, {
    changeId: id(902),
    type: 'message.send',
    messageId: id(1902),
    conversationId: DEMO_CHAT_DIRECT,
    body: 'Notanya saya cetak sekarang.',
    media: [],
    card: null,
    location: null,
    mentions: [],
    announcement: false,
    forwardOf: null,
    replyTo: null,
    sentAt: now - MIN,
  });
}

/** A controller over a state that only this screen changes. */
/** A one-to-one chat the demo's person is not in, as an owner reads it: one message deleted, one edited. */
export function demoOverseen(now: number): {
  readonly conversation: ChatOverseenConversation;
  readonly messages: readonly ChatOverseenMessage[];
} {
  const conversationId = directConversationId(ANI, CITRA);
  const say = (
    n: number,
    authorId: string,
    ago: number,
    body: string,
    more: Partial<ChatOverseenMessage> = {},
  ): ChatOverseenMessage => ({
    id: id(5000 + n),
    conversationId,
    seq: n,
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
    sentAt: now - ago,
    receivedAt: now - ago,
    editedAt: null,
    deletedAt: null,
    versions: [],
    ...more,
  });
  const messages = [
    say(1, CITRA, 3 * HOUR, 'Ani, LCD Redmi Note 12 di Sorong masih ada? WA saya 0813-4455-6677.'),
    say(2, ANI, 3 * HOUR - 4 * MIN, 'Masih 2. Harga dari supplier 310 ribu.', {
      editedAt: now - 3 * HOUR + 6 * MIN,
      versions: [
        { body: 'Masih 2. Harga dari supplier 280 ribu.', replacedAt: now - 3 * HOUR + 6 * MIN },
      ],
    }),
    say(3, CITRA, 2 * HOUR, 'Satu saya bawa dulu tanpa dicatat, besok saya ganti.', {
      deletedAt: now - 2 * HOUR + 9 * MIN,
    }),
    say(4, ANI, 2 * HOUR - 12 * MIN, 'Tolong buat Kiriman saja, supaya stoknya cocok.'),
  ];
  return {
    conversation: {
      id: conversationId,
      kind: 'direct',
      storeId: null,
      title: null,
      memberIds: [ANI, CITRA],
      lastAt: messages[messages.length - 1]!.sentAt,
      messages: messages.length,
      deleted: 1,
    },
    messages,
  };
}

export function createDemoChatController(
  initial: ChatState,
  now: () => number,
  /** What becomes of what the person did: it waits for a connection, unless told otherwise. */
  take: (state: ChatState, change: ChatChange) => ChatState = withChange,
): ChatController {
  let state = initial;
  let n = 5000;
  const listeners = new Set<() => void>();
  const next = (): string => {
    n += 1;
    return id(n);
  };
  const set = (to: ChatState): void => {
    state = to;
    for (const listener of listeners) listener();
  };
  /** A conversation as an owner reads it, oldest first. */
  const overseen = (conversationId: string): readonly ChatOverseenMessage[] => {
    const apart = demoOverseen(now());
    return conversationId === apart.conversation.id
      ? apart.messages
      : (state.messages.get(conversationId) ?? []).map((message) => ({
          ...message,
          // What a deleted message said stays with the server; the demo stands in for it.
          body: message.deletedAt === null ? message.body : 'Uang kas saya pinjam dulu, ya.',
          versions: [],
        }));
  };
  return {
    fetched: () => true,
    state: () => state,
    shared: () => false,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: () => Promise.resolve(),
    sync: () => Promise.resolve('offline'),
    peopleChanged: () => undefined,
    openDirect(peerId) {
      const conversationId = directConversationId(state.userId, peerId);
      if (!state.conversations.has(conversationId)) {
        set(take(state, { changeId: next(), type: 'direct.open', peerId }));
      }
      return conversationId;
    },
    createGroup(title, memberIds) {
      const conversationId = next();
      set(
        take(state, {
          changeId: next(),
          type: 'group.create',
          conversationId,
          title: title.trim(),
          memberIds: [...memberIds],
        }),
      );
      return conversationId;
    },
    renameGroup: () => undefined,
    addMembers: () => undefined,
    removeMember: () => undefined,
    setAdmin(conversationId, userId, admin) {
      set(take(state, { changeId: next(), type: 'members.admin', conversationId, userId, admin }));
    },
    send(conversationId, body, replyTo = null, media = [], card = null, more = {}) {
      const messageId = more.messageId ?? next();
      set(opensOf(state, [conversationId], next).reduce(take, state));
      set(
        take(state, {
          changeId: next(),
          type: 'message.send',
          messageId,
          conversationId,
          body,
          media: [...media],
          card,
          location: more.location ?? null,
          replyTo,
          mentions: [...(more.mentions ?? [])],
          announcement: more.announcement ?? false,
          forwardOf: null,
          sentAt: now(),
        }),
      );
      return messageId;
    },
    forward(messageIds, conversationIds) {
      const changes = forwardsOf(state, messageIds, conversationIds, next, now());
      if (changes.length > 0) {
        set([...opensOf(state, conversationIds, next), ...changes].reduce(take, state));
      }
      return changes.map((change) => change.messageId);
    },
    pin: (messageId, pinned) =>
      set(take(state, { changeId: next(), type: 'message.pin', messageId, pinned })),
    star(messageIds, starred) {
      const changes = messageIds.map((messageId): ChatChange => ({
        changeId: next(),
        type: 'message.star',
        messageId,
        starred,
      }));
      set(changes.reduce(take, state));
    },
    keepTop: (conversationId, top) =>
      set(take(state, { changeId: next(), type: 'top', conversationId, top })),
    removeAll(messageIds) {
      const changes = messageIds.map((messageId): ChatChange => ({
        changeId: next(),
        type: 'message.delete',
        messageId,
      }));
      set(changes.reduce(take, state));
    },
    findDay: (conversationId, day) =>
      Promise.resolve({
        ok: true,
        value: { message: heldDay(state, conversationId, storeDayStart(day)) ?? null },
      }),
    markUnread: (conversationId, marked) =>
      set(take(state, { changeId: next(), type: 'unread', conversationId, marked })),
    setActive: () => undefined,
    typing: () => undefined,
    // Ani is here, someone writes in the group, and the others were here a while ago.
    watchPresence(conversationId, listener) {
      const conversation = state.conversations.get(conversationId);
      const online = conversationId === DEMO_CHAT_DIRECT;
      const presence: ChatPresence = {
        typing: conversationId === DEMO_CHAT_GROUP ? [CITRA] : [],
        peer:
          conversation?.kind === 'direct' && conversationId !== DEMO_CHAT_LEFT
            ? { online, seenAt: now() - (online ? 0 : 3 * HOUR) }
            : null,
        rooms: [],
        mark: 'demo',
      };
      let open = true;
      void Promise.resolve().then(() => {
        if (open) listener(presence);
      });
      return () => {
        open = false;
      };
    },
    watchTyping(listener) {
      let open = true;
      void Promise.resolve().then(() => {
        if (open && state.conversations.has(DEMO_CHAT_GROUP)) {
          listener(new Map([[DEMO_CHAT_GROUP, [CITRA]]]));
        }
      });
      return () => {
        open = false;
      };
    },
    setDraft: (conversationId, text, staged) => {
      state = withDraft(state, conversationId, text, staged, now());
      for (const listener of listeners) listener();
    },
    stage(conversationId, change) {
      set(withStaged(state, conversationId, change, now()));
    },
    filesGone: (conversationId) => stagedIn(state, conversationId, now()).filesGone,
    edit: (messageId, body) =>
      set(take(state, { changeId: next(), type: 'message.edit', messageId, body })),
    remove: (messageId) =>
      set(take(state, { changeId: next(), type: 'message.delete', messageId })),
    mute: (conversationId, muted) =>
      set(take(state, { changeId: next(), type: 'mute', conversationId, muted })),
    ack: (messageId) => set(take(state, { changeId: next(), type: 'message.ack', messageId })),
    setTask: (messageId, assigneeId, dueDay) =>
      set(take(state, { changeId: next(), type: 'task.set', messageId, assigneeId, dueDay })),
    doneTask: (messageId, done) =>
      set(take(state, { changeId: next(), type: 'task.done', messageId, done })),
    removeTask: (messageId) =>
      set(take(state, { changeId: next(), type: 'task.remove', messageId })),
    react: (messageId, emoji) =>
      set(take(state, { changeId: next(), type: 'message.react', messageId, emoji })),
    markRead(conversationId) {
      const conversation = state.conversations.get(conversationId);
      const marked = conversationsOf(state).get(conversationId)?.marked === true;
      if (conversation === undefined || (conversation.unread === 0 && !marked)) return;
      const conversations = new Map(state.conversations);
      conversations.set(conversationId, {
        ...conversation,
        unread: 0,
        mentioned: 0,
        marked: false,
      });
      const outbox = state.outbox.filter(
        ({ change }) => change.type !== 'unread' || change.conversationId !== conversationId,
      );
      set({ ...state, conversations, outbox });
    },
    retry: (changeId) => set(withRetry(state, changeId)),
    discard: (changeId) => set(withoutPending(state, changeId)),
    rememberSearch: (text) => set(withSearch(state, text)),
    forgetSearches: () => set(withoutSearches(state)),
    loadOlder: () => Promise.resolve('none'),
    // The demo holds every message it has, so its own search is the whole search.
    search: (ask) =>
      Promise.resolve({
        ok: true,
        value: { messages: [...heldFinds(state, ask)], hasMore: false },
      }),
    versions: () =>
      Promise.resolve({
        ok: true,
        value: {
          versions: [{ body: 'Sedang saya kerjakan, selesai pukul 15.00.', replacedAt: now() }],
        },
      }),
    // The demo's person looks over the chats as an owner would: their own, and one they are not in.
    oversee: () => {
      const apart = demoOverseen(now());
      const held = [...state.conversations.values()].flatMap((conversation) => {
        const said = (state.messages.get(conversation.id) ?? []).filter(
          (message) => message.event === null,
        );
        const last = said[said.length - 1];
        if (last === undefined) return [];
        return [
          {
            id: conversation.id,
            kind: conversation.kind,
            storeId: conversation.storeId,
            title: conversation.title,
            memberIds: conversation.members.map((member) => member.userId),
            lastAt: last.sentAt,
            messages: said.length,
            deleted: said.filter((message) => message.deletedAt !== null).length,
          },
        ];
      });
      return Promise.resolve({
        ok: true,
        value: {
          conversations: [apart.conversation, ...held].sort(
            (a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0),
          ),
        },
      });
    },
    overseeHistory: (conversationId) =>
      Promise.resolve({
        ok: true,
        value: { messages: [...overseen(conversationId)].reverse(), hasMore: false },
      }),
    overseeSearch: ({ text = '', deleted = false }) => {
      const words = normalizeText(text)
        .split(' ')
        .filter((word) => word !== '');
      const says = (message: ChatOverseenMessage, word: string): boolean =>
        [message.body, ...message.versions.map((version) => version.body)].some((body) =>
          normalizeText(body).includes(word),
        );
      const messages = [demoOverseen(now()).conversation.id, ...state.conversations.keys()]
        .flatMap(overseen)
        .filter(
          (message) =>
            message.event === null &&
            (!deleted || message.deletedAt !== null) &&
            words.every((word) => says(message, word)),
        )
        .sort((a, b) => b.sentAt - a.sentAt);
      return Promise.resolve({ ok: true, value: { messages, hasMore: false } });
    },
  };
}
