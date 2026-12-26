// Who is there in a chat now (product-scope.md, "Internal chat"): who is typing, and whether the
// other person of a one-to-one chat has the app open or when they last did.
//
// Typing is held in memory for a few seconds and written nowhere. When someone last had the app
// open is one row per device or browser they use, renewed at most once a minute. A device that
// shows an open conversation asks with the mark of the answer it shows, and the question is held
// until something differs or the hold is over, so nothing is sent while nobody types and no phone
// is woken.
import { createHash } from 'node:crypto';

import type { TenantDb } from '@bolusi/db-server';
import {
  CHAT_ACTIVE_EVERY_MS,
  CHAT_ONLINE_MS,
  CHAT_TYPING_MS,
  type ChatPresence,
} from '@bolusi/schemas';

import type { HubScheduler, HubTimerHandle } from '../realtime/hub.js';

import { ownConversations, presentIn, readable, storesOf, type ChatActor } from './service.js';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether the person's account is open: a session may outlive it for some minutes. */
async function worksHere(db: TenantDb, userId: string): Promise<boolean> {
  const row = await db
    .selectFrom('users')
    .select('id')
    .where('id', '=', userId)
    .where('status', '=', 'active')
    .executeTakeFirst();
  return row !== undefined;
}

interface Seen {
  readonly online: boolean;
  readonly seenAt: number;
}

/** When the person last had the app open, over all their devices; null when never. */
async function lastSeen(db: TenantDb, userId: string, now: number): Promise<Seen | null> {
  const rows = await db
    .selectFrom('chatPresence')
    .select(['seenAt', 'away'])
    .where('userId', '=', userId)
    .execute();
  if (rows.length === 0) return null;
  return {
    online: rows.some((row) => !row.away && now - Number(row.seenAt) < CHAT_ONLINE_MS),
    seenAt: Math.max(...rows.map((row) => Number(row.seenAt))),
  };
}

/**
 * The person has the app in front of them now, or just left it, on this device or in this browser
 * (`place`). Answers whether others see them differently for it.
 */
export async function chatActive(
  db: TenantDb,
  actor: ChatActor,
  place: string,
  active: boolean,
  now: number,
): Promise<boolean> {
  if (!(await worksHere(db, actor.userId))) return false;
  const was = await lastSeen(db, actor.userId, now);
  const here = await db
    .selectFrom('chatPresence')
    .select(['seenAt', 'away'])
    .where('userId', '=', actor.userId)
    .where('place', '=', place)
    .executeTakeFirst();
  if (!active && (here === undefined || here.away)) return false;
  if (
    active &&
    here !== undefined &&
    !here.away &&
    now - Number(here.seenAt) < CHAT_ACTIVE_EVERY_MS / 2
  ) {
    return false;
  }
  const row = { seenAt: String(Math.max(now, Number(here?.seenAt ?? 0))), away: !active };
  await db
    .insertInto('chatPresence')
    .values({ userId: actor.userId, place, tenantId: actor.tenantId, ...row })
    .onConflict((oc) => oc.columns(['userId', 'place']).doUpdateSet(row))
    .execute();
  // A place not used for a day says nothing the newest one does not: browser sessions come and go.
  await db
    .deleteFrom('chatPresence')
    .where('userId', '=', actor.userId)
    .where('seenAt', '<', String(now - DAY_MS))
    .execute();
  const is = await lastSeen(db, actor.userId, now);
  return was?.online !== is?.online;
}

/** Whether the person may read the conversation now, and so may type in it. */
export async function maySeePresence(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
): Promise<boolean> {
  return (
    (await worksHere(db, actor.userId)) && (await readable(db, actor, conversationId)) !== null
  );
}

/**
 * Who is there, for someone who may read the conversation; null for anyone else. `typing` is who
 * the server heard typing there; only people who are in it now are named.
 */
export async function chatPresence(
  db: TenantDb,
  actor: ChatActor,
  conversationId: string,
  typing: readonly string[],
  now: number,
): Promise<ChatPresence | null> {
  if (!(await worksHere(db, actor.userId))) return null;
  const conversation = await readable(db, actor, conversationId);
  if (conversation === null) return null;
  const others = typing.filter((userId) => userId !== actor.userId);
  const named = (await presentIn(db, conversation, others)).sort();
  let peer: ChatPresence['peer'] = null;
  if (conversation.kind === 'direct') {
    // Only someone still working here: a closed account is not told of.
    const [other] = (await presentIn(db, conversation)).filter((id) => id !== actor.userId);
    if (other !== undefined) peer = await lastSeen(db, other, now);
  }
  // While they are online the moment itself is not shown, so it renewing is no news.
  const about = peer === null ? '-' : peer.online ? 'on' : String(peer.seenAt);
  return {
    typing: named,
    peer,
    rooms: [],
    mark: `${about}|${named.map((id) => id.slice(-12)).join(',')}`.slice(0, 400),
  };
}

/**
 * Who types in each conversation the person may read now, for their list of them, and every one of
 * those conversations, to wait on.
 */
export async function chatTyping(
  db: TenantDb,
  actor: ChatActor,
  typingIn: (conversationId: string) => readonly string[],
): Promise<{ readonly now: ChatPresence; readonly conversationIds: readonly string[] }> {
  const own = (await worksHere(db, actor.userId))
    ? await ownConversations(db, actor.userId, await storesOf(db, actor.userId))
    : new Map<string, never>();
  const rooms: { conversationId: string; typing: string[] }[] = [];
  for (const conversation of own.values()) {
    const others = typingIn(conversation.id).filter((userId) => userId !== actor.userId);
    if (others.length === 0) continue;
    const typing = (await presentIn(db, conversation, others)).sort();
    if (typing.length > 0) rooms.push({ conversationId: conversation.id, typing });
  }
  rooms.sort((a, b) => a.conversationId.localeCompare(b.conversationId));
  const said = rooms.map((room) => `${room.conversationId}:${room.typing.join(',')}`).join('|');
  return {
    now: {
      typing: [],
      peer: null,
      rooms,
      mark: said === '' ? '-' : createHash('sha256').update(said).digest('hex'),
    },
    conversationIds: [...own.keys()],
  };
}

/** Most people held as typing in one conversation: more are not told apart on any screen. */
const TYPING_MAX = 8;
/** How many of the last stirs are remembered for a question asked while they happened. */
const RECENT_STIRS = 200;

export interface ChatTypingBoard {
  /** The person types in the conversation, or stopped. */
  say(conversationId: string, userId: string, typing: boolean): void;
  /** Who types there now. */
  in(conversationId: string): readonly string[];
  /** Something about who is there may differ now: whoever waits asks again. */
  stir(conversationId: string): void;
  /** Goes up with every stir: taken before asking who is there, it tells `wait` what was missed. */
  stirs(): number;
  /**
   * Waits until something in one of the conversations stirs or `holdMs` is over, and not at all when
   * something stirred after `since`. One per `key` (a person on a device): a newer question ends the
   * older one's wait. Answers whether something stirred.
   */
  wait(
    conversationIds: readonly string[],
    key: string,
    since: number,
    holdMs: number,
    gone?: AbortSignal,
  ): Promise<boolean>;
}

export function createTypingBoard(scheduler: HubScheduler): ChatTypingBoard {
  const typing = new Map<string, Map<string, HubTimerHandle>>();
  const waits = new Map<string, Set<(stirred: boolean) => void>>();
  const byKey = new Map<string, () => void>();
  /** The last stirs, oldest first; one older than these counts as missed. */
  const recent: string[] = [];
  let stirred = 0;

  const stir = (conversationId: string): void => {
    stirred += 1;
    recent.push(conversationId);
    if (recent.length > RECENT_STIRS) recent.shift();
    for (const end of [...(waits.get(conversationId) ?? [])]) end(true);
  };
  const stop = (conversationId: string, userId: string): void => {
    const there = typing.get(conversationId);
    if (there === undefined || !there.has(userId)) return;
    there.get(userId)?.cancel();
    there.delete(userId);
    if (there.size === 0) typing.delete(conversationId);
    stir(conversationId);
  };
  return {
    say(conversationId, userId, now) {
      if (!now) {
        stop(conversationId, userId);
        return;
      }
      const there = typing.get(conversationId) ?? new Map<string, HubTimerHandle>();
      const already = there.get(userId);
      if (already === undefined && there.size >= TYPING_MAX) return;
      already?.cancel();
      typing.set(
        conversationId,
        there.set(
          userId,
          scheduler.setTimer(CHAT_TYPING_MS, () => stop(conversationId, userId)),
        ),
      );
      if (already === undefined) stir(conversationId);
    },
    in: (conversationId) => [...(typing.get(conversationId)?.keys() ?? [])],
    stir,
    stirs: () => stirred,
    wait(conversationIds, key, since, holdMs, gone) {
      byKey.get(key)?.();
      const missed = stirred - since;
      if (gone?.aborted === true) return Promise.resolve(false);
      if (
        missed > recent.length ||
        (missed > 0 && recent.slice(-missed).some((id) => conversationIds.includes(id)))
      ) {
        return Promise.resolve(true);
      }
      return new Promise((resolve) => {
        const over = (): void => end(false);
        const end = (byStir: boolean): void => {
          timer.cancel();
          gone?.removeEventListener('abort', over);
          for (const conversationId of conversationIds) {
            const here = waits.get(conversationId);
            here?.delete(end);
            if (here?.size === 0) waits.delete(conversationId);
          }
          if (byKey.get(key) === over) byKey.delete(key);
          resolve(byStir);
        };
        const timer = scheduler.setTimer(holdMs, over);
        for (const conversationId of conversationIds) {
          const here = waits.get(conversationId) ?? new Set<(stirred: boolean) => void>();
          waits.set(conversationId, here.add(end));
        }
        byKey.set(key, over);
        gone?.addEventListener('abort', over);
      });
    },
  };
}
