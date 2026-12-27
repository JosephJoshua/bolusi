// Internal chat on the server (product-scope.md, "Internal chat"): who may read a conversation,
// what a person may change in it, and what changed for them since their cursor.
//
// Every rule is judged here, on the server's own records, for the person the request proved
// (auth/acting-user.ts). A device's cache and outbox only repeat what this file decided.
//   - A store's conversation is read by the people who work at the store now.
//   - A one-to-one or group conversation is read by its members, and by nobody who left it.
//   - Nothing is ever removed: an edit or a delete keeps the earlier text (`chat_message_versions`).
import { foldWord, normalizeText, PLATFORM_PERMISSION } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import {
  chatGroupStep,
  chatMemberStage,
  chatMessageStage,
  chatMessageStep,
  chatTaskStage,
  chatTaskStep,
  containsUnstorableText,
  CHAT_QUOTE_TEXT_MAX,
  mapsUrl,
  documentName,
  type ChatLocation,
  CHAT_LOCATION_WORDS,
  CHAT_FILE_NAME_MAX,
  CHAT_BODY_MAX,
  CHAT_SENT_LATE_MAX_MS,
  CHAT_TASK_DONE_KEPT_MS,
  CHAT_TASK_TEXT_MAX,
  type ChatTask,
  type ChatTaskEntry,
  type ChatTaskStep,
  type ChatGroupStep,
  CHAT_GROUP_MEMBERS_MAX,
  CHAT_OPENING_PAGE,
  CHAT_PAGE_MAX,
  CHAT_PINS_MAX,
  CHAT_REACTIONS,
  CHAT_TOPS_MAX,
  directConversationId,
  storeConversationId,
  zChatAttachment,
  zChatEvent,
  zChatReaction,
  type ChatAttachment,
  CHAT_CARD_KINDS,
  type ChatCard,
  type ChatReaction,
  type ChatCardKind,
  type ChatCardRef,
  type ChatChange,
  type ChatChangeResult,
  type ChatConversation,
  type ChatDayResponse,
  type ChatEvent,
  type ChatHistoryResponse,
  type ChatOverseeResponse,
  type ChatOverseenHistoryResponse,
  type ChatOverseenMessage,
  type ChatOverseeSearchRequest,
  type ChatKind,
  type ChatMessage,
  type ChatPeopleResponse,
  type ChatPin,
  type ChatQuote,
  type ChatRefusal,
  type ChatSearchRequest,
  type ChatSearchResponse,
  type ChatSyncRequest,
  type ChatSyncResponse,
} from '@bolusi/schemas';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { SALES_PERMISSION } from '@bolusi/modules/sales';
import { sql } from 'kysely';

import { hasPermission, storesGranting } from '../auth/permissions.js';

import { uuidv7 } from '../uuidv7.js';
import { inTime } from './in-time.js';

/** The person a chat call is for, as the request proved them. */
export interface ChatActor {
  readonly tenantId: string;
  readonly userId: string;
  /** The device the call came from; null from an owner's browser session. */
  readonly deviceId: string | null;
}

/** The person as far as reading goes. */
export type ChatReader = Pick<ChatActor, 'tenantId' | 'userId'>;

class Refused extends Error {
  constructor(readonly reason: ChatRefusal) {
    super(reason);
  }
}

/** The next number of the tenant's chat counter, held until the transaction ends (0141_chat.ts). */
async function nextSeq(db: TenantDb, tenantId: string): Promise<number> {
  const row = await db
    .insertInto('chatFeeds')
    .values({ tenantId, seq: '1' })
    .onConflict((oc) => oc.column('tenantId').doUpdateSet({ seq: sql`chat_feeds.seq + 1` }))
    .returning('seq')
    .executeTakeFirstOrThrow();
  return Number(row.seq);
}

/**
 * Take the tenant's chat counter for the whole transaction, before it reads or writes anything a
 * change is judged by: writers go one after the other, so none waits on rows another one holds
 * while holding rows of its own, and what a change checked still stands when it writes.
 */
async function lockFeed(db: TenantDb, tenantId: string): Promise<void> {
  await db
    .insertInto('chatFeeds')
    .values({ tenantId, seq: '0' })
    .onConflict((oc) => oc.doNothing())
    .execute();
  await db
    .selectFrom('chatFeeds')
    .select('seq')
    .where('tenantId', '=', tenantId)
    .forUpdate()
    .execute();
}

async function headSeq(db: TenantDb, tenantId: string): Promise<number> {
  const row = await db
    .selectFrom('chatFeeds')
    .select('seq')
    .where('tenantId', '=', tenantId)
    .executeTakeFirst();
  return row === undefined ? 0 : Number(row.seq);
}

/** The people among `userIds` who can be written to: active, and not the system's own user. */
async function activePeople(db: TenantDb, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await db
    .selectFrom('users')
    .select('id')
    .where('id', 'in', [...new Set(userIds)])
    .where('status', '=', 'active')
    .where('isSystem', '=', false)
    .execute();
  return new Set(rows.map((row) => row.id));
}

export async function storesOf(db: TenantDb, userId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('userStores')
    .innerJoin('users', 'users.id', 'userStores.userId')
    .select('userStores.storeId as storeId')
    .where('userStores.userId', '=', userId)
    .where('users.status', '=', 'active')
    .execute();
  return rows.map((row) => row.storeId);
}

export interface ConversationRow {
  readonly id: string;
  readonly kind: ChatKind;
  readonly storeId: string | null;
  readonly title: string | null;
  readonly createdAt: number;
  readonly lastSeq: number;
  readonly changeSeq: number;
}

export const CONVERSATION_COLUMNS = [
  'id',
  'kind',
  'storeId',
  'title',
  'createdAt',
  'lastSeq',
  'changeSeq',
] as const;

export function conversationRow(row: {
  id: string;
  kind: string;
  storeId: string | null;
  title: string | null;
  createdAt: string;
  lastSeq: string;
  changeSeq: string;
}): ConversationRow {
  return {
    id: row.id,
    kind: row.kind as ChatKind,
    storeId: row.storeId,
    title: row.title,
    createdAt: Number(row.createdAt),
    lastSeq: Number(row.lastSeq),
    changeSeq: Number(row.changeSeq),
  };
}

/**
 * Every conversation the person may read now: their stores' (made on first sight, since a store's
 * conversation needs nobody to create it) and the ones they are a member of.
 */
async function visibleConversations(
  db: TenantDb,
  actor: ChatActor,
  now: number,
): Promise<Map<string, ConversationRow>> {
  const stores = await storesOf(db, actor.userId);
  if (stores.length > 0) {
    const have = await db
      .selectFrom('chatConversations')
      .select('storeId')
      .where('storeId', 'in', stores)
      .execute();
    const made = new Set(have.map((row) => row.storeId));
    for (const storeId of stores) {
      if (made.has(storeId)) continue;
      await db
        .insertInto('chatConversations')
        .values({
          id: storeConversationId(storeId),
          tenantId: actor.tenantId,
          kind: 'store',
          storeId,
          title: null,
          createdBy: actor.userId,
          createdAt: String(now),
          changeSeq: String(await nextSeq(db, actor.tenantId)),
        })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
  }
  return ownConversations(db, actor.userId, stores);
}

/** The conversations of these stores and those the person is a member of. */
export async function ownConversations(
  db: TenantDb,
  userId: string,
  stores: readonly string[],
): Promise<Map<string, ConversationRow>> {
  const rows = await db
    .selectFrom('chatConversations as c')
    .select(CONVERSATION_COLUMNS.map((column) => `c.${column}` as const))
    .where((eb) =>
      eb.or([
        ...(stores.length > 0 ? [eb('c.storeId', 'in', stores)] : []),
        eb.exists(
          eb
            .selectFrom('chatMembers as m')
            .select('m.userId')
            .whereRef('m.conversationId', '=', 'c.id')
            .where('m.userId', '=', userId)
            .where('m.leftAt', 'is', null),
        ),
      ]),
    )
    .execute();
  return new Map(rows.map((row) => [row.id, conversationRow(row)]));
}

/** The conversation, when the person may read it now. */
export async function readable(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
): Promise<ConversationRow | null> {
  const row = await db
    .selectFrom('chatConversations')
    .select(CONVERSATION_COLUMNS)
    .where('id', '=', conversationId)
    .executeTakeFirst();
  if (row === undefined) return null;
  const conversation = conversationRow(row);
  if (conversation.kind === 'store') {
    const stores = await storesOf(db, actor.userId);
    return conversation.storeId !== null && stores.includes(conversation.storeId)
      ? conversation
      : null;
  }
  const member = await db
    .selectFrom('chatMembers')
    .select('userId')
    .where('conversationId', '=', conversationId)
    .where('userId', '=', actor.userId)
    .where('leftAt', 'is', null)
    .executeTakeFirst();
  return member === undefined ? null : conversation;
}

/**
 * The people who are in the conversation now, or those of `among` who are: only they can be named
 * in it or told of a message in it.
 */
export async function presentIn(
  db: TenantDb,
  conversation: ConversationRow,
  among?: readonly string[],
): Promise<string[]> {
  if (among?.length === 0) return [];
  if (conversation.kind === 'store') {
    if (conversation.storeId === null) return [];
    let staff = db
      .selectFrom('userStores')
      .innerJoin('users', 'users.id', 'userStores.userId')
      .select('userStores.userId as userId')
      .where('userStores.storeId', '=', conversation.storeId)
      .where('users.status', '=', 'active')
      .where('users.isSystem', '=', false);
    if (among !== undefined) staff = staff.where('userStores.userId', 'in', among);
    return (await staff.orderBy('userStores.userId').execute()).map((row) => row.userId);
  }
  let members = db
    .selectFrom('chatMembers')
    .innerJoin('users', 'users.id', 'chatMembers.userId')
    .select('chatMembers.userId as userId')
    .where('chatMembers.conversationId', '=', conversation.id)
    .where('chatMembers.leftAt', 'is', null)
    .where('users.status', '=', 'active');
  if (among !== undefined) members = members.where('chatMembers.userId', 'in', among);
  return (await members.orderBy('chatMembers.userId').execute()).map((row) => row.userId);
}

/**
 * An announcement is sent only by someone who may (owners and managers, unless the main owner
 * changed the roles): at the store of a store's chat, at any store for a group, and never one to
 * one.
 */
async function mustAnnounce(
  db: TenantDb,
  actor: ChatActor,
  conversation: ConversationRow,
): Promise<void> {
  if (conversation.kind === 'direct') throw new Refused('notAllowed');
  const query = {
    userId: actor.userId,
    tenantId: actor.tenantId,
    permissionId: PLATFORM_PERMISSION.chatAnnounce,
  };
  if (conversation.kind === 'store' && conversation.storeId !== null) {
    if (await hasPermission(db, { ...query, storeId: conversation.storeId })) return;
    throw new Refused('notAllowed');
  }
  const granted = await storesGranting(db, query);
  if (!granted.tenantWide && granted.storeIds.length === 0) throw new Refused('notAllowed');
}

/** Someone to tell of a new message, and whether it names them. */
export interface ChatPushTarget {
  readonly userId: string;
  /** What the notification says it is: an announcement, a message naming them, or a new one. */
  readonly about: ChatPushAbout;
  /** Earlier messages there still wait unread for them. */
  readonly again: boolean;
}

export type ChatPushAbout = 'announcement' | 'named' | 'message';

/**
 * Who is told of a message that was just sent: the people in its conversation other than its
 * writer. An announcement tells all of them, and someone a message names is always told; anyone else
 * unless they muted the chat. `again` says that earlier messages there still wait for them, so a
 * device that shows no words can tell them once until they open it.
 */
export async function chatPushTargets(db: TenantDb, messageId: string): Promise<ChatPushTarget[]> {
  const message = await db
    .selectFrom('chatMessages')
    .select(['conversationId', 'authorId', 'seq', 'event', 'deletedAt', 'announcement'])
    .where('id', '=', messageId)
    .executeTakeFirst();
  if (message === undefined || message.event !== null || message.deletedAt !== null) return [];
  const row = await db
    .selectFrom('chatConversations')
    .select(CONVERSATION_COLUMNS)
    .where('id', '=', message.conversationId)
    .executeTakeFirst();
  if (row === undefined) return [];
  const people = (await presentIn(db, conversationRow(row))).filter(
    (userId) => userId !== message.authorId,
  );
  if (people.length === 0) return [];
  if (message.announcement)
    return people.map((userId) => ({ userId, about: 'announcement', again: false }));
  const [named, mutes, reads] = await Promise.all([
    db
      .selectFrom('chatMessageMentions')
      .select('userId')
      .where('messageId', '=', messageId)
      .execute(),
    db
      .selectFrom('chatMutes')
      .select('userId')
      .where('conversationId', '=', message.conversationId)
      .where('userId', 'in', people)
      .execute(),
    db
      .selectFrom('chatReads')
      .select(['userId', 'readSeq'])
      .where('conversationId', '=', message.conversationId)
      .where('userId', 'in', people)
      .execute(),
  ]);
  const isNamed = new Set(named.map((one) => one.userId));
  const muted = new Set(mutes.map((one) => one.userId));
  const readOf = new Map(reads.map((one) => [one.userId, one.readSeq]));
  const targets: ChatPushTarget[] = [];
  for (const userId of people) {
    if (isNamed.has(userId)) {
      targets.push({ userId, about: 'named', again: false });
      continue;
    }
    if (muted.has(userId)) continue;
    const earlier = await db
      .selectFrom('chatMessages')
      .select('id')
      .where('conversationId', '=', message.conversationId)
      .where('seq', '>', readOf.get(userId) ?? '0')
      .where('seq', '<', message.seq)
      .where('authorId', '<>', userId)
      .where('event', 'is', null)
      .where('deletedAt', 'is', null)
      .limit(1)
      .executeTakeFirst();
    targets.push({ userId, about: 'message', again: earlier !== undefined });
  }
  return targets;
}

async function mustRead(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
): Promise<ConversationRow> {
  const conversation = await readable(db, actor, conversationId);
  if (conversation === null) throw new Refused('notMember');
  return conversation;
}

/**
 * When a message was written, by the phone's clock where that can be right: not later than now, and
 * not so long ago that only a reset clock says so.
 */
const sentTime = (sentAt: number, now: number): number =>
  sentAt > now || sentAt < now - CHAT_SENT_LATE_MAX_MS ? now : sentAt;

/** Add a line to a conversation: a person's message, or one the app writes itself (`event`). */
async function addMessage(
  db: TenantDb,
  actor: ChatActor,
  now: number,
  message: {
    readonly id: string;
    readonly conversationId: string;
    readonly body: string;
    readonly event: ChatEvent | null;
    readonly replyTo: string | null;
    readonly sentAt: number;
    readonly card?: ChatCardRef | null;
    readonly location?: ChatLocation | null;
    readonly announcement?: boolean;
    readonly forwarded?: boolean;
  },
): Promise<void> {
  const seq = await nextSeq(db, actor.tenantId);
  await db
    .insertInto('chatMessages')
    .values({
      id: message.id,
      tenantId: actor.tenantId,
      conversationId: message.conversationId,
      seq: String(seq),
      authorId: actor.userId,
      deviceId: actor.deviceId,
      body: message.body,
      event: message.event === null ? null : JSON.stringify(message.event),
      replyTo: message.replyTo,
      cardKind: message.card?.kind ?? null,
      cardId: message.card?.id ?? null,
      locationLat: message.location?.lat ?? null,
      locationLng: message.location?.lng ?? null,
      locationAccuracy: message.location?.accuracyMeters ?? null,
      announcement: message.announcement ?? false,
      forwarded: message.forwarded ?? false,
      sentAt: String(sentTime(message.sentAt, now)),
      receivedAt: String(now),
      changeSeq: String(seq),
    })
    .execute();
  await db
    .updateTable('chatConversations')
    .set({ lastSeq: String(seq), changeSeq: String(seq) })
    .where('id', '=', message.conversationId)
    .execute();
  if (message.event === null && !(await hasUnread(db, actor, message.conversationId, seq))) {
    await markRead(db, actor, message.conversationId, seq);
  }
}

/**
 * Whether something others wrote before `seq` is unread by the person. Writing does not read it: a
 * message written offline, or sent from Tanya AI, goes out after ones its writer never saw.
 */
async function hasUnread(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
  seq: number,
): Promise<boolean> {
  const row = await db
    .selectFrom('chatMessages as m')
    .leftJoin('chatReads as r', (join) =>
      join.onRef('r.conversationId', '=', 'm.conversationId').on('r.userId', '=', actor.userId),
    )
    .select('m.id')
    .where('m.conversationId', '=', conversationId)
    .where('m.authorId', '<>', actor.userId)
    .where('m.event', 'is', null)
    .where('m.deletedAt', 'is', null)
    .where('m.seq', '<', String(seq))
    .where((eb) => eb('m.seq', '>', eb.fn.coalesce('r.readSeq', sql<string>`0`)))
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/** Adds a line the app writes itself, and returns its id. */
async function note(
  db: TenantDb,
  actor: ChatActor,
  now: number,
  conversationId: string,
  event: ChatEvent,
): Promise<string> {
  const id = uuidv7(now);
  await addMessage(db, actor, now, {
    id,
    conversationId,
    body: '',
    event,
    replyTo: null,
    sentAt: now,
  });
  return id;
}

/**
 * The person has seen the conversation up to `throughSeq`, and the unread mark they saw there goes:
 * `mark` is when it was made, null for none, absent for any. Returns whether that changed anything.
 */
async function markRead(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
  throughSeq: number,
  mark?: number | null,
): Promise<boolean> {
  let wasMarked = false;
  if (mark !== null) {
    let unmark = db
      .deleteFrom('chatUnreadMarks')
      .where('conversationId', '=', conversationId)
      .where('userId', '=', actor.userId);
    if (mark !== undefined) unmark = unmark.where('markedAt', '<=', String(mark));
    wasMarked = Number((await unmark.executeTakeFirst()).numDeletedRows) > 0;
  }
  const before = await db
    .selectFrom('chatReads')
    .select('readSeq')
    .where('conversationId', '=', conversationId)
    .where('userId', '=', actor.userId)
    .executeTakeFirst();
  if (before !== undefined && Number(before.readSeq) >= throughSeq) return wasMarked;
  await db
    .insertInto('chatReads')
    .values({
      conversationId,
      userId: actor.userId,
      tenantId: actor.tenantId,
      readSeq: String(throughSeq),
    })
    .onConflict((oc) =>
      oc.columns(['conversationId', 'userId']).doUpdateSet({ readSeq: String(throughSeq) }),
    )
    .execute();
  return true;
}

/**
 * Sends messages to every device again, for something about them that changed. Each takes a number
 * of its own: a sync call pages by it, and would step over rows that share one.
 */
async function sendAgain(
  db: TenantDb,
  tenantId: string,
  messageIds: readonly string[],
): Promise<void> {
  for (const messageId of messageIds) {
    await db
      .updateTable('chatMessages')
      .set({ changeSeq: String(await nextSeq(db, tenantId)) })
      .where('id', '=', messageId)
      .execute();
  }
}

/** How long after taking a pin off the person may put it back without the chat saying so. */
const UNPIN_UNDO_MS = 5 * 60_000;

/**
 * Who took which pin off just now. Kept in memory alone: after a restart an undo is a new pin, with
 * its line in the chat.
 */
const unpinned = {
  byMessage: new Map<string, { readonly userId: string; readonly at: number }>(),
  took(messageId: string, userId: string, now: number): void {
    for (const [id, { at }] of this.byMessage) {
      if (now - at > UNPIN_UNDO_MS) this.byMessage.delete(id);
    }
    this.byMessage.set(messageId, { userId, at: now });
  },
  mayPutBack(messageId: string, userId: string, now: number): boolean {
    const last = this.byMessage.get(messageId);
    return last?.userId === userId && now - last.at <= UNPIN_UNDO_MS;
  },
};

/**
 * Puts back a pin just taken off: as whoever pinned it did, in the place it had, which the line the
 * chat wrote about it still says. Nothing where that line is not there, or where the conversation
 * has the most pins already, all newer.
 */
async function pinBack(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
  messageId: string,
  pins: readonly { readonly messageId: string; readonly pinSeq: string }[],
): Promise<void> {
  const said = await db
    .selectFrom('chatMessages')
    .select(['authorId', 'receivedAt', 'seq'])
    .where('conversationId', '=', conversationId)
    .where(sql<boolean>`event ->> 'event' = 'pinned' AND event ->> 'messageId' = ${messageId}`)
    .orderBy('seq', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (said === undefined) return;
  const newer = pins.filter((pin) => Number(pin.pinSeq) > Number(said.seq));
  if (newer.length >= CHAT_PINS_MAX) return;
  const over = pins.slice(CHAT_PINS_MAX - 1).map((pin) => pin.messageId);
  if (over.length > 0) await db.deleteFrom('chatPins').where('messageId', 'in', over).execute();
  await db
    .insertInto('chatPins')
    .values({
      messageId,
      tenantId: actor.tenantId,
      conversationId,
      pinnedBy: said.authorId,
      pinnedAt: said.receivedAt,
      // The line was written right after its pin, and before the next one.
      pinSeq: said.seq,
    })
    .execute();
  await touch(db, actor, conversationId);
}

/** Marks the conversation unread for these people, until each of them opens it. */
async function markUnread(
  db: TenantDb,
  tenantId: string,
  now: number,
  conversationId: string,
  userIds: readonly string[],
): Promise<void> {
  if (userIds.length === 0) return;
  await db
    .insertInto('chatUnreadMarks')
    .values(userIds.map((userId) => ({ conversationId, userId, tenantId, markedAt: String(now) })))
    .onConflict((oc) =>
      oc.columns(['conversationId', 'userId']).doUpdateSet({ markedAt: String(now) }),
    )
    .execute();
}

async function touch(db: TenantDb, actor: ChatActor, conversationId: string): Promise<void> {
  await db
    .updateTable('chatConversations')
    .set({ changeSeq: String(await nextSeq(db, actor.tenantId)) })
    .where('id', '=', conversationId)
    .execute();
}

async function membersOf(db: TenantDb, conversationId: string) {
  return db
    .selectFrom('chatMembers')
    .select(['userId', 'admin', 'joinedAt'])
    .where('conversationId', '=', conversationId)
    .where('leftAt', 'is', null)
    .orderBy('joinedAt')
    .orderBy('userId')
    .execute();
}

async function joinMembers(
  db: TenantDb,
  actor: ChatActor,
  now: number,
  conversationId: string,
  userIds: readonly string[],
  admins: ReadonlySet<string>,
): Promise<void> {
  if (userIds.length === 0) return;
  await db
    .insertInto('chatMembers')
    .values(
      userIds.map((userId) => ({
        conversationId,
        userId,
        tenantId: actor.tenantId,
        admin: admins.has(userId),
        joinedAt: String(now),
      })),
    )
    .onConflict((oc) =>
      // Someone who left and is added again is a plain member from now.
      oc
        .columns(['conversationId', 'userId'])
        .doUpdateSet({ leftAt: null, joinedAt: String(now), admin: false }),
    )
    .execute();
  await startReading(db, actor.tenantId, conversationId, userIds);
}

/**
 * Someone new to a conversation has nothing unread in it yet: what was written before they came
 * is there to scroll to, counts as no new message and holds back nobody's read ticks.
 */
async function startReading(
  db: TenantDb,
  tenantId: string,
  conversationId: string,
  userIds: readonly string[],
): Promise<void> {
  const conversation = await db
    .selectFrom('chatConversations')
    .select('lastSeq')
    .where('id', '=', conversationId)
    .executeTakeFirst();
  if (conversation === undefined || conversation.lastSeq === '0') return;
  await db
    .insertInto('chatReads')
    .values(
      userIds.map((userId) => ({
        conversationId,
        userId,
        tenantId,
        readSeq: conversation.lastSeq,
        startSeq: conversation.lastSeq,
      })),
    )
    .onConflict((oc) =>
      oc.columns(['conversationId', 'userId']).doUpdateSet({
        readSeq: sql`greatest(chat_reads.read_seq, excluded.read_seq)`,
        startSeq: sql`excluded.start_seq`,
      }),
    )
    .execute();
}

/** The longest-standing of `members` runs the group when none of them does. */
async function handOver(
  db: TenantDb,
  conversationId: string,
  members: readonly { readonly userId: string; readonly admin: boolean }[],
): Promise<boolean> {
  const active = await activePeople(
    db,
    members.map((member) => member.userId),
  );
  const present = members.filter((member) => active.has(member.userId));
  const heir = present[0];
  if (heir === undefined || present.some((member) => member.admin)) return false;
  await db
    .updateTable('chatMembers')
    .set({ admin: true })
    .where('conversationId', '=', conversationId)
    .where('userId', '=', heir.userId)
    .execute();
  return true;
}

/**
 * Someone's stores or account changed (routes/users.ts): the conversations whose people that
 * changes are told, so every device lists who is in them now and one that may newly read a
 * store's conversation is sent it. A store they came to starts for them from now, and a group
 * whose admin was deactivated passes to its longest-standing member.
 */
export async function chatStaffChanged(
  db: TenantDb,
  change: {
    readonly tenantId: string;
    readonly userId: string;
    /** The stores they newly work at. */
    readonly joined: readonly string[];
    /** The other stores whose people this changes. */
    readonly alsoAt: readonly string[];
    /** Their account was opened or closed, which changes every conversation they are in. */
    readonly account: boolean;
  },
): Promise<void> {
  await lockFeed(db, change.tenantId);
  for (const storeId of change.joined) {
    await startReading(db, change.tenantId, storeConversationId(storeId), [change.userId]);
  }
  const changed = [...change.joined, ...change.alsoAt].map(storeConversationId);
  if (change.account) {
    // One to one too: the other person hears whether they can still be written to.
    const theirs = await db
      .selectFrom('chatMembers as m')
      .innerJoin('chatConversations as c', 'c.id', 'm.conversationId')
      .select(['c.id', 'c.kind'])
      .where('m.userId', '=', change.userId)
      .where('m.leftAt', 'is', null)
      .execute();
    for (const { id, kind } of theirs) {
      if (kind === 'group') await handOver(db, id, await membersOf(db, id));
      changed.push(id);
    }
  }
  if (changed.length === 0) return;
  await db
    .updateTable('chatConversations')
    .set({ changeSeq: String(await nextSeq(db, change.tenantId)) })
    .where('id', 'in', changed)
    .execute();
}

/**
 * A message a sync call newly added (not one it had already taken), or newly made a task, or the
 * line that says who was added to a group.
 */
export interface ChatSent {
  readonly messageId: string;
  readonly conversationId: string;
  /** Set when the message was not sent but made a task for this person, who is then told. */
  readonly taskFor?: string | undefined;
  /** Set for people newly added to a group, who are then told of it. */
  readonly added?: readonly string[] | undefined;
}

/** Who a person just added to a group: they see it as unread until they open it, and are told. */
async function tellAdded(
  db: TenantDb,
  actor: ChatActor,
  now: number,
  conversationId: string,
  added: readonly string[],
  event: ChatEvent,
  onSent?: (sent: ChatSent) => void,
): Promise<void> {
  await markUnread(db, actor.tenantId, now, conversationId, added);
  const messageId = await note(db, actor, now, conversationId, event);
  if (added.length > 0) onSent?.({ messageId, conversationId, added });
}

async function applyChange(
  db: TenantDb,
  actor: ChatActor,
  now: number,
  change: ChatChange,
  /** What the app it came from can read (schemas `CHAT_LEVEL`). */
  level: number,
  onSent?: (sent: ChatSent) => void,
): Promise<void> {
  // Refused on its own: failing the whole call would hold back all the device sends after it.
  if (containsUnstorableText(change)) throw new Refused('notAllowed');
  switch (change.type) {
    case 'direct.open': {
      if (change.peerId === actor.userId) throw new Refused('notAllowed');
      if (!(await activePeople(db, [change.peerId])).has(change.peerId)) {
        throw new Refused('unknownPerson');
      }
      const id = directConversationId(actor.userId, change.peerId);
      const inserted = await db
        .insertInto('chatConversations')
        .values({
          id,
          tenantId: actor.tenantId,
          kind: 'direct',
          storeId: null,
          title: null,
          createdBy: actor.userId,
          createdAt: String(now),
          changeSeq: String(await nextSeq(db, actor.tenantId)),
        })
        .onConflict((oc) => oc.doNothing())
        .returning('id')
        .executeTakeFirst();
      if (inserted !== undefined) {
        await joinMembers(db, actor, now, id, [actor.userId, change.peerId], new Set());
      }
      return;
    }
    case 'group.create': {
      const existing = await db
        .selectFrom('chatConversations')
        .select(['createdBy', 'kind'])
        .where('id', '=', change.conversationId)
        .executeTakeFirst();
      if (existing !== undefined) {
        // Sent twice: the same person's same group is already there.
        if (existing.createdBy === actor.userId && existing.kind === 'group') return;
        throw new Refused('notAllowed');
      }
      const others = change.memberIds.filter((userId) => userId !== actor.userId);
      const active = await activePeople(db, others);
      if (others.some((userId) => !active.has(userId))) throw new Refused('unknownPerson');
      await db
        .insertInto('chatConversations')
        .values({
          id: change.conversationId,
          tenantId: actor.tenantId,
          kind: 'group',
          storeId: null,
          title: change.title,
          createdBy: actor.userId,
          createdAt: String(now),
          changeSeq: String(await nextSeq(db, actor.tenantId)),
        })
        .execute();
      await joinMembers(
        db,
        actor,
        now,
        change.conversationId,
        [actor.userId, ...new Set(others)],
        new Set([actor.userId]),
      );
      await tellAdded(
        db,
        actor,
        now,
        change.conversationId,
        [...new Set(others)],
        { event: 'created' },
        onSent,
      );
      return;
    }
    case 'group.rename': {
      const conversation = await mustRead(db, actor, change.conversationId);
      await mustStep(db, actor, conversation, 'rename');
      if (conversation.title === change.title) return;
      await db
        .updateTable('chatConversations')
        .set({ title: change.title })
        .where('id', '=', conversation.id)
        .execute();
      await note(db, actor, now, conversation.id, { event: 'renamed', title: change.title });
      return;
    }
    case 'members.add': {
      const conversation = await mustRead(db, actor, change.conversationId);
      const members = await mustStep(db, actor, conversation, 'add');
      const present = new Set(members.map((member) => member.userId));
      const added = [...new Set(change.userIds)].filter((userId) => !present.has(userId));
      if (added.length === 0) return;
      if (present.size + added.length > CHAT_GROUP_MEMBERS_MAX) throw new Refused('notAllowed');
      const active = await activePeople(db, added);
      if (added.some((userId) => !active.has(userId))) throw new Refused('unknownPerson');
      await joinMembers(db, actor, now, conversation.id, added, new Set());
      await tellAdded(
        db,
        actor,
        now,
        conversation.id,
        added,
        { event: 'added', userIds: added },
        onSent,
      );
      return;
    }
    case 'members.remove': {
      const conversation = await mustRead(db, actor, change.conversationId);
      const leaving = change.userId === actor.userId;
      if (conversation.kind !== 'group') throw new Refused('notAllowed');
      // Sent twice, someone already out is not refused.
      const present = await membersOf(db, conversation.id);
      if (!present.some((member) => member.userId === change.userId)) return;
      const members = await mustStep(db, actor, conversation, leaving ? 'leave' : 'remove');
      // The line is written while the person leaving may still write it.
      await note(
        db,
        actor,
        now,
        conversation.id,
        leaving ? { event: 'left' } : { event: 'removed', userId: change.userId },
      );
      await db
        .updateTable('chatMembers')
        .set({ leftAt: String(now), admin: false })
        .where('conversationId', '=', conversation.id)
        .where('userId', '=', change.userId)
        .execute();
      // A group always has someone who can manage it: the longest-standing member takes over.
      const rest = members.filter((member) => member.userId !== change.userId);
      if (await handOver(db, conversation.id, rest)) await touch(db, actor, conversation.id);
      return;
    }
    case 'members.admin': {
      const conversation = await mustRead(db, actor, change.conversationId);
      const present = await membersOf(db, conversation.id);
      const target = present.find((member) => member.userId === change.userId);
      // Sent twice, what is already so is not refused.
      if (conversation.kind === 'group' && target?.admin === change.admin) return;
      await mustStep(db, actor, conversation, 'admin');
      if (target === undefined) throw new Refused('unknownPerson');
      const active = await activePeople(
        db,
        present.map((member) => member.userId),
      );
      if (change.admin && !active.has(target.userId)) throw new Refused('unknownPerson');
      // A group always has someone who can manage it, and can come to it.
      const others = present.filter(
        (member) => member.admin && member.userId !== target.userId && active.has(member.userId),
      );
      if (!change.admin && others.length === 0) throw new Refused('notAllowed');
      await db
        .updateTable('chatMembers')
        .set({ admin: change.admin })
        .where('conversationId', '=', conversation.id)
        .where('userId', '=', target.userId)
        .execute();
      await note(db, actor, now, conversation.id, {
        event: 'admin',
        userId: target.userId,
        admin: change.admin,
      });
      await touch(db, actor, conversation.id);
      return;
    }
    case 'message.send': {
      const sent = await db
        .selectFrom('chatMessages')
        .select(['authorId', 'conversationId'])
        .where('id', '=', change.messageId)
        .executeTakeFirst();
      if (sent !== undefined) {
        if (sent.authorId === actor.userId && sent.conversationId === change.conversationId) return;
        throw new Refused('notAllowed');
      }
      const conversation = await mustRead(db, actor, change.conversationId);
      // Nobody reads a one-to-one chat with a closed account, so nothing more goes into it.
      if (conversation.kind === 'direct') {
        const present = await presentIn(db, conversation);
        if (!present.some((userId) => userId !== actor.userId)) throw new Refused('unknownPerson');
      }
      const original =
        change.forwardOf === null ? null : await mustForward(db, actor, change.forwardOf);
      const media = original?.media ?? sentWith(actor, change);
      if (original === null) await mustBeUploaded(db, media);
      const body = original?.body ?? change.body;
      const card = original === null ? change.card : original.card;
      const location = original === null ? change.location : original.location;
      if (card !== null) await mustSendCard(db, actor, card);
      // What is sent on is only that: no answer, no names and no confirming comes with it.
      if (
        original !== null &&
        (change.replyTo !== null || change.announcement || change.mentions.length > 0)
      ) {
        throw new Refused('notAllowed');
      }
      if (change.announcement) await mustAnnounce(db, actor, conversation);
      let replyTo: string | null = null;
      if (change.replyTo !== null) {
        const answered = await db
          .selectFrom('chatMessages')
          .select('id')
          .where('id', '=', change.replyTo)
          .where('conversationId', '=', conversation.id)
          .executeTakeFirst();
        if (answered === undefined) throw new Refused('notFound');
        replyTo = answered.id;
      }
      await addMessage(db, actor, now, {
        id: change.messageId,
        conversationId: conversation.id,
        body,
        event: null,
        replyTo,
        sentAt: change.sentAt,
        card,
        location,
        announcement: change.announcement,
        forwarded: original !== null,
      });
      if (media.length > 0) {
        await db
          .insertInto('chatMessageMedia')
          .values(
            media.map((item, position) => ({
              messageId: change.messageId,
              position,
              tenantId: actor.tenantId,
              mediaId: item.mediaId,
              deviceId: item.deviceId,
              kind: item.kind,
              mime: item.mime,
              sha256: item.sha256,
              sizeBytes: String(item.sizeBytes),
              durationMs: item.kind === 'audio' || item.kind === 'video' ? item.durationMs : null,
              name:
                item.kind === 'file'
                  ? documentName(item.name, item.mime, CHAT_FILE_NAME_MAX)
                  : null,
            })),
          )
          .execute();
      }
      const named = [...new Set(change.mentions)].filter((userId) => userId !== actor.userId);
      if (named.length > 0) {
        const present = await presentIn(db, conversation, named);
        if (present.length > 0) {
          await db
            .insertInto('chatMessageMentions')
            .values(
              present.map((userId) => ({
                messageId: change.messageId,
                userId,
                tenantId: actor.tenantId,
              })),
            )
            .execute();
        }
      }
      await keepSearchText(db, change.messageId);
      onSent?.({ messageId: change.messageId, conversationId: conversation.id });
      return;
    }
    case 'message.edit':
    case 'message.delete': {
      const message = await db
        .selectFrom('chatMessages')
        .select([
          'id',
          'conversationId',
          'authorId',
          'body',
          'event',
          'receivedAt',
          'editedAt',
          'deletedAt',
          'forwarded',
          ...LOCATION_COLUMNS,
        ])
        .where('id', '=', change.messageId)
        .executeTakeFirst();
      if (message === undefined) throw new Refused('notFound');
      await mustRead(db, actor, message.conversationId);
      const body =
        change.type === 'message.edit' && level < 2
          ? await editedWords(db, message, change.body)
          : change.type === 'message.edit'
            ? change.body
            : '';
      const mine = message.authorId === actor.userId;
      const stage = chatMessageStage({
        note: message.event !== null,
        deleted: message.deletedAt !== null,
        taken: true,
        refused: false,
      });
      // Sent twice, a change that already happened is not refused.
      const done = change.type === 'message.delete' ? stage === 'deleted' : message.body === body;
      if (mine && stage !== 'note' && done) return;
      const voice = await db
        .selectFrom('chatMessageMedia')
        .select('messageId')
        .where('messageId', '=', message.id)
        .where('kind', '=', 'audio')
        .executeTakeFirst();
      const refusal = chatMessageStep(stage, change.type === 'message.edit' ? 'edit' : 'delete', {
        mine,
        edited: message.editedAt !== null,
        // Rewritten in time and sent once the phone had a connection again, it still stands.
        age:
          Math.min(now, (change.type === 'message.edit' ? change.writtenAt : undefined) ?? now) -
          Number(message.receivedAt),
        voice: voice !== undefined,
        forwarded: message.forwarded,
      });
      if (refusal !== null) throw new Refused(refusal === 'impossible' ? 'notAllowed' : refusal);
      await db
        .insertInto('chatMessageVersions')
        .values({
          id: uuidv7(now),
          tenantId: actor.tenantId,
          messageId: message.id,
          body: message.body,
          replacedAt: String(now),
          replacedBy: actor.userId,
        })
        .execute();
      if (change.type === 'message.delete') {
        await db.deleteFrom('chatPins').where('messageId', '=', message.id).execute();
        await db.deleteFrom('chatStars').where('messageId', '=', message.id).execute();
      }
      const seq = await nextSeq(db, actor.tenantId);
      await db
        .updateTable('chatMessages')
        .set(
          change.type === 'message.edit'
            ? { body, editedAt: String(now), changeSeq: String(seq) }
            : { body, deletedAt: String(now), deletedBy: actor.userId, changeSeq: String(seq) },
        )
        .where('id', '=', message.id)
        .execute();
      // Its answers carry its words (`quotesOf`): every device takes them again as they are now.
      const answers = await db
        .selectFrom('chatMessages')
        .select('id')
        .where('conversationId', '=', message.conversationId)
        .where('replyTo', '=', message.id)
        .where('deletedAt', 'is', null)
        .execute();
      await sendAgain(
        db,
        actor.tenantId,
        answers.map((row) => row.id),
      );
      await db
        .updateTable('chatConversations')
        .set({ changeSeq: String(seq) })
        .where('id', '=', message.conversationId)
        .execute();
      await keepSearchText(db, message.id);
      return;
    }
    case 'message.ack': {
      const message = await db
        .selectFrom('chatMessages')
        .select([
          'id',
          'conversationId',
          'authorId',
          'event',
          'editedAt',
          'deletedAt',
          'receivedAt',
          'announcement',
        ])
        .where('id', '=', change.messageId)
        .executeTakeFirst();
      if (message === undefined) throw new Refused('notFound');
      await mustRead(db, actor, message.conversationId);
      const refusal = chatMessageStep(
        chatMessageStage({
          note: message.event !== null,
          deleted: message.deletedAt !== null,
          taken: true,
          refused: false,
        }),
        'ack',
        {
          mine: message.authorId === actor.userId,
          edited: message.editedAt !== null,
          age: now - Number(message.receivedAt),
          voice: false,
          announcement: message.announcement,
        },
      );
      if (refusal !== null) throw new Refused(refusal === 'impossible' ? 'notAllowed' : refusal);
      const added = await db
        .insertInto('chatMessageAcks')
        .values({
          messageId: message.id,
          userId: actor.userId,
          tenantId: actor.tenantId,
          ackedAt: String(now),
        })
        .onConflict((oc) => oc.doNothing())
        .executeTakeFirst();
      // Said twice it is said once: nothing changed, so nobody is woken.
      if (Number(added.numInsertedOrUpdatedRows ?? 0) === 0) return;
      await db
        .updateTable('chatMessages')
        .set({ changeSeq: String(await nextSeq(db, actor.tenantId)) })
        .where('id', '=', message.id)
        .execute();
      return;
    }
    case 'task.set':
    case 'task.done':
    case 'task.remove': {
      const message = await db
        .selectFrom('chatMessages')
        .select(['id', 'conversationId', 'event', 'deletedAt'])
        .where('id', '=', change.messageId)
        .executeTakeFirst();
      if (message === undefined) throw new Refused('notFound');
      const conversation = await mustRead(db, actor, message.conversationId);
      if (message.event !== null) throw new Refused('notAllowed');
      if (message.deletedAt !== null) throw new Refused('deleted');
      const had = await db
        .selectFrom('chatTasks')
        .select(['assigneeId', 'createdBy', 'dueDay', 'doneAt'])
        .where('messageId', '=', message.id)
        .forUpdate()
        .executeTakeFirst();
      const done = had !== undefined && had.doneAt !== null;
      // Sent twice, a step that already stands is not a change.
      if (change.type === 'task.remove' && had === undefined) return;
      if (change.type === 'task.done' && had !== undefined && done === change.done) return;
      if (
        change.type === 'task.set' &&
        had !== undefined &&
        had.assigneeId === change.assigneeId &&
        had.dueDay === change.dueDay
      ) {
        return;
      }
      if (change.type === 'task.done' && had === undefined) throw new Refused('notFound');
      const step: ChatTaskStep =
        change.type === 'task.set'
          ? 'set'
          : change.type === 'task.remove'
            ? 'remove'
            : change.done
              ? 'done'
              : 'reopen';
      const refusal = chatTaskStep(
        chatTaskStage(
          had === undefined ? null : { doneAt: had.doneAt === null ? null : Number(had.doneAt) },
        ),
        step,
        {
          creator: had?.createdBy === actor.userId,
          assignee: had?.assigneeId === actor.userId,
        },
      );
      if (refusal !== null) throw new Refused(refusal === 'impossible' ? 'notAllowed' : refusal);
      if (change.type === 'task.set') {
        // A task is for someone who is in the conversation now.
        const present = await presentIn(db, conversation, [change.assigneeId]);
        if (present.length === 0) throw new Refused('unknownPerson');
        if (had === undefined) {
          await db
            .insertInto('chatTasks')
            .values({
              messageId: message.id,
              tenantId: actor.tenantId,
              conversationId: message.conversationId,
              assigneeId: change.assigneeId,
              createdBy: actor.userId,
              dueDay: change.dueDay,
              createdAt: String(now),
            })
            .execute();
          if (change.assigneeId !== actor.userId) {
            onSent?.({
              conversationId: message.conversationId,
              messageId: message.id,
              taskFor: change.assigneeId,
            });
          }
        } else {
          await db
            .updateTable('chatTasks')
            .set({ assigneeId: change.assigneeId, dueDay: change.dueDay })
            .where('messageId', '=', message.id)
            .execute();
          if (change.assigneeId !== had.assigneeId && change.assigneeId !== actor.userId) {
            onSent?.({
              conversationId: message.conversationId,
              messageId: message.id,
              taskFor: change.assigneeId,
            });
          }
        }
      } else if (change.type === 'task.remove') {
        await db.deleteFrom('chatTasks').where('messageId', '=', message.id).execute();
      } else {
        await db
          .updateTable('chatTasks')
          .set(
            change.done
              ? { doneAt: String(now), doneBy: actor.userId }
              : { doneAt: null, doneBy: null },
          )
          .where('messageId', '=', message.id)
          .execute();
      }
      const seq = await nextSeq(db, actor.tenantId);
      await db
        .updateTable('chatMessages')
        .set({ changeSeq: String(seq) })
        .where('id', '=', message.id)
        .execute();
      await db
        .updateTable('chatConversations')
        .set({ changeSeq: String(seq) })
        .where('id', '=', message.conversationId)
        .execute();
      return;
    }
    case 'message.react': {
      const message = await db
        .selectFrom('chatMessages')
        .select([
          'id',
          'conversationId',
          'authorId',
          'event',
          'editedAt',
          'deletedAt',
          'receivedAt',
        ])
        .where('id', '=', change.messageId)
        .executeTakeFirst();
      if (message === undefined) throw new Refused('notFound');
      await mustRead(db, actor, message.conversationId);
      const refusal = chatMessageStep(
        chatMessageStage({
          note: message.event !== null,
          deleted: message.deletedAt !== null,
          taken: true,
          refused: false,
        }),
        'react',
        {
          mine: message.authorId === actor.userId,
          edited: message.editedAt !== null,
          age: now - Number(message.receivedAt),
          voice: false,
        },
      );
      if (refusal !== null) throw new Refused(refusal === 'impossible' ? 'notAllowed' : refusal);
      const had = await db
        .selectFrom('chatMessageReactions')
        .select('emoji')
        .where('messageId', '=', message.id)
        .where('userId', '=', actor.userId)
        .executeTakeFirst();
      // Sent twice, a reaction that already stands is not a change.
      if ((had?.emoji ?? null) === change.emoji) return;
      if (change.emoji === null) {
        await db
          .deleteFrom('chatMessageReactions')
          .where('messageId', '=', message.id)
          .where('userId', '=', actor.userId)
          .execute();
      } else {
        await db
          .insertInto('chatMessageReactions')
          .values({
            messageId: message.id,
            userId: actor.userId,
            tenantId: actor.tenantId,
            emoji: change.emoji,
            reactedAt: String(now),
          })
          .onConflict((conflict) =>
            conflict
              .columns(['messageId', 'userId'])
              .doUpdateSet({ emoji: change.emoji ?? '', reactedAt: String(now) }),
          )
          .execute();
      }
      const seq = await nextSeq(db, actor.tenantId);
      await db
        .updateTable('chatMessages')
        .set({ changeSeq: String(seq) })
        .where('id', '=', message.id)
        .execute();
      await db
        .updateTable('chatConversations')
        .set({ changeSeq: String(seq) })
        .where('id', '=', message.conversationId)
        .execute();
      return;
    }
    case 'message.pin': {
      const message = await db
        .selectFrom('chatMessages')
        .select([
          'id',
          'conversationId',
          'authorId',
          'event',
          'editedAt',
          'deletedAt',
          'receivedAt',
        ])
        .where('id', '=', change.messageId)
        .executeTakeFirst();
      if (message === undefined) throw new Refused('notFound');
      const conversation = await mustRead(db, actor, message.conversationId);
      const pins = await db
        .selectFrom('chatPins')
        .select(['messageId', 'pinSeq'])
        .where('conversationId', '=', conversation.id)
        .orderBy('pinSeq', 'desc')
        .execute();
      const pinned = pins.some((pin) => pin.messageId === message.id);
      const stage = chatMessageStage({
        note: message.event !== null,
        deleted: message.deletedAt !== null,
        taken: true,
        refused: false,
      });
      // Sent twice, or by two people at once, a pin that already stands is not a change.
      if (stage === 'sent' && pinned === change.pinned) return;
      const refusal = chatMessageStep(stage, change.pinned ? 'pin' : 'unpin', {
        mine: message.authorId === actor.userId,
        edited: message.editedAt !== null,
        age: now - Number(message.receivedAt),
        voice: false,
        pinned,
      });
      if (refusal !== null) throw new Refused(refusal === 'impossible' ? 'notAllowed' : refusal);
      if (!change.pinned) {
        await db.deleteFrom('chatPins').where('messageId', '=', message.id).execute();
        unpinned.took(message.id, actor.userId, now);
        await touch(db, actor, conversation.id);
        return;
      }
      // Anything else that calls itself an undo is a new pin, which the chat says.
      if (change.undo === true && unpinned.mayPutBack(message.id, actor.userId, now)) {
        await pinBack(db, actor, conversation.id, message.id, pins);
        return;
      }
      const over = pins.slice(CHAT_PINS_MAX - 1).map((pin) => pin.messageId);
      if (over.length > 0) {
        await db.deleteFrom('chatPins').where('messageId', 'in', over).execute();
      }
      await db
        .insertInto('chatPins')
        .values({
          messageId: message.id,
          tenantId: actor.tenantId,
          conversationId: conversation.id,
          pinnedBy: actor.userId,
          pinnedAt: String(now),
          pinSeq: String(await nextSeq(db, actor.tenantId)),
        })
        .execute();
      await note(db, actor, now, conversation.id, { event: 'pinned', messageId: message.id });
      return;
    }
    case 'message.star':
      await starMessage(db, actor, now, change.messageId, change.starred);
      return;
    case 'top':
      await keepOnTop(db, actor, now, change.conversationId, change.top);
      return;
    case 'unread': {
      const conversation = await mustRead(db, actor, change.conversationId);
      if (change.marked) {
        await markUnread(db, actor.tenantId, now, conversation.id, [actor.userId]);
      } else {
        await db
          .deleteFrom('chatUnreadMarks')
          .where('conversationId', '=', conversation.id)
          .where('userId', '=', actor.userId)
          .execute();
      }
      // The person's other devices hear of it with the conversation.
      await touch(db, actor, conversation.id);
      return;
    }
    case 'mute': {
      const conversation = await mustRead(db, actor, change.conversationId);
      const was = await db
        .selectFrom('chatMutes')
        .select('userId')
        .where('conversationId', '=', conversation.id)
        .where('userId', '=', actor.userId)
        .executeTakeFirst();
      if ((was !== undefined) === change.muted) return;
      if (change.muted) {
        await db
          .insertInto('chatMutes')
          .values({
            conversationId: conversation.id,
            userId: actor.userId,
            tenantId: actor.tenantId,
            mutedAt: String(now),
          })
          .execute();
      } else {
        await db
          .deleteFrom('chatMutes')
          .where('conversationId', '=', conversation.id)
          .where('userId', '=', actor.userId)
          .execute();
      }
      // The person's other devices hear of it with the conversation.
      await touch(db, actor, conversation.id);
      return;
    }
    case 'read': {
      const conversation = await mustRead(db, actor, change.conversationId);
      const through = Math.min(change.throughSeq, conversation.lastSeq);
      if (await markRead(db, actor, conversation.id, through, change.mark)) {
        await touch(db, actor, conversation.id);
      }
      return;
    }
  }
}

/** Stars a message for the person alone, or takes their star back. */
async function starMessage(
  db: TenantDb,
  actor: ChatActor,
  now: number,
  messageId: string,
  starred: boolean,
): Promise<void> {
  const message = await db
    .selectFrom('chatMessages')
    .select(['id', 'conversationId', 'authorId', 'event', 'editedAt', 'deletedAt', 'receivedAt'])
    .where('id', '=', messageId)
    .executeTakeFirst();
  if (message === undefined) throw new Refused('notFound');
  await mustRead(db, actor, message.conversationId);
  const was = await db
    .selectFrom('chatStars')
    .select('messageId')
    .where('messageId', '=', message.id)
    .where('userId', '=', actor.userId)
    .executeTakeFirst();
  const stage = chatMessageStage({
    note: message.event !== null,
    deleted: message.deletedAt !== null,
    taken: true,
    refused: false,
  });
  // Sent twice, a star that already stands is not a change.
  if (stage === 'sent' && (was !== undefined) === starred) return;
  const refusal = chatMessageStep(stage, starred ? 'star' : 'unstar', {
    mine: message.authorId === actor.userId,
    edited: message.editedAt !== null,
    age: now - Number(message.receivedAt),
    voice: false,
    starred: was !== undefined,
  });
  if (refusal !== null) throw new Refused(refusal === 'impossible' ? 'notAllowed' : refusal);
  if (starred) {
    await db
      .insertInto('chatStars')
      .values({
        messageId: message.id,
        userId: actor.userId,
        tenantId: actor.tenantId,
        starredAt: String(now),
      })
      .execute();
  } else {
    await db
      .deleteFrom('chatStars')
      .where('messageId', '=', message.id)
      .where('userId', '=', actor.userId)
      .execute();
  }
  // The person's other devices hear of it with the message; the others' see no difference in it.
  await sendAgain(db, actor.tenantId, [message.id]);
}

/**
 * Keeps a conversation at the top of the person's own list, or lets it go. One they may no longer
 * read takes no place among the most they keep there.
 */
async function keepOnTop(
  db: TenantDb,
  actor: ChatActor,
  now: number,
  conversationId: string,
  top: boolean,
): Promise<void> {
  const conversation = await mustRead(db, actor, conversationId);
  const own = await ownConversations(db, actor.userId, await storesOf(db, actor.userId));
  const rows = await db
    .selectFrom('chatTops')
    .select('conversationId')
    .where('userId', '=', actor.userId)
    .execute();
  const kept = rows.map((row) => row.conversationId);
  if (kept.includes(conversation.id) === top) return;
  if (!top) {
    await db
      .deleteFrom('chatTops')
      .where('conversationId', '=', conversation.id)
      .where('userId', '=', actor.userId)
      .execute();
  } else {
    const gone = kept.filter((id) => !own.has(id));
    if (kept.length - gone.length >= CHAT_TOPS_MAX) throw new Refused('notAllowed');
    if (gone.length > 0) {
      await db
        .deleteFrom('chatTops')
        .where('userId', '=', actor.userId)
        .where('conversationId', 'in', gone)
        .execute();
    }
    await db
      .insertInto('chatTops')
      .values({
        conversationId: conversation.id,
        userId: actor.userId,
        tenantId: actor.tenantId,
        toppedAt: String(now),
      })
      .execute();
  }
  // The person's other devices hear of it with the conversation.
  await touch(db, actor, conversation.id);
}

/**
 * Refuses a change to a conversation that the person's place in it does not allow (schemas
 * chat-machine.ts). Returns its present members, which the change goes on to use.
 */
/**
 * What a message is sent with, each named once and bound to the device sending it. A message says
 * something: text, a card, a place, or at least one photo. A photo comes from a device, which uploads it, so a
 * browser session with no device sends text only.
 */
function sentWith(
  actor: ChatActor,
  change: {
    readonly body: string;
    readonly media: readonly ChatAttachment[];
    readonly card: ChatCardRef | null;
    readonly location: ChatLocation | null;
  },
): (ChatAttachment & { readonly deviceId: string })[] {
  // A place stands alone in its message, with words beside it or none.
  if (change.location !== null && (change.media.length > 0 || change.card !== null)) {
    throw new Refused('notAllowed');
  }
  if (change.media.length === 0) {
    if (change.body.trim() === '' && change.card === null && change.location === null)
      throw new Refused('notAllowed');
    return [];
  }
  // A card stands alone in its message, with words beside it or none.
  if (change.card !== null) throw new Refused('notAllowed');
  const { deviceId } = actor;
  if (deviceId === null) throw new Refused('notAllowed');
  if (new Set(change.media.map((item) => item.mediaId)).size !== change.media.length) {
    throw new Refused('notAllowed');
  }
  // A voice note is the whole message: no words, no photo and no second note beside it.
  if (
    change.media.some((item) => item.kind === 'audio') &&
    (change.media.length > 1 || change.body.trim() !== '')
  ) {
    throw new Refused('notAllowed');
  }
  // A video or a document stands alone in its message, with words beside it or none.
  if (
    change.media.some((item) => item.kind === 'video' || item.kind === 'file') &&
    change.media.length > 1
  ) {
    throw new Refused('notAllowed');
  }
  return change.media.map((item) => ({ ...item, deviceId }));
}

/**
 * A message's file and the upload it names (`a`, `f`) are the same file: from one device, of one
 * type, size and content. What a message calls a file is what its readers open it as.
 */
const SAME_FILE = sql<boolean>`
  f.id = a.media_id AND f.device_id = a.device_id AND f.mime_type = a.mime
  AND f.sha256 = a.sha256 AND f.byte_size = a.size_bytes
`;

/**
 * Refuses a message that calls a file something else than its upload does, where that has begun. One
 * uploaded later opens for nobody unless it is the file its message says (`SAME_FILE`).
 */
async function mustBeUploaded(
  db: TenantDb,
  media: readonly (ChatAttachment & { readonly deviceId: string })[],
): Promise<void> {
  if (media.length === 0) return;
  const uploads = await db
    .selectFrom('media')
    .select(['id', 'deviceId', 'mimeType', 'sha256', 'byteSize'])
    .where(
      'id',
      'in',
      media.map((item) => item.mediaId),
    )
    .execute();
  for (const item of media) {
    const upload = uploads.find((row) => row.id === item.mediaId && row.deviceId === item.deviceId);
    if (
      upload !== undefined &&
      (upload.mimeType !== item.mime ||
        upload.sha256 !== item.sha256 ||
        Number(upload.byteSize) !== item.sizeBytes)
    ) {
      throw new Refused('notAllowed');
    }
  }
}

/**
 * What a message sent on from another conversation carries: the original's own words, files and
 * card as they are now, read from the server's records and never from the device that asks. Only
 * someone who may read the original now sends it on, and not once it is deleted. Each file stays
 * bound to the device that uploaded it, which is what lets its new readers open it.
 */
async function mustForward(
  db: TenantDb,
  actor: ChatActor,
  messageId: string,
): Promise<{
  readonly body: string;
  readonly media: (ChatAttachment & { readonly deviceId: string })[];
  readonly card: ChatCardRef | null;
  readonly location: ChatLocation | null;
}> {
  const message = await db
    .selectFrom('chatMessages')
    .select([
      'id',
      'conversationId',
      'authorId',
      'body',
      'event',
      'deletedAt',
      'cardKind',
      'cardId',
      ...LOCATION_COLUMNS,
    ])
    .where('id', '=', messageId)
    .executeTakeFirst();
  // One they may not read is answered as one that is not there.
  if (message === undefined || (await readable(db, actor, message.conversationId)) === null) {
    throw new Refused('notFound');
  }
  const refusal = chatMessageStep(
    chatMessageStage({
      note: message.event !== null,
      deleted: message.deletedAt !== null,
      taken: true,
      refused: false,
    }),
    'forward',
    { mine: message.authorId === actor.userId, edited: false, age: 0, voice: false },
  );
  if (refusal !== null) throw new Refused(refusal === 'impossible' ? 'notAllowed' : refusal);
  const uploaders = await db
    .selectFrom('chatMessageMedia')
    .select(['mediaId', 'deviceId'])
    .where('messageId', '=', message.id)
    .execute();
  const deviceOf = new Map(uploaders.map((row) => [row.mediaId, row.deviceId]));
  const media = ((await mediaOf(db, [message])).get(message.id) ?? []).flatMap((item) => {
    const deviceId = deviceOf.get(item.mediaId);
    return deviceId === undefined ? [] : [{ ...item, deviceId }];
  });
  const kind = CHAT_CARD_KINDS.find((known) => known === message.cardKind);
  return {
    body: message.body,
    media,
    card: kind === undefined || message.cardId === null ? null : { kind, id: message.cardId },
    location: locationOf(message),
  };
}

/**
 * A person sends as a card only a record they may read themselves: a servisan of a store where
 * they read servisan, an item when they read Barang anywhere. A record that is not there is
 * refused the same way, so a card tells nobody whether an id exists.
 */
async function mustSendCard(db: TenantDb, actor: ChatActor, card: ChatCardRef): Promise<void> {
  const [face] = await CARD_READ[card.kind].faces(db, [card.id]);
  if (face === undefined) throw new Refused('notAllowed');
  const { storeIds } = await storesGranting(db, {
    userId: actor.userId,
    tenantId: actor.tenantId,
    permissionId: CARD_READ[card.kind].permission,
  });
  // A record every store shares is read by whoever holds the permission anywhere.
  const may =
    face.readAt === null
      ? storeIds.length > 0
      : face.readAt.some((storeId) => storeIds.includes(storeId));
  if (!may) throw new Refused('notAllowed');
}

/** A record as a card shows it to everyone, and the stores whose readers may read it whole. */
interface CardFace {
  readonly id: string;
  readonly title: string;
  readonly storeId: string | null;
  /** Null for a record every store shares. */
  readonly readAt: readonly string[] | null;
}

/**
 * Each kind of card: the permission that reads its record, and its face. A face names the record
 * by what is safe for every reader of the message: a number, or an item's name. A customer has no
 * such name, so the card of one says only that it is a customer of a store.
 */
const CARD_READ: Record<
  ChatCardKind,
  {
    readonly permission: string;
    readonly faces: (db: TenantDb, ids: readonly string[]) => Promise<readonly CardFace[]>;
  }
> = {
  'repair.ticket': {
    permission: REPAIR_PERMISSION.read,
    faces: async (db, ids) =>
      (
        await db
          .selectFrom('repairTickets')
          .select(['id', 'ticketNumber', 'storeId'])
          .where('id', 'in', ids)
          .execute()
      ).map((row) => ({
        id: row.id,
        title: row.ticketNumber,
        storeId: row.storeId,
        readAt: [row.storeId],
      })),
  },
  'inventory.item': {
    permission: INVENTORY_PERMISSION.read,
    faces: async (db, ids) =>
      (
        await db
          .selectFrom('inventoryItems')
          .select(['id', 'name'])
          .where('id', 'in', ids)
          .execute()
      ).map((row) => ({ id: row.id, title: row.name, storeId: null, readAt: null })),
  },
  'repair.customer': {
    permission: REPAIR_PERMISSION.read,
    faces: async (db, ids) =>
      (
        await db
          .selectFrom('repairCustomers')
          .select(['id', 'storeId'])
          .where('id', 'in', ids)
          .execute()
      ).map((row) => ({ id: row.id, title: '', storeId: row.storeId, readAt: [row.storeId] })),
  },
  'sales.sale': {
    permission: SALES_PERMISSION.read,
    faces: async (db, ids) =>
      (
        await db
          .selectFrom('salesSales')
          .select(['id', 'saleNumber', 'storeId'])
          .where('id', 'in', ids)
          .execute()
      ).map((row) => ({
        id: row.id,
        title: row.saleNumber,
        storeId: row.storeId,
        readAt: [row.storeId],
      })),
  },
  'purchasing.bill': {
    permission: PURCHASING_PERMISSION.bills,
    faces: async (db, ids) =>
      (
        await db
          .selectFrom('purchasingBills')
          .select(['id', 'billNumber', 'storeId'])
          .where('id', 'in', ids)
          .execute()
      ).map((row) => ({
        id: row.id,
        title: row.billNumber,
        storeId: row.storeId,
        readAt: [row.storeId],
      })),
  },
  'inventory.transfer': {
    permission: INVENTORY_PERMISSION.read,
    faces: async (db, ids) =>
      (
        await db
          .selectFrom('inventoryTransfers')
          .select(['id', 'transferNumber', 'storeId', 'toStoreId'])
          .where('id', 'in', ids)
          .execute()
      ).map((row) => ({
        id: row.id,
        title: row.transferNumber,
        // Sent from this store; the store it goes to reads it too.
        storeId: row.storeId,
        readAt: [row.storeId, row.toStoreId],
      })),
  },
};

async function mustStep(
  db: TenantDb,
  actor: ChatActor,
  conversation: ConversationRow,
  step: ChatGroupStep,
) {
  const members = await membersOf(db, conversation.id);
  const stage = chatMemberStage(members.find((member) => member.userId === actor.userId) ?? null);
  const refusal = chatGroupStep(conversation.kind, stage, step);
  if (refusal !== null) throw new Refused(refusal);
  return members;
}

const LOCATION_COLUMNS = ['locationLat', 'locationLng', 'locationAccuracy'] as const;

export const MESSAGE_COLUMNS = [
  'id',
  'conversationId',
  'seq',
  'authorId',
  'body',
  'event',
  'replyTo',
  'sentAt',
  'receivedAt',
  'editedAt',
  'deletedAt',
  'changeSeq',
  'cardKind',
  'cardId',
  'announcement',
  'forwarded',
  ...LOCATION_COLUMNS,
] as const;

/** The first level of app (schemas `CHAT_LEVEL`) that can read each line the app writes itself. */
const EVENT_LEVEL: Record<ChatEvent['event'], number> = {
  created: 0,
  renamed: 0,
  added: 0,
  removed: 0,
  left: 0,
  pinned: 1,
  admin: 2,
};
const EVENTS = Object.keys(EVENT_LEVEL) as ChatEvent['event'][];

/**
 * Whether an app of this level can read the line: asked in the query, so a page it reads holds as
 * many lines as it asked for. `readableAt` then cuts what the lines hold.
 */
const lineReadableAt = (level: number) => {
  const beyond = EVENTS.filter((event) => EVENT_LEVEL[event] > level);
  return beyond.length === 0
    ? sql<boolean>`true`
    : sql<boolean>`coalesce(event ->> 'event', '') <> ALL (${beyond}::text[])`;
};

/** Where the writer of a message was, as they sent it; null where it carries no place. */
export function locationOf(row: {
  readonly locationLat: number | null;
  readonly locationLng: number | null;
  readonly locationAccuracy: number | null;
}): ChatLocation | null {
  const { locationLat: lat, locationLng: lng, locationAccuracy: accuracyMeters } = row;
  return lat === null || lng === null || accuracyMeters === null
    ? null
    : { lat, lng, accuracyMeters };
}

/** The messages an app of this level can read (schemas `CHAT_LEVEL`). */
export function readableAt<
  M extends Pick<
    ChatMessage,
    'event' | 'reactions' | 'body' | 'media' | 'arriving' | 'lost' | 'location'
  >,
>(level: number, messages: readonly M[]): M[] {
  // What level 3 brought (`lost`) is left out by an app that lacks it.
  if (level >= 2) return [...messages];
  const read = messages
    .filter((message) => message.event === null || EVENT_LEVEL[message.event.event] <= level)
    .map(inOlderWords);
  if (level >= 1) return read;
  return read.map((message) => ({
    ...message,
    reactions: message.reactions.filter(({ emoji }) =>
      CHAT_REACTIONS.some((known) => known === emoji),
    ),
  }));
}

/** A message whose document or place an app below level 2 lacks, saying in words what it carries. */
function inOlderWords<
  M extends Pick<ChatMessage, 'body' | 'media' | 'arriving' | 'lost' | 'location'>,
>(message: M): M {
  const { media, location } = message;
  const files = media.filter((item) => item.kind === 'file' && item.mime !== 'application/pdf');
  if (files.length === 0 && location === null) return message;
  const carried = [
    ...files.map((item) => (item.kind === 'file' ? item.name : '')),
    ...(location === null ? [] : [mapsUrl(location)]),
  ];
  const kept = media.filter((item) => !files.includes(item));
  return {
    ...message,
    body: [message.body, ...carried]
      .filter((part) => part !== '')
      .join('\n')
      .slice(0, CHAT_BODY_MAX),
    media: kept,
    arriving: message.arriving.filter((id) => kept.some((item) => item.mediaId === id)),
    lost: message.lost.filter((id) => kept.some((item) => item.mediaId === id)),
    location: null,
  };
}

/**
 * The words of an edit as the person wrote them: an app below level 2 edits the words `inOlderWords`
 * gave it, which end with the name or the link of what the message carries.
 */
async function editedWords(
  db: TenantDb,
  message: {
    readonly id: string;
    readonly deletedAt: string | null;
    readonly body: string;
  } & Parameters<typeof locationOf>[0],
  words: string,
): Promise<string> {
  const was = {
    body: message.body,
    media: (await mediaOf(db, [message])).get(message.id) ?? [],
    arriving: [],
    lost: [],
    location: locationOf(message),
  };
  const added = inOlderWords(was).body.slice(was.body.length).replace(/^\n/, '');
  if (added === '') return words;
  if (words === added) return '';
  return words.endsWith(`\n${added}`) ? words.slice(0, -added.length - 1) : words;
}

/** What each of these messages was sent with, in order. A deleted message's is not read. */
export async function mediaOf(
  db: TenantDb,
  rows: readonly { readonly id: string; readonly deletedAt: string | null }[],
): Promise<Map<string, ChatAttachment[]>> {
  const ids = rows.filter((row) => row.deletedAt === null).map((row) => row.id);
  const found = new Map<string, ChatAttachment[]>();
  if (ids.length === 0) return found;
  const items = await db
    .selectFrom('chatMessageMedia')
    .select(['messageId', 'mediaId', 'kind', 'mime', 'sha256', 'sizeBytes', 'durationMs', 'name'])
    .where('messageId', 'in', ids)
    .orderBy('messageId')
    .orderBy('position')
    .execute();
  for (const item of items) {
    const list = found.get(item.messageId) ?? [];
    list.push(
      zChatAttachment.parse({
        kind: item.kind,
        mediaId: item.mediaId,
        sha256: item.sha256,
        mime: item.mime,
        sizeBytes: Number(item.sizeBytes),
        ...(item.kind === 'audio' || item.kind === 'video' ? { durationMs: item.durationMs } : {}),
        ...(item.kind === 'file' ? { name: item.name } : {}),
      }),
    );
    found.set(item.messageId, list);
  }
  return found;
}

/**
 * The card of each of these messages, as every reader may see it (`CARD_READ`). A deleted
 * message's is not read.
 */
export async function cardsOf(
  db: TenantDb,
  rows: readonly {
    readonly id: string;
    readonly deletedAt: string | null;
    readonly cardKind: string | null;
    readonly cardId: string | null;
  }[],
): Promise<Map<string, ChatCard>> {
  const found = new Map<string, ChatCard>();
  const live = rows.filter((row) => row.deletedAt === null && row.cardId !== null);
  await Promise.all(
    CHAT_CARD_KINDS.map(async (kind) => {
      const of = live.filter((row) => row.cardKind === kind);
      if (of.length === 0) return;
      const faces = new Map(
        (await CARD_READ[kind].faces(db, [...new Set(of.map((row) => row.cardId ?? ''))])).map(
          (face) => [face.id, face],
        ),
      );
      for (const row of of) {
        const face = faces.get(row.cardId ?? '');
        if (face !== undefined) {
          found.set(row.id, { kind, id: face.id, title: face.title, storeId: face.storeId });
        }
      }
    }),
  );
  return found;
}

/**
 * Whether this person may open a file as something sent in chat: a message they may read now, not
 * deleted, names it as the file it is, and it came from the device that uploaded the file. So a
 * message naming a photo another device took, or calling a file another kind, opens nothing, to its
 * sender or anyone.
 */
export async function chatMediaReadable(
  db: TenantDb,
  actor: ChatActor,
  media: { readonly id: string; readonly deviceId: string },
): Promise<'member' | 'overseer' | null> {
  const named = await db
    .selectFrom('chatMessageMedia as a')
    .innerJoin('chatMessages as m', 'm.id', 'a.messageId')
    .innerJoin('media as f', (join) => join.on(SAME_FILE))
    .select(['m.conversationId', 'm.deletedAt'])
    .where('f.id', '=', media.id)
    .where('f.deviceId', '=', media.deviceId)
    .execute();
  const live = named.filter((row) => row.deletedAt === null);
  for (const conversationId of new Set(live.map((row) => row.conversationId))) {
    if ((await readable(db, actor, conversationId)) !== null) return 'member';
  }
  // An owner looking over the chats reads what a message held, deleted or not.
  if (named.length === 0) return null;
  const scope = await overseerScope(db, actor);
  if (scope === null) return null;
  const within = await overseenIds(db, scope, [...new Set(named.map((row) => row.conversationId))]);
  return within.size > 0 ? 'overseer' : null;
}

/**
 * A file sent in chat is on the server now: the messages naming it are sent to their readers again,
 * no longer waiting for it, and the devices of the people in those conversations are named.
 */
export async function chatMediaArrived(
  db: TenantDb,
  tenantId: string,
  media: { readonly id: string; readonly deviceId: string },
  now: number,
): Promise<string[]> {
  // A message naming it that is being taken in right now is either seen here or sees the file.
  await lockFeed(db, tenantId);
  await db
    .deleteFrom('mediaGivenUp')
    .where('mediaId', '=', media.id)
    .where('deviceId', '=', media.deviceId)
    .execute();
  return sayAgainOf(db, tenantId, media, now);
}

/**
 * The device that took a file stopped trying to send it: the messages naming it, sent already or
 * later, say so to their readers. Returns the devices to tell; none when that was known already.
 */
export async function chatMediaLost(
  db: TenantDb,
  tenantId: string,
  media: { readonly id: string; readonly deviceId: string },
  now: number,
): Promise<string[]> {
  const known = await db
    .selectFrom('mediaGivenUp')
    .select('mediaId')
    .where('mediaId', '=', media.id)
    .where('deviceId', '=', media.deviceId)
    .executeTakeFirst();
  // Told again each time the app starts: nothing is new.
  if (known !== undefined) return [];
  await lockFeed(db, tenantId);
  const marked = await db
    .insertInto('mediaGivenUp')
    .values({ tenantId, mediaId: media.id, deviceId: media.deviceId, givenUpAt: String(now) })
    .onConflict((oc) => oc.doNothing())
    .returning('mediaId')
    .executeTakeFirst();
  return marked === undefined ? [] : sayAgainOf(db, tenantId, media, now);
}

/** Sends the messages naming a file to their readers again; returns the devices to tell. */
async function sayAgainOf(
  db: TenantDb,
  tenantId: string,
  media: { readonly id: string; readonly deviceId: string },
  now: number,
): Promise<string[]> {
  const named = await db
    .selectFrom('chatMessageMedia as a')
    .innerJoin('chatMessages as m', 'm.id', 'a.messageId')
    .select(['m.id', 'm.conversationId'])
    .distinct()
    .where('a.mediaId', '=', media.id)
    .where('a.deviceId', '=', media.deviceId)
    .where('m.deletedAt', 'is', null)
    .execute();
  if (named.length === 0) return [];
  await sendAgain(
    db,
    tenantId,
    named.map((row) => row.id),
  );
  return chatDevices(
    db,
    named.map((row) => row.conversationId),
    now,
  );
}

/**
 * The devices that hold these conversations now: the own phone and browser of each person in one,
 * and the shared devices such a person is signed in on. Only they are told that something in a
 * conversation moved.
 */
export async function chatDevices(
  db: TenantDb,
  conversationIds: readonly string[],
  now: number,
): Promise<string[]> {
  const people = new Set<string>();
  if (conversationIds.length > 0) {
    const rows = await db
      .selectFrom('chatConversations')
      .select(CONVERSATION_COLUMNS)
      .where('id', 'in', [...new Set(conversationIds)])
      .execute();
    for (const row of rows) {
      for (const userId of await presentIn(db, conversationRow(row))) people.add(userId);
    }
  }
  if (people.size === 0) return [];
  const [own, signedIn] = await Promise.all([
    db
      .selectFrom('devices')
      .select('id')
      .where('status', '=', 'active')
      .where('personalUserId', 'in', [...people])
      .execute(),
    db
      .selectFrom('personSessions as s')
      .innerJoin('devices as d', 'd.id', 's.deviceId')
      .select('d.id')
      .where('d.status', '=', 'active')
      .where('s.userId', 'in', [...people])
      .where('s.revokedAt', 'is', null)
      .where('s.expiresAt', '>', String(now))
      .execute(),
  ]);
  return [...new Set([...own, ...signedIn].map((row) => row.id))];
}

/**
 * Which of these messages' files are not on the server yet, or are not what the message says, and
 * which of those never will be.
 */
async function arrivingOf(
  db: TenantDb,
  rows: readonly { readonly id: string; readonly deletedAt: string | null }[],
): Promise<Map<string, { mediaId: string; lost: boolean }[]>> {
  const ids = rows.filter((row) => row.deletedAt === null).map((row) => row.id);
  const found = new Map<string, { mediaId: string; lost: boolean }[]>();
  if (ids.length === 0) return found;
  const items = await db
    .selectFrom('chatMessageMedia as a')
    .leftJoin('media as f', (join) => join.on(SAME_FILE).on('f.status', '=', 'complete'))
    .leftJoin('mediaGivenUp as g', (join) =>
      join.onRef('g.mediaId', '=', 'a.mediaId').onRef('g.deviceId', '=', 'a.deviceId'),
    )
    .select(['a.messageId', 'a.mediaId', 'g.givenUpAt'])
    .where('a.messageId', 'in', ids)
    .where('f.id', 'is', null)
    .orderBy('a.position')
    .execute();
  for (const { messageId, mediaId, givenUpAt } of items) {
    found.set(messageId, [...(found.get(messageId) ?? []), { mediaId, lost: givenUpAt !== null }]);
  }
  return found;
}

/**
 * What each of these messages answers, for a device that does not hold it. Read only within the
 * message's own conversation, so it says nothing its reader could not scroll to.
 */
async function quotesOf(
  db: TenantDb,
  rows: readonly {
    readonly id: string;
    readonly conversationId: string;
    readonly replyTo: string | null;
    readonly deletedAt: string | null;
  }[],
): Promise<Map<string, ChatQuote>> {
  const answers = rows.filter((row) => row.deletedAt === null && row.replyTo !== null);
  const found = new Map<string, ChatQuote>();
  if (answers.length === 0) return found;
  const said = await saidIn(
    db,
    answers.map((row) => row.replyTo ?? ''),
  );
  for (const row of answers) {
    const original = said.get(row.replyTo ?? '');
    if (original?.conversationId === row.conversationId) found.set(row.id, original.quote);
  }
  return found;
}

/** These messages in short, each with where it was said. */
async function saidIn(
  db: TenantDb,
  messageIds: readonly string[],
): Promise<
  Map<string, { readonly conversationId: string; readonly seq: number; readonly quote: ChatQuote }>
> {
  if (messageIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('chatMessages')
    .select([
      'id',
      'conversationId',
      'seq',
      'authorId',
      'body',
      'deletedAt',
      'cardKind',
      'cardId',
      'locationLat',
    ])
    .where('id', 'in', [...new Set(messageIds)])
    .execute();
  const [media, cards] = await Promise.all([mediaOf(db, rows), cardsOf(db, rows)]);
  return new Map(
    rows.map((row) => {
      const deleted = row.deletedAt !== null;
      const carried = media.get(row.id) ?? [];
      const quote: ChatQuote = {
        id: row.id,
        authorId: row.authorId,
        body: deleted ? '' : [...row.body].slice(0, CHAT_QUOTE_TEXT_MAX).join(''),
        photos: carried.filter((item) => item.kind === 'image').length,
        voice: carried.some((item) => item.kind === 'audio'),
        video: carried.some((item) => item.kind === 'video'),
        file: carried.find((item) => item.kind === 'file')?.name ?? null,
        card: cards.get(row.id) ?? null,
        location: !deleted && row.locationLat !== null,
        deleted,
      };
      return [row.id, { conversationId: row.conversationId, seq: Number(row.seq), quote }];
    }),
  );
}

/** The messages each of these conversations keeps at its top, the last pinned first. */
async function pinsOf(
  db: TenantDb,
  conversationIds: readonly string[],
): Promise<Map<string, ChatPin[]>> {
  const rows = await db
    .selectFrom('chatPins')
    .select(['conversationId', 'messageId'])
    .where('conversationId', 'in', conversationIds)
    .orderBy('pinSeq', 'desc')
    .execute();
  const said = await saidIn(
    db,
    rows.map((row) => row.messageId),
  );
  const found = new Map<string, ChatPin[]>();
  for (const row of rows) {
    const message = said.get(row.messageId);
    if (message === undefined) continue;
    const list = found.get(row.conversationId) ?? [];
    list.push({ seq: message.seq, message: message.quote });
    found.set(row.conversationId, list);
  }
  return found;
}

/** What messages carry beside their own row, by message. */
interface MessageParts {
  readonly arriving: ReadonlyMap<string, { readonly mediaId: string; readonly lost: boolean }[]>;
  readonly quotes: ReadonlyMap<string, ChatQuote>;
  readonly media: ReadonlyMap<string, ChatAttachment[]>;
  readonly cards: ReadonlyMap<string, ChatCard>;
  readonly locations: ReadonlyMap<string, ChatLocation>;
  readonly reactions: ReadonlyMap<string, ChatReaction[]>;
  readonly mentions: ReadonlyMap<string, string[]>;
  readonly acks: ReadonlyMap<string, string[]>;
  readonly tasks: ReadonlyMap<string, ChatTask>;
  /** Those the reader starred; null where nobody's stars are asked for. */
  readonly stars: ReadonlySet<string> | null;
}

/** The task each of these messages was made into. A deleted message's is not read. */
async function tasksOf(
  db: TenantDb,
  rows: readonly { readonly id: string; readonly deletedAt: string | null }[],
): Promise<Map<string, ChatTask>> {
  const ids = rows.filter((row) => row.deletedAt === null).map((row) => row.id);
  const found = new Map<string, ChatTask>();
  if (ids.length === 0) return found;
  const items = await db
    .selectFrom('chatTasks')
    .select(['messageId', 'assigneeId', 'createdBy', 'dueDay', 'doneAt'])
    .where('messageId', 'in', ids)
    .execute();
  for (const item of items) {
    found.set(item.messageId, {
      assigneeId: item.assigneeId,
      createdBy: item.createdBy,
      dueDay: item.dueDay,
      doneAt: item.doneAt === null ? null : Number(item.doneAt),
    });
  }
  return found;
}

/**
 * The person's list of tasks: theirs to do and the ones they asked of others, in conversations
 * they may still read, open or finished lately. A deleted message's task is on no list.
 */
async function taskList(
  db: TenantDb,
  actor: ChatActor,
  visible: readonly string[],
  now: number,
): Promise<ChatTaskEntry[]> {
  if (visible.length === 0) return [];
  const rows = await db
    .selectFrom('chatTasks')
    .innerJoin('chatMessages', 'chatMessages.id', 'chatTasks.messageId')
    .select([
      'chatTasks.messageId as messageId',
      'chatTasks.conversationId as conversationId',
      'chatTasks.assigneeId as assigneeId',
      'chatTasks.createdBy as createdBy',
      'chatTasks.dueDay as dueDay',
      'chatTasks.doneAt as doneAt',
      'chatTasks.createdAt as createdAt',
      'chatMessages.body as body',
    ])
    .where('chatTasks.conversationId', 'in', visible)
    .where('chatMessages.deletedAt', 'is', null)
    .where((eb) =>
      eb.or([
        eb('chatTasks.assigneeId', '=', actor.userId),
        eb('chatTasks.createdBy', '=', actor.userId),
      ]),
    )
    .where((eb) =>
      eb.or([
        eb('chatTasks.doneAt', 'is', null),
        eb('chatTasks.doneAt', '>', String(now - CHAT_TASK_DONE_KEPT_MS)),
      ]),
    )
    .orderBy('chatTasks.createdAt', 'desc')
    .orderBy('chatTasks.messageId')
    .limit(CHAT_TASKS_MAX)
    .execute();
  return rows.map((row) => ({
    messageId: row.messageId,
    conversationId: row.conversationId,
    assigneeId: row.assigneeId,
    createdBy: row.createdBy,
    dueDay: row.dueDay,
    doneAt: row.doneAt === null ? null : Number(row.doneAt),
    createdAt: Number(row.createdAt),
    text: row.body.slice(0, CHAT_TASK_TEXT_MAX),
  }));
}

/** The most tasks one answer lists; a list that long is trimmed to its newest. */
const CHAT_TASKS_MAX = 300;

/** Who confirmed each of these announcements, in the order they did. A deleted one's is not read. */
async function acksOf(
  db: TenantDb,
  rows: readonly { readonly id: string; readonly deletedAt: string | null }[],
): Promise<Map<string, string[]>> {
  const ids = rows.filter((row) => row.deletedAt === null).map((row) => row.id);
  const found = new Map<string, string[]>();
  if (ids.length === 0) return found;
  const items = await db
    .selectFrom('chatMessageAcks')
    .select(['messageId', 'userId'])
    .where('messageId', 'in', ids)
    .orderBy('ackedAt')
    .orderBy('userId')
    .execute();
  for (const item of items) {
    const list = found.get(item.messageId) ?? [];
    list.push(item.userId);
    found.set(item.messageId, list);
  }
  return found;
}

/** The people each of these messages names. A deleted message's are not read. */
async function mentionsOf(
  db: TenantDb,
  rows: readonly { readonly id: string; readonly deletedAt: string | null }[],
): Promise<Map<string, string[]>> {
  const ids = rows.filter((row) => row.deletedAt === null).map((row) => row.id);
  const found = new Map<string, string[]>();
  if (ids.length === 0) return found;
  const items = await db
    .selectFrom('chatMessageMentions')
    .select(['messageId', 'userId'])
    .where('messageId', 'in', ids)
    .orderBy('userId')
    .execute();
  for (const item of items) {
    const list = found.get(item.messageId) ?? [];
    list.push(item.userId);
    found.set(item.messageId, list);
  }
  return found;
}

/** Who reacted to each of these messages, in the order they did. A deleted message's is not read. */
async function reactionsOf(
  db: TenantDb,
  rows: readonly { readonly id: string; readonly deletedAt: string | null }[],
): Promise<Map<string, ChatReaction[]>> {
  const ids = rows.filter((row) => row.deletedAt === null).map((row) => row.id);
  const found = new Map<string, ChatReaction[]>();
  if (ids.length === 0) return found;
  const items = await db
    .selectFrom('chatMessageReactions')
    .select(['messageId', 'userId', 'emoji'])
    .where('messageId', 'in', ids)
    .orderBy('reactedAt')
    .orderBy('userId')
    .execute();
  for (const item of items) {
    const reaction = zChatReaction.safeParse({ userId: item.userId, emoji: item.emoji });
    if (!reaction.success) continue;
    const list = found.get(item.messageId) ?? [];
    list.push(reaction.data);
    found.set(item.messageId, list);
  }
  return found;
}

type PartRow = Parameters<typeof cardsOf>[1][number] &
  Parameters<typeof quotesOf>[1][number] &
  Parameters<typeof locationOf>[0];

/** The messages among these that the person starred. A deleted one has no star. */
async function starsOf(
  db: TenantDb,
  rows: readonly { readonly id: string }[],
  readerId: string,
): Promise<ReadonlySet<string>> {
  if (rows.length === 0) return new Set();
  const stars = await db
    .selectFrom('chatStars')
    .select('messageId')
    .where('userId', '=', readerId)
    .where(
      'messageId',
      'in',
      rows.map((row) => row.id),
    )
    .execute();
  return new Set(stars.map((star) => star.messageId));
}

export async function partsOf(
  db: TenantDb,
  rows: readonly PartRow[],
  /** Whose stars the messages carry: who reads them as one of the conversation's people. */
  readerId?: string,
): Promise<MessageParts> {
  const [media, arriving, quotes, cards, reactions, mentions, acks, tasks, stars] =
    await Promise.all([
      mediaOf(db, rows),
      arrivingOf(db, rows),
      quotesOf(db, rows),
      cardsOf(db, rows),
      reactionsOf(db, rows),
      mentionsOf(db, rows),
      acksOf(db, rows),
      tasksOf(db, rows),
      readerId === undefined ? null : starsOf(db, rows, readerId),
    ]);
  // A deleted message's is not read.
  const locations = new Map(
    rows.flatMap((row): [string, ChatLocation][] => {
      const location = row.deletedAt === null ? locationOf(row) : null;
      return location === null ? [] : [[row.id, location]];
    }),
  );
  return { media, arriving, quotes, cards, locations, reactions, mentions, acks, tasks, stars };
}

export function wireMessage(
  row: {
    id: string;
    conversationId: string;
    seq: string;
    authorId: string;
    body: string;
    event: unknown;
    replyTo: string | null;
    sentAt: string;
    receivedAt: string;
    editedAt: string | null;
    deletedAt: string | null;
    announcement: boolean;
    forwarded: boolean;
  },
  {
    media,
    arriving,
    quotes,
    cards,
    locations,
    reactions,
    mentions,
    acks,
    tasks,
    stars,
  }: MessageParts,
): ChatMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    seq: Number(row.seq),
    authorId: row.authorId,
    body: row.body,
    media: media.get(row.id) ?? [],
    arriving: (arriving.get(row.id) ?? []).map((file) => file.mediaId),
    lost: (arriving.get(row.id) ?? []).flatMap((file) => (file.lost ? [file.mediaId] : [])),
    card: cards.get(row.id) ?? null,
    location: locations.get(row.id) ?? null,
    event: row.event === null ? null : zChatEvent.parse(row.event),
    reactions: reactions.get(row.id) ?? [],
    mentions: mentions.get(row.id) ?? [],
    announcement: row.announcement,
    forwarded: row.forwarded,
    ...(stars === null ? {} : { starred: stars.has(row.id) }),
    acks: acks.get(row.id) ?? [],
    task: tasks.get(row.id) ?? null,
    replyTo: row.replyTo,
    quote: quotes.get(row.id) ?? null,
    sentAt: Number(row.sentAt),
    receivedAt: Number(row.receivedAt),
    editedAt: row.editedAt === null ? null : Number(row.editedAt),
    deletedAt: row.deletedAt === null ? null : Number(row.deletedAt),
  };
}

/** The conversations as the asking person sees them: who is in each, who read how far, what is unread. */
export async function wireConversations(
  db: TenantDb,
  actor: ChatActor,
  rows: readonly ConversationRow[],
): Promise<ChatConversation[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const storeIds = rows.flatMap((row) => (row.storeId === null ? [] : [row.storeId]));
  const [members, staff, reads, unread, mutes, named, marks, pins, tops] = await Promise.all([
    // A one-to-one chat keeps both its people, who name it; a group lists who can still read it.
    db
      .selectFrom('chatMembers as m')
      .innerJoin('chatConversations as c', 'c.id', 'm.conversationId')
      .innerJoin('users as u', 'u.id', 'm.userId')
      .select(['m.conversationId', 'm.userId', 'm.admin', 'u.status'])
      .where('m.conversationId', 'in', ids)
      .where('m.leftAt', 'is', null)
      .where((eb) => eb.or([eb('c.kind', '=', 'direct'), eb('u.status', '=', 'active')]))
      .orderBy('m.joinedAt')
      .orderBy('m.userId')
      .execute(),
    storeIds.length === 0
      ? []
      : db
          .selectFrom('userStores')
          .innerJoin('users', 'users.id', 'userStores.userId')
          .select(['userStores.storeId as storeId', 'userStores.userId as userId'])
          .where('userStores.storeId', 'in', storeIds)
          .where('users.status', '=', 'active')
          .where('users.isSystem', '=', false)
          .orderBy('userStores.userId')
          .execute(),
    db
      .selectFrom('chatReads')
      .select(['conversationId', 'userId', 'readSeq', 'startSeq'])
      .where('conversationId', 'in', ids)
      .execute(),
    db
      .selectFrom('chatMessages as m')
      .leftJoin('chatReads as r', (join) =>
        join.onRef('r.conversationId', '=', 'm.conversationId').on('r.userId', '=', actor.userId),
      )
      .select((eb) => ['m.conversationId as conversationId', eb.fn.countAll<string>().as('n')])
      .where('m.conversationId', 'in', ids)
      .where('m.authorId', '<>', actor.userId)
      .where('m.event', 'is', null)
      .where('m.deletedAt', 'is', null)
      .where((eb) => eb('m.seq', '>', eb.fn.coalesce('r.readSeq', sql<string>`0`)))
      .groupBy('m.conversationId')
      .execute(),
    db
      .selectFrom('chatMutes')
      .select('conversationId')
      .where('conversationId', 'in', ids)
      .where('userId', '=', actor.userId)
      .execute(),
    db
      .selectFrom('chatMessageMentions as n')
      .innerJoin('chatMessages as m', 'm.id', 'n.messageId')
      .leftJoin('chatReads as r', (join) =>
        join.onRef('r.conversationId', '=', 'm.conversationId').on('r.userId', '=', actor.userId),
      )
      .select((eb) => ['m.conversationId as conversationId', eb.fn.countAll<string>().as('n')])
      .where('n.userId', '=', actor.userId)
      .where('m.conversationId', 'in', ids)
      .where('m.deletedAt', 'is', null)
      .where((eb) => eb('m.seq', '>', eb.fn.coalesce('r.readSeq', sql<string>`0`)))
      .groupBy('m.conversationId')
      .execute(),
    db
      .selectFrom('chatUnreadMarks')
      .select(['conversationId', 'markedAt'])
      .where('conversationId', 'in', ids)
      .where('userId', '=', actor.userId)
      .execute(),
    pinsOf(db, ids),
    db
      .selectFrom('chatTops')
      .select('conversationId')
      .where('conversationId', 'in', ids)
      .where('userId', '=', actor.userId)
      .execute(),
  ]);
  const marked = new Map(marks.map((row) => [row.conversationId, Number(row.markedAt)]));
  const namedOf = new Map(named.map((row) => [row.conversationId, Number(row.n)]));
  const muted = new Set(mutes.map((row) => row.conversationId));
  const topped = new Set(tops.map((row) => row.conversationId));
  const readOf = new Map(
    reads.map((row) => [
      `${row.conversationId}:${row.userId}`,
      { readSeq: Number(row.readSeq), startSeq: Number(row.startSeq) },
    ]),
  );
  const unreadOf = new Map(unread.map((row) => [row.conversationId, Number(row.n)]));
  return rows.map((row) => {
    const people =
      row.kind === 'store'
        ? staff
            .filter((person) => person.storeId === row.storeId)
            .map((person) => ({ userId: person.userId, admin: false, active: true }))
        : members
            .filter((member) => member.conversationId === row.id)
            .map((member) => ({
              userId: member.userId,
              admin: member.admin,
              active: member.status === 'active',
            }));
    return {
      id: row.id,
      kind: row.kind,
      storeId: row.storeId,
      title: row.title,
      createdAt: row.createdAt,
      members: people.map((person) => ({
        ...person,
        ...(readOf.get(`${row.id}:${person.userId}`) ?? { readSeq: 0, startSeq: 0 }),
      })),
      lastSeq: row.lastSeq,
      unread: unreadOf.get(row.id) ?? 0,
      muted: muted.has(row.id),
      top: topped.has(row.id),
      mentioned: namedOf.get(row.id) ?? 0,
      marked: marked.has(row.id),
      markedAt: marked.get(row.id) ?? null,
      pins: pins.get(row.id) ?? [],
    };
  });
}

/** Another value whenever a profile photo of the business was set or taken away. */
async function photosMark(db: TenantDb): Promise<string> {
  const row = await db
    .selectFrom('userPhotos')
    .select((eb) => [eb.fn.countAll<string>().as('count'), eb.fn.max('setAt').as('last')])
    .executeTakeFirstOrThrow();
  return `${row.count}:${String(row.last ?? 0)}`;
}

/**
 * One sync call: take the person's changes in order, then answer with what changed for them since
 * their cursor. A refused change never stops the ones after it; each is answered on its own.
 */
export async function syncChat(
  db: TenantDb,
  actor: ChatActor,
  request: ChatSyncRequest,
  now: number,
  /** What the calling app can read (schemas `CHAT_LEVEL`). */
  level: number,
  /** Told of each message this call newly added, for what follows the commit. */
  onSent?: (sent: ChatSent) => void,
): Promise<ChatSyncResponse> {
  if (request.changes.length > 0) await lockFeed(db, actor.tenantId);
  // Someone deactivated reads and writes nothing, whatever their device still holds.
  if (!(await activePeople(db, [actor.userId])).has(actor.userId)) {
    return {
      results: request.changes.map((change) => ({
        changeId: change.changeId,
        status: 'refused' as const,
        reason: 'notAllowed' as const,
      })),
      conversationIds: [],
      conversations: [],
      messages: [],
      opened: [],
      tasks: [],
      cursor: request.cursor,
      hasMore: false,
    };
  }
  // First, so the person's stores have their conversations before a change writes into one.
  await visibleConversations(db, actor, now);
  const results: ChatChangeResult[] = [];
  for (const change of request.changes) {
    // Its own savepoint, so a refused change leaves nothing half done behind.
    await sql`SAVEPOINT chat_change`.execute(db);
    try {
      const fresh: ChatSent[] = [];
      await applyChange(db, actor, now, change, level, (sent) => fresh.push(sent));
      await sql`RELEASE SAVEPOINT chat_change`.execute(db);
      for (const sent of fresh) onSent?.(sent);
      results.push({ changeId: change.changeId, status: 'ok' });
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      await sql`ROLLBACK TO SAVEPOINT chat_change`.execute(db);
      results.push({ changeId: change.changeId, status: 'refused', reason: error.reason });
    }
  }

  // The head first: what commits between these reads is then past the answered cursor, so the next
  // call brings it. Read after, the cursor would step over a change these rows do not show.
  const head = await headSeq(db, actor.tenantId);
  const visible = await visibleConversations(db, actor, now);
  const ids = [...visible.keys()];
  const wanted = request.want.filter((id) => visible.has(id));

  // A device with no cache yet takes no backlog: it asks for each conversation's newest page.
  const rows =
    ids.length === 0 || request.cursor === 0
      ? []
      : await db
          .selectFrom('chatMessages')
          .select(MESSAGE_COLUMNS)
          .where('conversationId', 'in', ids)
          .where('changeSeq', '>', String(request.cursor))
          .where('changeSeq', '<=', String(head))
          .orderBy('changeSeq')
          .limit(CHAT_PAGE_MAX + 1)
          .execute();
  const hasMore = rows.length > CHAT_PAGE_MAX;
  const page = hasMore ? rows.slice(0, CHAT_PAGE_MAX) : rows;
  const last = page[page.length - 1];
  const cursor = hasMore && last !== undefined ? Number(last.changeSeq) : head;

  const messages = new Map<string, ChatMessage>();
  const pageParts = await partsOf(db, page, actor.userId);
  for (const row of page) messages.set(row.id, wireMessage(row, pageParts));
  for (const id of wanted) {
    const opening = await db
      .selectFrom('chatMessages')
      .select(MESSAGE_COLUMNS)
      .where('conversationId', '=', id)
      .where('changeSeq', '<=', String(head))
      .where(lineReadableAt(level))
      .orderBy('seq', 'desc')
      .limit(CHAT_OPENING_PAGE)
      .execute();
    const openingParts = await partsOf(db, opening, actor.userId);
    for (const row of opening) messages.set(row.id, wireMessage(row, openingParts));
  }

  const changed = [...visible.values()].filter(
    (row) => (row.changeSeq > request.cursor && row.changeSeq <= head) || wanted.includes(row.id),
  );
  return {
    results,
    conversationIds: ids.sort(),
    conversations: await wireConversations(db, actor, changed),
    messages: [...messages.values()],
    opened: wanted,
    tasks: await taskList(db, actor, ids, now),
    photos: await photosMark(db),
    cursor,
    hasMore,
  };
}

/** An older page of a conversation the person may read, newest first. */
/**
 * What a message is found by: its words, the name of a file it carries, the number or name of a
 * record it carries, that it carries a place, in lowercase letters and digits; and, apart from it, what its photos show.
 * Written again whenever the message changes; a deleted message is found by nothing.
 */
async function keepSearchText(db: TenantDb, messageId: string): Promise<void> {
  await sql`
    UPDATE chat_messages m SET search_text = CASE WHEN m.deleted_at IS NOT NULL THEN '' ELSE
      trim(regexp_replace(lower(
        m.body
        || ' ' || coalesce((
          SELECT string_agg(a.name, ' ') FROM chat_message_media a WHERE a.message_id = m.id
        ), '')
        || ' ' || coalesce((SELECT t.ticket_number FROM repair_tickets t WHERE t.id = m.card_id), '')
        || ' ' || coalesce((SELECT i.name FROM inventory_items i WHERE i.id = m.card_id), '')
        || ' ' || coalesce((SELECT s.sale_number FROM sales_sales s WHERE s.id = m.card_id), '')
        || ' ' || coalesce((SELECT b.bill_number FROM purchasing_bills b WHERE b.id = m.card_id), '')
        || ' ' || coalesce((
          SELECT x.transfer_number FROM inventory_transfers x WHERE x.id = m.card_id
        ), '')
        || CASE WHEN m.location_lat IS NULL THEN '' ELSE ${` ${CHAT_LOCATION_WORDS}`} END
      ), '[^a-z0-9]+', ' ', 'g'))
    END,
    photo_text = CASE WHEN m.deleted_at IS NOT NULL THEN '' ELSE coalesce((
      SELECT trim(regexp_replace(lower(string_agg(p.text, ' ')), '[^a-z0-9]+', ' ', 'g'))
      FROM chat_message_media a
      JOIN chat_photo_texts p ON p.media_id = a.media_id AND p.device_id = a.device_id
      WHERE a.message_id = m.id
    ), '') END
    WHERE m.id = ${messageId}
  `.execute(db);
}

/** Keeps what a photo shows, for every message it was sent with. */
export async function describeChatPhoto(
  db: TenantDb,
  tenantId: string,
  photo: { readonly mediaId: string; readonly deviceId: string },
  text: string,
  now: number,
): Promise<void> {
  // A message sending the photo again is either seen here, or sees the description.
  await lockFeed(db, tenantId);
  await db
    .updateTable('chatPhotoTexts')
    .set({ state: 'done', text, at: String(now) })
    .where('mediaId', '=', photo.mediaId)
    .execute();
  const sentWith = await db
    .selectFrom('chatMessageMedia')
    .select('messageId')
    .distinct()
    .where('mediaId', '=', photo.mediaId)
    .where('deviceId', '=', photo.deviceId)
    .execute();
  for (const { messageId } of sentWith) await keepSearchText(db, messageId);
}

/** How alike a typed word and a word of a message must be to count (pg_trgm word similarity). */
const SEARCH_ALIKE = 0.45;

/** Words past these change no answer and only cost the database. */
const SEARCH_WORDS_MAX = 8;

/** The words of a search as `search_text` holds them. */
export const searchWords = (text: string): string[] =>
  normalizeText(text)
    .split(' ')
    .filter((word) => word !== '')
    .slice(0, SEARCH_WORDS_MAX);

/** Sets how alike counts for the rest of the transaction; {@link hasWord} needs it. */
export async function matchLoosely(db: TenantDb): Promise<void> {
  await sql`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(SEARCH_ALIKE)}, true)`.execute(
    db,
  );
}

/** The spellings a word is looked for by: its own, and folded (Djoko and Joko). */
const spellingsOf = (word: string): string[] => [...new Set([word, foldWord(word)])];

/** Whether the word is in a message `m` as it is written, whole or as a part. */
export const hasWordExactly = (word: string) =>
  sql<boolean>`(${sql.join(
    spellingsOf(word).map((one) => sql`m.search_text LIKE ${`%${one}%`}`),
    sql` OR `,
  )})`;

/** Whether the word is in what the photos of a message `m` show. */
export const showsWord = (word: string) =>
  sql<boolean>`(${sql.join(
    spellingsOf(word).map((one) => sql`m.photo_text LIKE ${`%${one}%`}`),
    sql` OR `,
  )})`;

/** Whether the word, or one with a slip in it, is in a message `m`. */
export const hasWord = (word: string) =>
  sql<boolean>`(${sql.join(
    [
      hasWordExactly(word),
      // A word of one or two letters has too few trigrams to be alike anything.
      ...spellingsOf(word)
        .filter((one) => one.length >= 3)
        .map((one) => sql`${one} <% m.search_text`),
    ],
    sql` OR `,
  )})`;

/**
 * Words that may hold a web address. Looser than what the screens make pressable (device
 * models/chat/links.ts), which leave out what only looks like one.
 */
const HOLDS_LINK =
  '(https?://|www[.]|[a-z0-9-][.](com|net|org|id|io|co|me|app|dev|shop|store|site|link|page|biz|xyz|asia|cloud|ai|tv|gl|ly|ee|be|gg|watch|google|cn|sg|my)([^a-z0-9]|$))';

/**
 * Everything the person may read that fits the search, newest first. A message fits when each
 * typed word is in it, whole, as a part, or with a slip (pg_trgm word similarity); the spelling
 * folds of the shared search (Djoko and Joko) count as the same word. Only conversations the
 * person is in now are read, deleted messages are found by nobody, and the page of older finds
 * follows by `before`, so no find is left out.
 */
export async function searchChat(
  db: TenantDb,
  actor: ChatActor,
  request: ChatSearchRequest,
  now: number,
): Promise<ChatSearchResponse> {
  const visible = [...(await visibleConversations(db, actor, now)).keys()];
  const within =
    request.conversationId === null
      ? visible
      : visible.filter((id) => id === request.conversationId);
  if (within.length === 0) return { messages: [], hasMore: false };
  const typed = searchWords(request.text);
  // Only marks were typed ("?"): no word to look for, so nothing fits (as on the device, heldFinds).
  if (typed.length === 0 && request.kinds.length === 0 && !request.starred) {
    return { messages: [], hasMore: false };
  }
  await matchLoosely(db);
  let query = db
    .selectFrom('chatMessages as m')
    .select(MESSAGE_COLUMNS.map((column) => `m.${column}` as const))
    .where('m.conversationId', 'in', within)
    .where('m.deletedAt', 'is', null)
    .where('m.event', 'is', null);
  for (const word of typed) query = query.where(hasWord(word));
  if (request.starred) {
    query = query.where((eb) =>
      eb.exists(
        eb
          .selectFrom('chatStars as s')
          .select('s.messageId')
          .whereRef('s.messageId', '=', 'm.id')
          .where('s.userId', '=', actor.userId),
      ),
    );
  }
  if (request.kinds.length > 0) {
    const media = request.kinds.filter((kind) => kind !== 'card' && kind !== 'link');
    query = query.where((eb) =>
      eb.or([
        ...(request.kinds.includes('card') ? [eb('m.cardKind', 'is not', null)] : []),
        ...(request.kinds.includes('link') ? [sql<boolean>`m.body ~* ${HOLDS_LINK}`] : []),
        ...(media.length > 0
          ? [
              eb.exists(
                eb
                  .selectFrom('chatMessageMedia as a')
                  .select('a.mediaId')
                  .whereRef('a.messageId', '=', 'm.id')
                  .where('a.kind', 'in', media),
              ),
            ]
          : []),
      ]),
    );
  }
  if (request.before !== null) query = query.where('m.seq', '<', String(request.before));
  const rows = await query
    .orderBy('m.seq', 'desc')
    .limit(request.limit + 1)
    .execute();
  const page = rows.slice(0, request.limit);
  const parts = await partsOf(db, page, actor.userId);
  return {
    messages: page.map((row) => wireMessage(row, parts)),
    hasMore: rows.length > request.limit,
  };
}

export async function chatHistory(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
  { before, limit }: { readonly before: number; readonly limit: number },
  level: number,
): Promise<ChatHistoryResponse | null> {
  if ((await readable(db, actor, conversationId)) === null) return null;
  const rows = await db
    .selectFrom('chatMessages')
    .select(MESSAGE_COLUMNS)
    .where('conversationId', '=', conversationId)
    .where('seq', '<', String(before))
    .where(lineReadableAt(level))
    .orderBy('seq', 'desc')
    .limit(limit + 1)
    .execute();
  const page = rows.slice(0, limit);
  const parts = await partsOf(db, page, actor.userId);
  return {
    messages: page.map((row) => wireMessage(row, parts)),
    hasMore: rows.length > limit,
  };
}

/**
 * Where a store day begins in a conversation: the first message people wrote at or after `from`,
 * or null when none came since. A deleted one counts, since its line still stands there.
 */
export async function chatDay(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
  from: number,
): Promise<ChatDayResponse | null> {
  if ((await readable(db, actor, conversationId)) === null) return null;
  const row = await db
    .selectFrom('chatMessages')
    .select(['id', 'seq', 'receivedAt'])
    .where('conversationId', '=', conversationId)
    .where('event', 'is', null)
    .where('receivedAt', '>=', String(from))
    .orderBy('receivedAt')
    .orderBy('seq')
    .limit(1)
    .executeTakeFirst();
  return {
    message:
      row === undefined
        ? null
        : { id: row.id, seq: Number(row.seq), receivedAt: Number(row.receivedAt) },
  };
}

/**
 * The earlier texts of an edited message, for anyone who may read its conversation. A deleted
 * message shows them to nobody here: its text is gone for the people in the conversation.
 */
export async function chatVersions(
  db: TenantDb,
  actor: ChatActor,
  messageId: string,
): Promise<{ body: string; replacedAt: number }[] | null> {
  const message = await db
    .selectFrom('chatMessages')
    .select(['conversationId', 'deletedAt'])
    .where('id', '=', messageId)
    .executeTakeFirst();
  if (message === undefined || message.deletedAt !== null) return null;
  if ((await readable(db, actor, message.conversationId)) === null) return null;
  const rows = await db
    .selectFrom('chatMessageVersions')
    .select(['body', 'replacedAt'])
    .where('messageId', '=', messageId)
    .orderBy('replacedAt')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({ body: row.body, replacedAt: Number(row.replacedAt) }));
}

/** Where the person may look over other people's conversations: everywhere, or at some stores. */
interface OverseerScope {
  readonly all: boolean;
  readonly storeIds: readonly string[];
}

/** The person's reach as an owner looking over the chats, or null when they have none. */
export async function overseerScope(
  db: TenantDb,
  actor: ChatReader,
): Promise<OverseerScope | null> {
  const granted = await storesGranting(db, {
    userId: actor.userId,
    tenantId: actor.tenantId,
    permissionId: PLATFORM_PERMISSION.chatReadAll,
  });
  if (!granted.tenantWide && granted.storeIds.length === 0) return null;
  return { all: granted.tenantWide, storeIds: granted.storeIds };
}

/**
 * The conversations within an overseer's reach, of `among` when given. A store's owner reaches
 * that store's own conversation and every one that a person of the store is or was in.
 */
export async function overseenIds(
  db: TenantDb,
  scope: OverseerScope,
  among?: readonly string[],
): Promise<Set<string>> {
  if (among !== undefined && among.length === 0) return new Set();
  let query = db.selectFrom('chatConversations as c').select('c.id');
  if (among !== undefined) query = query.where('c.id', 'in', among);
  if (!scope.all) {
    const stores = scope.storeIds;
    query = query.where((eb) =>
      eb.or([
        eb('c.storeId', 'in', stores),
        eb.exists(
          eb
            .selectFrom('chatMembers as m')
            .innerJoin('userStores as s', 's.userId', 'm.userId')
            .select('m.userId')
            .whereRef('m.conversationId', '=', 'c.id')
            .where('s.storeId', 'in', stores),
        ),
      ]),
    );
  }
  return new Set((await query.execute()).map((row) => row.id));
}

/**
 * Every conversation an owner may look over (GET /v1/chat/all), the last written first; null for
 * someone who may not. Their own conversations are among them: what was deleted there shows here.
 */
export async function overseeChats(
  db: TenantDb,
  actor: ChatActor,
): Promise<ChatOverseeResponse | null> {
  const scope = await overseerScope(db, actor);
  if (scope === null) return null;
  const ids = [...(await overseenIds(db, scope))];
  if (ids.length === 0) return { conversations: [] };
  const [rows, counts, members, staff] = await Promise.all([
    db
      .selectFrom('chatConversations')
      .select(['id', 'kind', 'storeId', 'title', 'createdAt'])
      .where('id', 'in', ids)
      .execute(),
    db
      .selectFrom('chatMessages')
      .select((eb) => [
        'conversationId',
        eb.fn.max('sentAt').as('lastAt'),
        eb.fn.countAll<string>().as('messages'),
        eb.fn.count<string>('deletedAt').as('deleted'),
      ])
      .where('conversationId', 'in', ids)
      .where('event', 'is', null)
      .groupBy('conversationId')
      .execute(),
    db
      .selectFrom('chatMembers')
      .select(['conversationId', 'userId'])
      .where('conversationId', 'in', ids)
      .where('leftAt', 'is', null)
      .orderBy('joinedAt')
      .orderBy('userId')
      .execute(),
    db
      .selectFrom('userStores')
      .innerJoin('users', 'users.id', 'userStores.userId')
      .select(['userStores.storeId as storeId', 'users.id as userId'])
      .where('users.status', '=', 'active')
      .where('users.isSystem', '=', false)
      .orderBy('users.name')
      .orderBy('users.id')
      .execute(),
  ]);
  const countOf = new Map(counts.map((row) => [row.conversationId, row]));
  // A conversation nobody wrote in yet has nothing to look over.
  const conversations = rows.flatMap((row) => {
    const count = countOf.get(row.id);
    if (count === undefined) return [];
    return {
      id: row.id,
      kind: row.kind as ChatKind,
      storeId: row.storeId,
      title: row.title,
      memberIds:
        row.kind === 'store'
          ? staff.filter((one) => one.storeId === row.storeId).map((one) => one.userId)
          : members.filter((one) => one.conversationId === row.id).map((one) => one.userId),
      lastAt: count.lastAt === null ? null : Number(count.lastAt),
      messages: Number(count.messages),
      deleted: Number(count.deleted),
    };
  });
  conversations.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0) || a.id.localeCompare(b.id));
  return { conversations };
}

/**
 * A page of a conversation as an owner reads it (GET /v1/chat/all/:id/messages): a deleted
 * message with what it said and held when it was deleted, an edited one with its earlier texts.
 */
export async function overseeHistory(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
  { before, limit }: { readonly before: number; readonly limit: number },
  level: number,
): Promise<ChatOverseenHistoryResponse | null> {
  const scope = await overseerScope(db, actor);
  if (scope === null || !(await overseenIds(db, scope, [conversationId])).has(conversationId)) {
    return null;
  }
  const rows = await db
    .selectFrom('chatMessages')
    .select(MESSAGE_COLUMNS)
    .where('conversationId', '=', conversationId)
    .where('seq', '<', String(before))
    .where(lineReadableAt(level))
    .orderBy('seq', 'desc')
    .limit(limit + 1)
    .execute();
  return {
    messages: await overseenMessages(db, rows.slice(0, limit)),
    hasMore: rows.length > limit,
  };
}

/** Messages as an owner reads them, in the order given. */
async function overseenMessages(
  db: TenantDb,
  page: readonly (PartRow & Parameters<typeof wireMessage>[0])[],
): Promise<ChatOverseenMessage[]> {
  const earlier = new Map<string, { body: string; replacedAt: number }[]>();
  if (page.length > 0) {
    const versions = await db
      .selectFrom('chatMessageVersions')
      .select(['messageId', 'body', 'replacedAt'])
      .where(
        'messageId',
        'in',
        page.map((row) => row.id),
      )
      .orderBy('replacedAt')
      .orderBy('id')
      .execute();
    for (const version of versions) {
      const list = earlier.get(version.messageId) ?? [];
      list.push({ body: version.body, replacedAt: Number(version.replacedAt) });
      earlier.set(version.messageId, list);
    }
  }
  // What a deleted message carried is read as if it still stood.
  const parts = await partsOf(
    db,
    page.map((row) => ({ ...row, deletedAt: null })),
  );
  return page.map((row) => {
    const versions = earlier.get(row.id) ?? [];
    // Deleting a message set its last text aside as its newest version.
    const last = row.deletedAt === null ? undefined : versions.pop();
    return { ...wireMessage({ ...row, body: last?.body ?? row.body }, parts), versions };
  });
}

/** Text in SQL as `search_text` holds it: lowercase letters and digits with single spaces. */
const plainWords = (text: ReturnType<typeof sql.ref>) =>
  sql`regexp_replace(lower(${text}), '[^a-z0-9]+', ' ', 'g')`;

/**
 * Whether the word is in what a message `m` said before it was edited or deleted, or in the name of
 * a file it held when it was deleted: a deleted message has no `search_text` of its own.
 */
const hadWord = (word: string) => {
  const within = (text: ReturnType<typeof sql.ref>) =>
    sql`(${sql.join(
      spellingsOf(word).flatMap((one) => [
        sql`${plainWords(text)} LIKE ${`%${one}%`}`,
        ...(one.length >= 3 ? [sql`${one} <% ${plainWords(text)}`] : []),
      ]),
      sql` OR `,
    )})`;
  return sql<boolean>`(
    EXISTS (
      SELECT 1 FROM chat_message_versions v
       WHERE v.message_id = m.id AND ${within(sql.ref('v.body'))}
    )
    OR (m.deleted_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM chat_message_media a
       WHERE a.message_id = m.id AND a.name IS NOT NULL AND ${within(sql.ref('a.name'))}
    ))
  )`;
};

/**
 * What an owner finds in the conversations they may look over (POST /v1/chat/all/search), newest
 * first: every message with each typed word in it, deleted ones and earlier texts among them, or
 * every deleted message. Null for someone who may not look.
 */
export async function overseeSearch(
  db: TenantDb,
  actor: ChatActor,
  request: ChatOverseeSearchRequest,
): Promise<ChatOverseenHistoryResponse | null> {
  const scope = await overseerScope(db, actor);
  if (scope === null) return null;
  const typed = searchWords(request.text);
  // Only marks were typed ("?"): no word to look for, so nothing fits.
  if (request.text.trim() !== '' && typed.length === 0) return { messages: [], hasMore: false };
  const ids = [...(await overseenIds(db, scope))];
  if (ids.length === 0) return { messages: [], hasMore: false };
  await matchLoosely(db);
  let query = db
    .selectFrom('chatMessages as m')
    .select(MESSAGE_COLUMNS.map((column) => `m.${column}` as const))
    .where('m.conversationId', 'in', ids)
    .where('m.event', 'is', null);
  if (request.deleted) query = query.where('m.deletedAt', 'is not', null);
  for (const word of typed) {
    query = query.where((eb) => eb.or([hasWord(word), hadWord(word)]));
  }
  if (request.before !== null) query = query.where('m.seq', '<', String(request.before));
  // Words in what was edited away have no index: a rare one is looked for in every message.
  const rows = await inTime(db, () =>
    query
      .orderBy('m.seq', 'desc')
      .limit(request.limit + 1)
      .execute(),
  );
  return {
    messages: await overseenMessages(db, rows.slice(0, request.limit)),
    hasMore: rows.length > request.limit,
  };
}

/** The one-to-one conversations of a person, where the other sees whether they are there. */
export async function directRooms(db: TenantDb, userId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('chatMembers as m')
    .innerJoin('chatConversations as c', 'c.id', 'm.conversationId')
    .select('c.id')
    .where('m.userId', '=', userId)
    .where('m.leftAt', 'is', null)
    .where('c.kind', '=', 'direct')
    .execute();
  return rows.map((row) => row.id);
}

/** Everyone in the business by name, and its stores: who a chat can reach (routes/chat.ts). */
export async function chatPeople(db: TenantDb): Promise<ChatPeopleResponse> {
  const [users, links, stores, roles] = await Promise.all([
    db
      .selectFrom('users')
      .leftJoin('userPhotos', 'userPhotos.userId', 'users.id')
      .select(['users.id', 'users.name', 'users.status', 'userPhotos.version as photo'])
      .where('users.isSystem', '=', false)
      .orderBy('users.name')
      .orderBy('users.id')
      .execute(),
    db.selectFrom('userStores').select(['userId', 'storeId']).orderBy('storeId').execute(),
    db.selectFrom('stores').select(['id', 'name']).orderBy('name').orderBy('id').execute(),
    db
      .selectFrom('userRoles')
      .innerJoin('roles', 'roles.id', 'userRoles.roleId')
      .select(['userRoles.userId', 'roles.name'])
      .distinct()
      .orderBy('roles.name')
      .execute(),
  ]);
  const storesBy = new Map<string, string[]>();
  for (const link of links) {
    storesBy.set(link.userId, [...(storesBy.get(link.userId) ?? []), link.storeId]);
  }
  return {
    people: users.map((user) => ({
      userId: user.id,
      name: user.name,
      storeIds: storesBy.get(user.id) ?? [],
      active: user.status === 'active',
      roles: roles.filter((role) => role.userId === user.id).map((role) => role.name),
      ...(user.photo === null ? {} : { photo: user.photo }),
    })),
    stores,
  };
}
