// What a phone's notification says of a message, and the number on its icon (product-scope.md,
// "Internal chat"). Only `push/fanout.ts` asks, for a phone that is one person's own.
import type { TenantDb } from '@bolusi/db-server';
import type { Locale, TranslationKey } from '@bolusi/i18n';
import type { ChatCardKind } from '@bolusi/schemas';

import { serverWords } from '../words.js';
import {
  cardsOf,
  CONVERSATION_COLUMNS,
  conversationRow,
  mediaOf,
  locationOf,
  MESSAGE_COLUMNS,
  ownConversations,
  presentIn,
  storesOf,
  wireConversations,
  type ChatPushAbout,
  type ConversationRow,
} from './service.js';

/** How much of a message a notification shows. */
export const NOTICE_WORDS_MAX = 180;
const NOTICE_TITLE_MAX = 80;

/** A message that can be told of: it is there and not deleted. */
export interface ChatNews {
  readonly conversation: ConversationRow;
  readonly seq: number;
  /** Those of `userIds` who are in its conversation now. */
  present(userIds: readonly string[]): Promise<ReadonlySet<string>>;
  /** Its title and words in a language. */
  words(
    about: ChatPushAbout | 'task' | 'added',
    locale: Locale,
  ): Promise<{ readonly title: string; readonly body: string }>;
}

/** The message as it stands now, or null when it is gone. */
export async function chatNews(db: TenantDb, messageId: string): Promise<ChatNews | null> {
  const row = await db
    .selectFrom('chatMessages')
    .select(MESSAGE_COLUMNS)
    .where('id', '=', messageId)
    .where('deletedAt', 'is', null)
    .executeTakeFirst();
  if (row === undefined) return null;
  const found = await db
    .selectFrom('chatConversations')
    .select(CONVERSATION_COLUMNS)
    .where('id', '=', row.conversationId)
    .executeTakeFirst();
  if (found === undefined) return null;
  const conversation = conversationRow(found);
  return {
    conversation,
    seq: Number(row.seq),
    present: async (userIds) => new Set(await presentIn(db, conversation, [...userIds])),
    async words(about, locale) {
      const say = (key: TranslationKey, values: Record<string, unknown> = {}): string =>
        serverWords().t(key, { lng: locale, ...values });
      const chat = await chatName(db, conversation);
      if (about === 'added') {
        return {
          title: cut(say('push.chat.own.added', { chat: chat ?? '' }), NOTICE_TITLE_MAX),
          body: say('push.chat.addedBody'),
        };
      }
      const from = await nameOf(db, row.authorId);
      const title =
        about === 'task'
          ? say('push.chat.taskTitle')
          : chat === null
            ? from
            : say(TITLES[about], { from, chat });
      const [media, cards] = await Promise.all([mediaOf(db, [row]), cardsOf(db, [row])]);
      const sent = media.get(row.id) ?? [];
      const card = cards.get(row.id);
      const file = sent.find((item) => item.kind === 'file');
      const photos = sent.filter((item) => item.kind === 'image').length;
      const text = row.body.replace(/\s+/g, ' ').trim();
      let body = text;
      if (sent.some((item) => item.kind === 'audio')) body = say('auth.chat.voice.name');
      else if (text !== '') body = text;
      else if (sent.some((item) => item.kind === 'video')) body = say('auth.chat.video.name');
      else if (file !== undefined) body = file.name;
      // The card's public face: a customer's has no title, so it says "Pelanggan" and no more.
      else if (card !== undefined) body = `${say(CARD_NAMES[card.kind])} ${card.title}`.trim();
      else if (locationOf(row) !== null) body = say('auth.chat.location.name');
      else if (photos > 0) {
        body =
          photos === 1
            ? say('auth.chat.photo.one')
            : say('auth.chat.photo.many', { count: photos });
      }
      // Nothing it can name (a card whose record is gone): the words that tell nothing.
      if (body === '') body = say('push.chat.body');
      return { title: cut(title, NOTICE_TITLE_MAX), body: cut(body, NOTICE_WORDS_MAX) };
    },
  };
}

const TITLES = {
  message: 'push.chat.own.title',
  named: 'push.chat.own.named',
  announcement: 'push.chat.own.announced',
} as const satisfies Record<ChatPushAbout, TranslationKey>;

const CARD_NAMES = {
  'repair.ticket': 'auth.chat.card.ticket',
  'inventory.item': 'auth.chat.card.item',
  'repair.customer': 'auth.chat.card.customer',
  'sales.sale': 'auth.chat.card.sale',
  'purchasing.bill': 'auth.chat.card.bill',
  'inventory.transfer': 'auth.chat.card.transfer',
} as const satisfies Record<ChatCardKind, TranslationKey>;

/** Whole characters only, so an emoji is never cut in half. */
function cut(text: string, max: number): string {
  const all = [...text];
  return all.length <= max
    ? text
    : `${all
        .slice(0, max - 1)
        .join('')
        .trimEnd()}…`;
}

async function nameOf(db: TenantDb, userId: string): Promise<string> {
  const row = await db
    .selectFrom('users')
    .select('name')
    .where('id', '=', userId)
    .executeTakeFirst();
  return row?.name ?? '';
}

/** A group's or store's name; null one to one, which goes by who wrote. */
async function chatName(db: TenantDb, conversation: ConversationRow): Promise<string | null> {
  if (conversation.kind === 'direct') return null;
  if (conversation.storeId === null) return conversation.title ?? '';
  const row = await db
    .selectFrom('stores')
    .select('name')
    .where('id', '=', conversation.storeId)
    .executeTakeFirst();
  return row?.name ?? '';
}

/**
 * The number on the person's icon: what the Chat place counts (device `unreadTotal`). A muted chat
 * counts only the messages that name them, and one marked unread with nothing new in it counts once.
 */
export async function unreadOf(
  db: TenantDb,
  reader: { readonly tenantId: string; readonly userId: string },
): Promise<number> {
  const rows = await ownConversations(db, reader.userId, await storesOf(db, reader.userId));
  const chats = await wireConversations(db, { ...reader, deviceId: null }, [...rows.values()]);
  return chats.reduce(
    (sum, chat) => sum + (chat.muted ? chat.mentioned : chat.unread || (chat.marked ? 1 : 0)),
    0,
  );
}

/** How far this person has read the chat. */
export async function readSeqOf(
  db: TenantDb,
  conversationId: string,
  userId: string,
): Promise<number> {
  const read = await db
    .selectFrom('chatReads')
    .select('readSeq')
    .where('conversationId', '=', conversationId)
    .where('userId', '=', userId)
    .executeTakeFirst();
  return Number(read?.readSeq ?? 0);
}

/**
 * The people whose phone may still show a message that was just deleted: all in its chat, also when
 * more was written since. A muted chat's newest notification is of the message that named them.
 */
export async function shownDeleted(
  db: TenantDb,
  messageId: string,
): Promise<{
  readonly conversationId: string;
  readonly seq: number;
  readonly userIds: readonly string[];
} | null> {
  const row = await db
    .selectFrom('chatMessages')
    .select(['conversationId', 'seq'])
    .where('id', '=', messageId)
    .where('deletedAt', 'is not', null)
    .executeTakeFirst();
  if (row === undefined) return null;
  const found = await db
    .selectFrom('chatConversations')
    .select(CONVERSATION_COLUMNS)
    .where('id', '=', row.conversationId)
    .executeTakeFirstOrThrow();
  return {
    conversationId: row.conversationId,
    seq: Number(row.seq),
    userIds: await presentIn(db, conversationRow(found)),
  };
}
