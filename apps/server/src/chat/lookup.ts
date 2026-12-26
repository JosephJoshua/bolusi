// Reading Chat for a question (Tanya AI's tools, ai/chat-tools.ts): the conversations a person may
// read as Chat itself allows, their own and, for an owner, everyone's; and the messages in them.
// Nothing here writes, marks a message read, or shows a deleted one.
import type { TenantDb } from '@bolusi/db-server';
import type { ChatAttachment, ChatCard, ChatKind, ChatSearchKind, ChatTask } from '@bolusi/schemas';
import { sql, type SqlBool, type Expression } from 'kysely';

import {
  hasWord,
  hasWordExactly,
  matchLoosely,
  MESSAGE_COLUMNS,
  overseenIds,
  overseerScope,
  ownConversations,
  partsOf,
  showsWord,
  storesOf,
  wireMessage,
  type ChatReader,
} from './service.js';

/** A conversation the person may read. */
export interface ReachedChat {
  readonly id: string;
  readonly kind: ChatKind;
  /** A store's name, a group's, or the people of a one-to-one: the other one, or both. */
  readonly name: string;
  /** Whether the person is in it; false when they read it only as an owner. */
  readonly own: boolean;
}

/** Every conversation the person may read now. */
export async function chatsInReach(
  db: TenantDb,
  actor: ChatReader,
): Promise<Map<string, ReachedChat>> {
  const own = await ownConversations(db, actor.userId, await storesOf(db, actor.userId));
  const scope = await overseerScope(db, actor);
  const overseen = scope === null ? new Set<string>() : await overseenIds(db, scope);
  const ids = [...new Set([...own.keys(), ...overseen])];
  if (ids.length === 0) return new Map();
  const rows = await db
    .selectFrom('chatConversations as c')
    .leftJoin('stores as s', 's.id', 'c.storeId')
    .select(['c.id', 'c.kind', 'c.title', 's.name as storeName'])
    .where('c.id', 'in', ids)
    .execute();
  const people = await db
    .selectFrom('chatMembers as m')
    .innerJoin('chatConversations as c', 'c.id', 'm.conversationId')
    .innerJoin('users as u', 'u.id', 'm.userId')
    .select(['m.conversationId', 'm.userId', 'u.name'])
    .where('m.conversationId', 'in', ids)
    .where('c.kind', '=', 'direct')
    .orderBy('m.joinedAt')
    .orderBy('m.userId')
    .execute();
  return new Map(
    rows.map((row) => {
      const mine = own.has(row.id);
      const names = people
        .filter((one) => one.conversationId === row.id && !(mine && one.userId === actor.userId))
        .map((one) => one.name);
      const name =
        row.kind === 'store'
          ? row.storeName
          : row.kind === 'group'
            ? row.title
            : names.join(' dan ');
      return [row.id, { id: row.id, kind: row.kind as ChatKind, name: name ?? '', own: mine }];
    }),
  );
}

/**
 * Whether the person may still read all of this: every conversation, and no message its writer has
 * deleted since, unless they read deleted ones as an owner.
 */
export async function stillReadable(
  db: TenantDb,
  actor: ChatReader,
  { chats, messages }: { readonly chats: readonly string[]; readonly messages: readonly string[] },
): Promise<boolean> {
  if (chats.length === 0) return true;
  const own = await ownConversations(db, actor.userId, await storesOf(db, actor.userId));
  const scope = await overseerScope(db, actor);
  const overseen = scope === null ? new Set<string>() : await overseenIds(db, scope, chats);
  if (!chats.every((id) => own.has(id) || overseen.has(id))) return false;
  if (messages.length === 0) return true;
  const deleted = await db
    .selectFrom('chatMessages')
    .select('conversationId')
    .distinct()
    .where(sql<boolean>`id = ANY(${messages}::uuid[])`)
    .where('deletedAt', 'is not', null)
    .execute();
  return deleted.every((row) => overseen.has(row.conversationId));
}

export interface FoundMessage {
  readonly id: string;
  readonly conversationId: string;
  /** Its place among the business's messages. */
  readonly seq: number;
  readonly authorId: string;
  readonly sender: string;
  readonly at: number;
  readonly text: string;
  /** What its photos show, as AI described them (ai/chat-photos.ts). */
  readonly photos: readonly string[];
  readonly media: readonly ChatAttachment[];
  readonly card: ChatCard | null;
  /** It says where its writer was; the place itself is not read here. */
  readonly place: boolean;
  readonly task: ChatTask | null;
  readonly announcement: boolean;
}

export interface MessageSearch {
  /** Of the conversations the person may read, the ones looked in. */
  readonly chats: readonly string[];
  /** Ways to say the same: a message fits when it has every word of any of them. */
  readonly searches: readonly (readonly string[])[];
  readonly authors?: readonly string[] | undefined;
  readonly during?: { readonly fromMs: number; readonly beforeMs: number } | undefined;
  readonly carries?: readonly ChatSearchKind[] | undefined;
  /** Only what this person has not read. */
  readonly unreadBy?: string | undefined;
  /** Only messages that give a task. */
  readonly tasks?: 'open' | 'done' | undefined;
  readonly assignees?: readonly string[] | undefined;
  readonly givers?: readonly string[] | undefined;
  /** Only what stands before this place, or after it. */
  readonly before?: number | undefined;
  readonly after?: number | undefined;
}

/** Joins conditions of which `how` many must hold. */
const joined = (parts: readonly Expression<SqlBool>[], how: 'AND' | 'OR') =>
  sql<boolean>`(${sql.join([...parts], how === 'AND' ? sql` AND ` : sql` OR `)})`;

/** In the message itself, or in what its photos show. */
const written = (word: string) => joined([hasWordExactly(word), showsWord(word)], 'OR');
const alike = (word: string) => joined([hasWord(word), showsWord(word)], 'OR');

/** Holds every word of any of the searches. */
const anyOf = (searches: MessageSearch['searches'], has: typeof written) =>
  joined(
    searches.map((words) => joined(words.map(has), 'AND')),
    'OR',
  );

function matching(db: TenantDb, ask: MessageSearch, has: typeof written) {
  let query = db
    .selectFrom('chatMessages as m')
    .where('m.conversationId', 'in', ask.chats)
    .where('m.deletedAt', 'is', null)
    .where('m.event', 'is', null);
  if (ask.searches.length > 0) query = query.where(anyOf(ask.searches, has));
  if (ask.authors !== undefined) query = query.where('m.authorId', 'in', ask.authors);
  if (ask.during !== undefined) {
    query = query
      .where('m.sentAt', '>=', String(ask.during.fromMs))
      .where('m.sentAt', '<', String(ask.during.beforeMs));
  }
  if (ask.before !== undefined) query = query.where('m.seq', '<', String(ask.before));
  if (ask.after !== undefined) query = query.where('m.seq', '>', String(ask.after));
  const { carries, unreadBy, tasks, assignees, givers } = ask;
  if (carries !== undefined && carries.length > 0) {
    const media = carries.filter((kind) => kind !== 'card');
    query = query.where((eb) =>
      eb.or([
        ...(carries.includes('card') ? [eb('m.cardKind', 'is not', null)] : []),
        ...(media.length === 0
          ? []
          : [
              eb.exists(
                eb
                  .selectFrom('chatMessageMedia as a')
                  .select('a.mediaId')
                  .whereRef('a.messageId', '=', 'm.id')
                  .where('a.kind', 'in', media),
              ),
            ]),
      ]),
    );
  }
  if (unreadBy !== undefined) {
    query = query
      .where('m.authorId', '<>', unreadBy)
      .where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom('chatReads as r')
              .select('r.readSeq')
              .whereRef('r.conversationId', '=', 'm.conversationId')
              .where('r.userId', '=', unreadBy)
              .whereRef('r.readSeq', '>=', 'm.seq'),
          ),
        ),
      );
  }
  if (tasks !== undefined) {
    query = query.where((eb) => {
      let given = eb
        .selectFrom('chatTasks as t')
        .select('t.messageId')
        .whereRef('t.messageId', '=', 'm.id')
        .where('t.doneAt', tasks === 'open' ? 'is' : 'is not', null);
      if (assignees !== undefined) given = given.where('t.assigneeId', 'in', assignees);
      if (givers !== undefined) given = given.where('t.createdBy', 'in', givers);
      return eb.exists(given);
    });
  }
  return query;
}

/** With fewer finds than this as written, words with a slip in them are looked for too. */
const FEW = 5;
/** A search running longer is given up. */
const SEARCH_MS = 5_000;
/** PostgreSQL's code for a statement stopped by its time limit. */
const TIMED_OUT = '57014';

/** The search took too long: fewer words, days or one chat would do. */
export class SearchTooLong extends Error {}

/** Runs a read that may take long; past its time only the read is undone, not the transaction. */
export async function inTime<T>(db: TenantDb, read: () => Promise<T>): Promise<T> {
  const { before } = await sql<{
    before: string;
  }>`SELECT current_setting('statement_timeout') AS before`
    .execute(db)
    .then(({ rows }) => rows[0]!);
  await sql`SAVEPOINT chat_search`.execute(db);
  await sql`SELECT set_config('statement_timeout', ${String(SEARCH_MS)}, true)`.execute(db);
  try {
    const value = await read();
    await sql`SELECT set_config('statement_timeout', ${before}, true)`.execute(db);
    await sql`RELEASE SAVEPOINT chat_search`.execute(db);
    return value;
  } catch (error) {
    await sql`ROLLBACK TO SAVEPOINT chat_search`.execute(db);
    if ((error as { code?: unknown }).code === TIMED_OUT) throw new SearchTooLong();
    throw error;
  }
}

/**
 * The messages that fit and how many there are in all. Where few hold the words as written, those
 * with a slip in them follow.
 */
export async function findMessages(
  db: TenantDb,
  ask: MessageSearch,
  limit: number,
  order: 'newest' | 'oldest' = 'newest',
): Promise<{ readonly rows: readonly FoundMessage[]; readonly found: number }> {
  if (ask.chats.length === 0) return { rows: [], found: 0 };
  const page = (loosely: boolean) => {
    let query = matching(db, ask, loosely ? alike : written)
      .innerJoin('users as u', 'u.id', 'm.authorId')
      .select(MESSAGE_COLUMNS.map((column) => `m.${column}` as const))
      .select(['u.name as sender', sql<string>`count(*) OVER ()`.as('found')]);
    if (loosely) query = query.orderBy(anyOf(ask.searches, written), 'desc');
    return query
      .orderBy('m.seq', order === 'oldest' ? 'asc' : 'desc')
      .limit(limit)
      .execute();
  };
  const rows = await inTime(db, async () => {
    const asWritten = await page(false);
    if (ask.searches.length === 0 || asWritten.length >= Math.min(FEW, limit)) return asWritten;
    await matchLoosely(db);
    return page(true);
  });
  const parts = await partsOf(db, rows);
  const photos = await photosOf(
    db,
    rows.map((row) => row.id),
  );
  return {
    rows: rows.map((row) => {
      const message = wireMessage(row, parts);
      return {
        id: message.id,
        conversationId: message.conversationId,
        seq: message.seq,
        authorId: message.authorId,
        sender: row.sender,
        at: message.sentAt,
        text: message.body,
        photos: photos.get(message.id) ?? [],
        media: message.media,
        card: message.card,
        place: message.location !== null,
        task: message.task,
        announcement: message.announcement,
      };
    }),
    found: Number(rows[0]?.found ?? 0),
  };
}

/** What the photos of these messages show, in the order they were sent. */
async function photosOf(
  db: TenantDb,
  messages: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  const shown = new Map<string, string[]>();
  if (messages.length === 0) return shown;
  const rows = await db
    .selectFrom('chatMessageMedia as a')
    .innerJoin('chatPhotoTexts as p', (join) =>
      join.onRef('p.mediaId', '=', 'a.mediaId').onRef('p.deviceId', '=', 'a.deviceId'),
    )
    .select(['a.messageId', 'p.text'])
    .where('a.messageId', 'in', messages)
    .where('p.text', '<>', '')
    .orderBy('a.position')
    .execute();
  for (const row of rows) {
    shown.set(row.messageId, [...(shown.get(row.messageId) ?? []), row.text]);
  }
  return shown;
}

/** Everyone of the business by name, those who left too: they wrote messages. */
export async function chatWriters(
  db: TenantDb,
): Promise<readonly { readonly id: string; readonly name: string }[]> {
  return db
    .selectFrom('users')
    .select(['id', 'name'])
    .where('isSystem', '=', false)
    .orderBy('name')
    .orderBy('id')
    .execute();
}
