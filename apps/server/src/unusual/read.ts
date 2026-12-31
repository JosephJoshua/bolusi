// Reads what the weekly check compares (docs/ai.md, "Weekly check"): the business's own log of
// changes over the last year, counted by week and day, and the changes themselves. Of a kind with
// very many, whole store days are drawn, so what belongs together on a day stays together.
import type { ForTenant, TenantDb } from '@bolusi/db-server';
import { AUTH_OP_AUDIT_KIND } from '@bolusi/core';
import { addStoreDays, storeDayBounds, storeDayOf } from '@bolusi/schemas';
import { sql, type RawBuilder } from 'kysely';

import { OLD_REPAIRS_ARE, oldCounts, oldPrices } from '../old-repairs/store.js';
import { asRecord } from '../oplog/op-details.js';

import { factsOf, type EarlierOp, type Facts } from './facts.js';
import {
  casesOfType,
  HISTORY_DAYS,
  HISTORY_WEEKS,
  silentCases,
  volumeCases,
  type Case,
  type Counted,
  type CountedDay,
} from './find.js';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** Weeks of work it takes before anything can be called usual. */
const LEARNS_WEEKS = 8;

/** The most changes of a kind read from each stretch: the week itself, the quarter, the year. */
const STRETCHES = [
  { fromWeek: HISTORY_WEEKS - 1, most: 8_000 },
  { fromWeek: HISTORY_WEEKS - 13, most: 3_000 },
  { fromWeek: 0, most: 3_000 },
] as const;
const PARTS = 1_024;
const IDS_AT_ONCE = 2_000;
/** Earlier changes read of one record. */
const EARLIER_MAX = 50;

/** Signing in and out, and what Bolusi wrote by itself, is nobody's work. */
const NOT_WORK = Object.entries(AUTH_OP_AUDIT_KIND).flatMap(([type, kind]) =>
  kind === 'access' ? [type] : [],
);

/** A device whose clock runs ahead made it no later than it came in. */
const MADE_AT = sql<string>`least(timestamp_ms, received_at)`;
const sinceStart = (start: number): RawBuilder<string> => sql`(${MADE_AT} - ${start}::bigint)`;
const work = (start: number, end: number): RawBuilder<boolean> => sql`
  ${MADE_AT} >= ${start}::bigint and ${MADE_AT} < ${end}::bigint
  and source <> 'system' and type not in (${sql.join(NOT_WORK)})`;

export interface Looked {
  readonly cases: readonly Case[];
  /** Whether only a part of a case's kind of change was read: its counts say a share, not how many. */
  readonly inPart: (one: Pick<Case, 'type' | 'days'>) => boolean;
  /** Changes a week, by kind and store, oldest first; the last is the week looked at. */
  readonly weeks: readonly Counted[];
  readonly days: readonly CountedDay[];
  /** Whether a part of the servisan counted were taken in before Bolusi, in the system used then. */
  readonly withOld: boolean;
}

/** The old servisan of stores now on Bolusi, counted and priced like the ones taken in since. */
async function readOld(db: TenantDb, start: number, end: number) {
  const like = { type: OLD_REPAIRS_ARE, userId: null };
  const [weeks, days, prices] = [
    await oldCounts(db, { start, end, stepMs: WEEK_MS }),
    await oldCounts(db, { start, end, stepMs: DAY_MS }),
    await oldPrices(db, start, end),
  ];
  return {
    weeks: weeks.map(({ step, ...one }): Counted => ({ ...one, ...like, week: step })),
    days: days.map(({ step, ...one }): CountedDay => ({
      ...one,
      type: OLD_REPAIRS_ARE,
      ago: HISTORY_DAYS - 1 - step,
    })),
    prices,
  };
}

/** Counts of one store, kind and day from both sources as one: a day has one count. */
function joined(days: readonly CountedDay[]): CountedDay[] {
  const all = new Map<string, CountedDay>();
  for (const one of days) {
    const key = `${one.type}|${one.storeId}|${String(one.ago)}`;
    all.set(key, { ...one, count: one.count + (all.get(key)?.count ?? 0) });
  }
  return [...all.values()];
}

async function countedWeeks(db: TenantDb, start: number, end: number): Promise<Counted[]> {
  const { rows } = await sql<{
    type: string;
    storeId: string;
    userId: string;
    week: number;
    count: string;
  }>`
    select type, store_id, user_id, (${sinceStart(start)} / ${WEEK_MS}::bigint)::int as week,
           count(*) as count
      from operations
     where ${work(start, end)} and store_id is not null
     group by 1, 2, 3, 4`.execute(db);
  return rows.map((row) => ({ ...row, count: Number(row.count) }));
}

async function countedDays(db: TenantDb, start: number, end: number): Promise<CountedDay[]> {
  const { rows } = await sql<{ type: string; storeId: string; ago: number; count: string }>`
    select type, store_id, ((${end}::bigint - 1 - ${MADE_AT}) / ${DAY_MS}::bigint)::int as ago,
           count(*) as count
      from operations
     where ${work(start, end)} and store_id is not null
     group by 1, 2, 3`.execute(db);
  return rows.map((row) => ({ ...row, count: Number(row.count) }));
}

/** Each store's days closed ahead, in days before the end of the week. */
async function closedDays(
  db: TenantDb,
  end: number,
): Promise<ReadonlyMap<string, ReadonlySet<number>>> {
  const today = storeDayOf(end);
  const rows = await db
    .selectFrom('repairStoreClosures')
    .select(['storeId', 'fromDay', 'toDay'])
    .where('voidedAt', 'is', null)
    .where('toDay', '>=', addStoreDays(today, -HISTORY_DAYS))
    .execute();
  const closed = new Map<string, Set<number>>();
  for (const { storeId, fromDay, toDay } of rows) {
    const of = closed.get(storeId) ?? new Set<number>();
    for (let ago = 0; ago < HISTORY_DAYS; ago += 1) {
      const day = addStoreDays(today, -1 - ago);
      if (day >= fromDay && day <= toDay) of.add(ago);
    }
    closed.set(storeId, of);
  }
  return closed;
}

interface Part {
  readonly type: string;
  readonly storeId: string;
  readonly stretch: number;
  /** Of 1,024 store days, how many are read. */
  readonly parts: number;
}

/** How much of each store's changes is read: the small ones whole, the rest in equal shares. */
function partsRead(weeks: readonly Counted[]): Part[] {
  const counts = new Map<string, Map<string, number>>();
  for (const { type, storeId, week, count } of weeks) {
    const stretch = STRETCHES.findIndex((one) => week >= one.fromWeek);
    const of = counts.get(`${type}|${String(stretch)}`) ?? new Map<string, number>();
    of.set(storeId, (of.get(storeId) ?? 0) + count);
    counts.set(`${type}|${String(stretch)}`, of);
  }
  return [...counts].flatMap(([key, of]) => {
    const [type, at] = key.split('|') as [string, string];
    const stretch = Number(at);
    let left = STRETCHES[stretch]!.most;
    return [...of]
      .sort((a, b) => a[1] - b[1])
      .map(([storeId, count], n): Part => {
        const share = Math.min(count, left / (of.size - n));
        left -= share;
        return { type, storeId, stretch, parts: Math.ceil((share / count) * PARTS) };
      });
  });
}

/** The changes drawn, by kind. */
async function drawnIds(
  db: TenantDb,
  parts: readonly Part[],
  start: number,
  end: number,
): Promise<Map<string, string[]>> {
  const stretch = sql.join(
    STRETCHES.map(
      ({ fromWeek }, at) =>
        sql`when ${sinceStart(start)} >= ${fromWeek * WEEK_MS}::bigint then ${at}::int`,
    ),
    sql` `,
  );
  const { rows } = await sql<{ type: string; ids: string[] }>`
    with part as (
      select * from jsonb_to_recordset(${JSON.stringify(parts)}::jsonb)
        as part(type text, "storeId" uuid, stretch int, parts int)
    ), made as (
      select id, type, store_id, case ${stretch} end as stretch,
             ${sinceStart(start)} / ${DAY_MS}::bigint as day
        from operations
       where ${work(start, end)}
    )
    select made.type, array_agg(made.id) as ids
      from made
      left join part on part.type = made.type and part."storeId" = made.store_id
                    and part.stretch = made.stretch
     where made.store_id is null
        or (hashtext(made.store_id::text || made.day::text) & ${PARTS - 1}) < part.parts
     group by made.type`.execute(db);
  return new Map(rows.map((row) => [row.type, row.ids]));
}

interface EarlierRow {
  readonly record: string;
  readonly type: string;
  readonly at: string;
  readonly userId: string;
  readonly amount: string | null;
}

/** What was recorded of each record, oldest first: its own changes, and money and goods for it. */
async function recordedOf(
  db: TenantDb,
  records: readonly string[],
): Promise<Map<string, EarlierOp[]>> {
  // One pass over the log each, for all of them: under row security no index on the payload is used.
  const said = sql`type, ${MADE_AT} as at, user_id, payload ->> 'amount' as amount`;
  const own = await sql<EarlierRow>`
    select entity_id as record, ${said} from operations
     where entity_id = any(${[...records]}::uuid[])`.execute(db);
  const forThem = await sql<EarlierRow>`
    select payload -> 'document' ->> 'id' as record, ${said} from operations
     where payload -> 'document' ->> 'id' = any(${[...records]}::text[])`.execute(db);
  const recorded = new Map<string, EarlierOp[]>();
  for (const { record, type, at, userId, amount } of [...own.rows, ...forThem.rows]) {
    const value = amount === null ? NaN : Number(amount);
    const of = recorded.get(record) ?? [];
    of.push({ type, at: Number(at), userId, amount: Number.isFinite(value) ? value : null });
    recorded.set(record, of);
  }
  for (const of of recorded.values()) of.sort((a, b) => a.at - b.at).splice(EARLIER_MAX);
  return recorded;
}

/** The record a change is about: the one it is for (a payment's servisan), else its own. */
const recordOf = (entityId: string, payload: Readonly<Record<string, unknown>>): string => {
  const document = asRecord(payload['document'])['id'];
  return typeof document === 'string' ? document : entityId;
};

/** The changes of one kind, each with what was recorded of the same record before it. */
async function readFacts(
  forTenant: ForTenant,
  tenantId: string,
  ids: readonly string[],
): Promise<Facts[]> {
  const ops = [];
  for (let from = 0; from < ids.length; from += IDS_AT_ONCE) {
    const rows = await forTenant(tenantId, (db) =>
      db
        .selectFrom('operations')
        .select(['id', 'type', 'receivedAt', 'storeId', 'userId', 'entityId', 'payload'])
        .select(MADE_AT.as('at'))
        .where('id', 'in', ids.slice(from, from + IDS_AT_ONCE))
        .execute(),
    );
    for (const row of rows) {
      const payload = asRecord(row.payload);
      ops.push({ ...row, payload, record: recordOf(row.entityId, payload) });
    }
  }
  const records = [...new Set(ops.map((op) => op.record))];
  const recorded = await forTenant(tenantId, (db) => recordedOf(db, records));
  return ops.map((op) => {
    const at = Number(op.at);
    return factsOf({
      ...op,
      at,
      receivedAt: Number(op.receivedAt),
      before: (recorded.get(op.record) ?? []).filter((one) => one.at < at),
    });
  });
}

/** What is unusual in the week that ended at `end`, a store Monday's 00.00; null while it learns. */
export async function lookOver(
  forTenant: ForTenant,
  tenantId: string,
  end: number,
): Promise<Looked | null> {
  const start = end - HISTORY_DAYS * DAY_MS;
  const { own, ownDays, closed, old } = await forTenant(tenantId, async (db) => ({
    own: await countedWeeks(db, start, end),
    ownDays: await countedDays(db, start, end),
    closed: await closedDays(db, end),
    old: await readOld(db, start, end),
  }));
  const weeks = [...own, ...old.weeks];
  const days = joined([...ownDays, ...old.days]);
  const known = (all: readonly Counted[]): boolean =>
    HISTORY_WEEKS - all.reduce((least, one) => Math.min(least, one.week), HISTORY_WEEKS) >=
    LEARNS_WEEKS;
  if (!known(weeks)) return null;
  // Until Bolusi has weeks of its own, only what the old servisan hold is compared: how many, at what price.
  const numbersOnly = !known(own);

  const parts = partsRead(own);
  const drawn = (stretch: (at: number) => boolean): ReadonlySet<string> =>
    new Set(parts.flatMap((one) => (one.parts < PARTS && stretch(one.stretch) ? [one.type] : [])));
  const week = drawn((at) => at === 0);
  const quarterToo = drawn((at) => at <= 1);
  const ids = await forTenant(tenantId, (db) => drawnIds(db, parts, start, end));
  const quarter = new Map(
    parts.flatMap((one) => (one.stretch === 1 ? [[`${one.type}|${one.storeId}`, one.parts]] : [])),
  );
  const whole = new Map(
    parts.flatMap((one) => (one.stretch === 0 ? [[`${one.type}|${one.storeId}`, one.parts]] : [])),
  );
  const cases: Case[] = [];
  for (const [type, all] of ids) {
    if (numbersOnly && type !== OLD_REPAIRS_ARE) continue;
    const facts = await readFacts(forTenant, tenantId, all);
    const weekOnly = daysLeftOut(facts, end, (storeId) => {
      const key = `${type}|${storeId}`;
      return (quarter.get(key) ?? PARTS) / (whole.get(key) ?? PARTS);
    });
    cases.push(
      ...(await casesOfType(type, facts, end, {
        weekOnly,
        old: type === OLD_REPAIRS_ARE ? old.prices : [],
        numbersOnly,
      })),
    );
  }
  cases.push(...volumeCases(weeks), ...silentCases(days, closed));
  const inPart: Looked['inPart'] = ({ type, days: over }) =>
    (over <= WEEK_MS / DAY_MS ? week : quarterToo).has(type);
  return { cases, inPart, weeks, days, withOld: old.weeks.length > 0 };
}

/** The last week's changes beyond the part read of its quarter, by whole store days. */
function daysLeftOut(
  facts: readonly Facts[],
  end: number,
  partOf: (storeId: string) => number,
): ReadonlySet<string> {
  return new Set(
    facts.flatMap(({ id, at, storeId }) => {
      if (storeId === null || at < end - WEEK_MS) return [];
      const ago = Math.floor((end - 1 - at) / DAY_MS);
      // The same share of the week as of the rest: at 0.4 of it, three of its seven days.
      return ago < Math.max(1, Math.round(partOf(storeId) * 7)) ? [] : [id];
    }),
  );
}

/** 00.00 of the store Monday that `now` is in the week of. */
export function mondayOf(now: number): number {
  const { start } = storeDayBounds(now);
  const weekday = new Date(storeDayOf(now)).getUTCDay();
  return start - ((weekday + 6) % 7) * DAY_MS;
}
