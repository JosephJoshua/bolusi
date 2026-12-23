// Reminders told on time (docs/ai.md, "Reminders"): each minute the server takes the ones that are
// due. One set by the clock is asked as its person, or only said; one that waits for something looks
// whether it happened. What there is to say is kept in the reminder's own conversation, and their
// devices are told it is there. Each is taken alone, for a while, just before it is worked on, and told
// only while it is still taken so: a restart or a second server never tells twice, and a failed one
// is tried again. Those that wait never queue behind the model, nor one business behind another.
import { rolesHeld } from '@bolusi/core';
import type { DB, ForTenant, TenantDb } from '@bolusi/db-server';
import { sql, type Selectable } from 'kysely';
import { nextReminderAt, ReminderWhen, storeDayOf } from '@bolusi/schemas';
import { z } from 'zod';

import type { AuthDirectory } from '../auth/directory.js';
import { loadUserDirectory } from '../auth/permissions.js';
import { ApiError } from '../errors.js';
import { sendReminder, type PushDeliveryDeps } from '../push/fanout.js';

import type { Answered } from './ask.js';
import { answerAs, askPerson, keeperOf, scopeOf, type AskingScope } from './asking.js';
import { dayStart } from './catalog.js';
import { keepTurn } from './conversations.js';
import { AiBudgetError } from './budget.js';
import type { AiGateway } from './gateway.js';
import { StoredNames } from './reminders.js';
import type { Unattended } from './trace.js';
import { figureNews, recordNews, reminderPermission, type News } from './reminder-events.js';

const LOOK_EVERY_MS = 60_000;
const HOUR_MS = 3_600_000;
/** How long one is taken for: past it with nothing told, it is tried again. */
const TAKEN_MS = 10 * 60_000;
/** After so many tries it says that it could not answer, rather than nothing. */
const TRIES_MAX = 3;
/** How often one that waits for something looks. */
export const WATCH_EVERY_MS = 5 * 60_000;
/** Businesses whose questions are asked side by side. */
const ASKED_AT_ONCE = 6;
/** News waits for the morning: it is told between these hours (WIT). */
const NEWS_FROM = 8;
const NEWS_UNTIL = 22;
/** So late (a server that was off), one that comes again waits for its next time. */
const TOO_LATE_MS = 12 * HOUR_MS;

export interface ReminderDeps {
  readonly authDirectory: Pick<AuthDirectory, 'findEveningTenants'>;
  readonly ai?: AiGateway | undefined;
  readonly forTenant: ForTenant;
  readonly pushDelivery: PushDeliveryDeps;
  readonly now: () => number;
}

interface Due {
  readonly id: string;
  readonly userId: string;
  readonly storeId: string;
  readonly title: string;
  readonly ask: string | null;
  readonly when: ReminderWhen;
  readonly storeIds: readonly string[] | null;
  readonly activeSince: number;
  readonly fired: string | null;
  readonly tries: number;
  readonly dueAt: number;
  readonly lookedAt: number;
  /** What the question was made from: the customers it names, and a paid key only. */
  readonly from: Unattended;
  /** Until when it is taken: another time there, and it is no longer this look's to tell. */
  readonly takenUntil: number;
}

/** What it says when nothing could answer; the question is offered to ask again. */
const NOT_ANSWERED =
  'Jawabannya belum dapat disiapkan. Ketuk pertanyaan di bawah untuk mencoba lagi.';
const NOT_ALLOWED = 'Anda tidak lagi memiliki akses ke data ini, jadi pengingat ini dimatikan.';

/** The next moment news may be told: now, or the morning. */
function newsAt(at: number): number {
  const day = dayStart(storeDayOf(at));
  const hour = (at - day) / HOUR_MS;
  if (hour < NEWS_FROM) return day + NEWS_FROM * HOUR_MS;
  return hour < NEWS_UNTIL ? at : day + (24 + NEWS_FROM) * HOUR_MS;
}

const TAKEN = [
  'id',
  'userId',
  'storeId',
  'title',
  'ask',
  'rule',
  'stores',
  'activeSince',
  'fired',
  'tries',
  'nextAt',
  'lookedAt',
  'names',
  'private',
] as const;
type TakenColumn = (typeof TAKEN)[number];

const StoredStores = z.array(z.object({ id: z.string() })).nullable();

function dueOf(
  row: Pick<Selectable<DB['aiReminders']>, TakenColumn>,
  when: ReminderWhen,
  takenUntil: number,
): Due {
  return {
    id: row.id,
    userId: row.userId,
    storeId: row.storeId,
    title: row.title,
    ask: row.ask,
    when,
    storeIds: StoredStores.parse(row.stores)?.map((one) => one.id) ?? null,
    activeSince: Number(row.activeSince),
    fired: row.fired,
    tries: row.tries + 1,
    dueAt: Number(row.nextAt),
    lookedAt: Number(row.lookedAt),
    from: { names: StoredNames.parse(row.names), private: row.private },
    takenUntil,
  };
}

/** Those set by the clock, or those that wait for something to happen. */
type Kind = 'clock' | 'news';

/** Takes the business's next due reminder of the kind for `TAKEN_MS`; null when none is left. */
async function takeNext(deps: ReminderDeps, tenantId: string, kind: Kind): Promise<Due | null> {
  const now = deps.now();
  const takenUntil = now + TAKEN_MS;
  return deps.forTenant(tenantId, async (db) => {
    for (;;) {
      const row = await db
        .selectFrom('aiReminders')
        .select(TAKEN)
        .where('active', '=', true)
        .where('nextAt', '<=', String(now))
        .where(sql<string>`rule->>'on'`, kind === 'news' ? 'in' : 'not in', ['record', 'figure'])
        .orderBy('nextAt')
        .limit(1)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (row === undefined) return null;
      const when = ReminderWhen.safeParse(row.rule);
      await db
        .updateTable('aiReminders')
        .set((eb) =>
          when.success
            ? { nextAt: String(takenUntil), tries: eb('tries', '+', 1) }
            : { active: false },
        )
        .where('id', '=', row.id)
        .execute();
      if (when.success) return dueOf(row, when.data, takenUntil);
      console.error('reminder in a shape no longer known', { tenantId, reminderId: row.id });
    }
  });
}

/** What there is to say, and how it is kept. */
type Told = Pick<News, 'answer' | 'followUps'> &
  Partial<Pick<Answered, 'sources' | 'reads' | 'trace'>> &
  Pick<News, 'records'>;

const said = (answer: string, followUps: readonly string[] = []): Told => ({ answer, followUps });

/** Puts a reminder to its next time, telling nothing. */
async function settle(
  db: TenantDb,
  due: Due,
  next: {
    readonly at: number | null;
    readonly fired?: string | null;
    readonly lookedAt?: number;
  },
): Promise<void> {
  await db
    .updateTable('aiReminders')
    .set({
      tries: 0,
      ...(next.at === null ? { active: false } : { nextAt: String(next.at) }),
      ...(next.fired === undefined ? {} : { fired: next.fired }),
      ...(next.lookedAt === undefined ? {} : { lookedAt: String(next.lookedAt) }),
    })
    .where('id', '=', due.id)
    .where('nextAt', '=', String(due.takenUntil))
    .execute();
}

/**
 * Keeps what it says in its conversation and moves it on; null when the person switched it off or
 * deleted it meanwhile, or it was taken again.
 */
async function keepTold(
  db: TenantDb,
  tenantId: string,
  due: Due,
  told: Told,
  next: Parameters<typeof settle>[2],
  now: number,
): Promise<string | null> {
  const row = await db
    .selectFrom('aiReminders as r')
    .leftJoin('aiConversations as c', (join) =>
      join.onRef('c.id', '=', 'r.conversationId').onRef('c.userId', '=', 'r.userId'),
    )
    .select(['r.active', 'r.nextAt', 'c.id as conversationId'])
    .where('r.id', '=', due.id)
    .forUpdate('r')
    .executeTakeFirst();
  if (row?.active !== true || Number(row.nextAt) !== due.takenUntil) return null;
  const { conversationId } = await keepTurn(db, {
    tenantId,
    keeper: await keeperOf(db, due.userId),
    conversationId: row.conversationId ?? undefined,
    question: due.title,
    // Nothing they said now: it is not learned from.
    offered: true,
    reminded: true,
    answer: told.answer,
    sources: told.sources ?? [],
    reads: told.reads ?? [],
    trace: told.trace ?? { rounds: [], ...due.from },
    followUps: told.followUps,
    drafts: [],
    memory: [],
    today: storeDayOf(now),
    now,
  });
  if (told.records !== undefined && told.records.length > 0) {
    await db
      .insertInto('aiReminderTold')
      .values(
        told.records.map((recordId) => ({
          tenantId,
          reminderId: due.id,
          recordId,
          toldAt: String(now),
        })),
      )
      .onConflict((oc) => oc.doNothing())
      .execute();
  }
  await settle(db, due, next);
  await db
    .updateTable('aiReminders')
    .set({ conversationId, lastAt: String(now) })
    .where('id', '=', due.id)
    .execute();
  return conversationId;
}

/** The person as Tanya AI's asker, reading as themselves; null when they may not ask any more. */
async function scopeNow(
  db: TenantDb,
  tenantId: string,
  userId: string,
): Promise<AskingScope | null> {
  try {
    // Nobody is there to prove a decision with their own PIN.
    return await scopeOf(db, { userId, tenantId, provesDecisions: false });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'PERMISSION_DENIED') return null;
    throw error;
  }
}

/** The answer to a reminder's question, or that it could not be answered after enough tries. */
async function answered(
  deps: ReminderDeps,
  tenantId: string,
  due: Due,
  ask: string,
): Promise<Told> {
  const { ai } = deps;
  try {
    if (ai === undefined) throw new Error('no model is configured');
    const person = await deps.forTenant(tenantId, async (db) => {
      const scope = await scopeOf(db, { userId: due.userId, tenantId, provesDecisions: false });
      // Set at a store they left since, it is asked at one where they work.
      const storeId = scope.storeIds.includes(due.storeId) ? due.storeId : scope.storeIds[0]!;
      return askPerson(db, scope, storeId, deps.now(), 'phone');
    });
    const caller = { tenantId, storeId: person.storeId, userId: due.userId };
    return await answerAs(
      deps,
      {
        question: ask,
        history: [],
        person,
        scope: (db) => scopeOf(db, { userId: due.userId, tenantId, provesDecisions: false }),
        unattended: due.from,
      },
      {
        call: async (request, onText) =>
          (await ai.run(caller, 'assistant', request, { onText })).value,
        step: () => undefined,
        text: () => undefined,
      },
    );
  } catch (error) {
    // A limit used up is no fault that passes in ten minutes.
    if (due.tries < TRIES_MAX && !(error instanceof AiBudgetError)) throw error;
    console.error('reminder not answered', { tenantId, reminderId: due.id, error });
    return said(NOT_ANSWERED, [ask]);
  }
}

/** One set by the clock. */
async function tellByClock(deps: ReminderDeps, tenantId: string, due: Due): Promise<string | null> {
  const now = deps.now();
  const next = { at: nextReminderAt(due.when, now) };
  const allowed = await deps.forTenant(tenantId, (db) => scopeNow(db, tenantId, due.userId));
  if (allowed === null || (next.at !== null && now - due.dueAt > TOO_LATE_MS)) {
    await deps.forTenant(tenantId, (db) => settle(db, due, next));
    return null;
  }
  const told = due.ask === null ? said(due.title) : await answered(deps, tenantId, due, due.ask);
  return deps.forTenant(tenantId, (db) => keepTold(db, tenantId, due, told, next, deps.now()));
}

/** One that waits for something: looked at and told in one go. */
async function tellNews(deps: ReminderDeps, tenantId: string, due: Due): Promise<string | null> {
  const now = deps.now();
  const { when } = due;
  if (when.on !== 'record' && when.on !== 'figure') throw new Error('set by the clock');
  if (newsAt(now) !== now) {
    await deps.forTenant(tenantId, (db) => settle(db, due, { at: newsAt(now) }));
    return null;
  }
  const next = { at: newsAt(now + WATCH_EVERY_MS), lookedAt: now };
  return deps.forTenant(tenantId, async (db) => {
    const scope = await scopeNow(db, tenantId, due.userId);
    if (scope === null) {
      await settle(db, due, { at: newsAt(now + HOUR_MS) });
      return null;
    }
    const readable = await scope.readable(reminderPermission(when)!);
    const storeIds = readable.filter((id) => due.storeIds?.includes(id) !== false);
    if (storeIds.length === 0) {
      return keepTold(db, tenantId, due, said(NOT_ALLOWED), { at: null }, now);
    }
    const on = { storeIds, now };
    if (when.on === 'figure') {
      const news = await figureNews(db, when, {
        ...on,
        readable: scope.readable,
        fired: due.fired,
        lookedAt: due.lookedAt,
        chosen: due.storeIds !== null,
      });
      const moved = { ...next, fired: news.fired ?? null };
      if (news.answer !== null) return keepTold(db, tenantId, due, news, moved, now);
      await settle(db, due, moved);
      return null;
    }
    const stores = await db
      .selectFrom('stores')
      .select(['id', 'name'])
      .where('id', 'in', storeIds)
      .execute();
    const directory = await loadUserDirectory(db, tenantId, due.userId);
    const news = await recordNews(db, when, {
      ...on,
      person: {
        userId: due.userId,
        readable: scope.readable,
        rolesIn: (at) => rolesHeld(directory, { userId: due.userId, tenantId, storeId: at }),
      },
      reminderId: due.id,
      since: due.activeSince,
      storeNames: new Map(stores.map((one) => [one.id, one.name])),
    });
    if (news !== null) return keepTold(db, tenantId, due, news, next, now);
    await settle(db, due, next);
    return null;
  });
}

/** Tells a business's due reminders of the kind; one's trouble never stops the others. */
async function tellDue(deps: ReminderDeps, tenantId: string, kind: Kind): Promise<void> {
  const tell = kind === 'clock' ? tellByClock : tellNews;
  try {
    for (;;) {
      const due = await takeNext(deps, tenantId, kind);
      if (due === null) return;
      try {
        const conversationId = await tell(deps, tenantId, due);
        if (conversationId === null) continue;
        await sendReminder(deps.pushDelivery, { tenantId, userId: due.userId, conversationId });
      } catch (error) {
        console.error('reminder failed', { tenantId, reminderId: due.id, error });
      }
    }
  } catch (error) {
    console.error('reminders failed', { tenantId, error });
  }
}

/** Tells every due reminder of the kind, `ASKED_AT_ONCE` businesses at a time. */
export async function tellDueReminders(deps: ReminderDeps, kind: Kind): Promise<void> {
  const tenants = [...(await deps.authDirectory.findEveningTenants())];
  await Promise.all(
    Array.from({ length: ASKED_AT_ONCE }, async () => {
      for (let next = tenants.shift(); next !== undefined; next = tenants.shift()) {
        await tellDue(deps, next, kind);
      }
    }),
  );
}

/** Looks every minute until stopped, at each kind on its own; one look of a kind at a time. */
export function startReminders(deps: ReminderDeps, everyMs = LOOK_EVERY_MS): () => void {
  const looking = new Set<Kind>();
  const look = (kind: Kind): void => {
    if (looking.has(kind)) return;
    looking.add(kind);
    tellDueReminders(deps, kind)
      .catch((error: unknown) => console.error('reminders failed', error))
      .finally(() => looking.delete(kind));
  };
  const timer = setInterval(() => {
    look('clock');
    look('news');
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}
