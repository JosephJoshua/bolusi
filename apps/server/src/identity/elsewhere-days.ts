// Which days a store's people were at work, or on leave, at another store of the business. A store's devices hold
// only its own Absensi, so whoever works at two is looked up here before one of them calls them
// missing (product-scope.md, "Attendance").
import type { TenantDb } from '@bolusi/db-server';
import {
  shiftRange,
  withWorkDay,
  type ElsewhereDay,
  type ElsewhereDays,
} from '@bolusi/modules/pay';
import { addStoreDays, storeDayOf } from '@bolusi/schemas';

import { dayStart } from '../ai/catalog.js';
import { staffOf } from '../ai/app-reads.js';

const DAY_MS = 86_400_000;

/** Store days, both inclusive. */
interface During {
  readonly from: string;
  readonly to: string;
}

/** Each person's clocks at any store, by working day: going home after midnight is no next day. */
async function clockedDays(db: TenantDb, userIds: readonly string[], during: During) {
  const range = shiftRange({ from: dayStart(during.from), to: dayStart(during.to) + DAY_MS });
  const clocks = await db
    .selectFrom('payAttendance')
    .select(['userId', 'storeId', 'kind', 'at'])
    .where('userId', 'in', userIds)
    .where('at', '>=', String(range.from))
    .where('at', '<', String(range.to))
    .execute();
  const added = await db
    .selectFrom('payClockCorrections')
    .select(['userId', 'storeId', 'kind', 'at'])
    .where('userId', 'in', userIds)
    .where('voidedAt', 'is', null)
    .where('at', '>=', String(range.from))
    .where('at', '<', String(range.to))
    .execute();
  return withWorkDay(
    [...clocks, ...added].map((row) => ({
      userId: row.userId,
      storeId: row.storeId,
      kind: row.kind === 'out' ? ('out' as const) : ('in' as const),
      at: Number(row.at),
    })),
  ).filter(({ day }) => day >= during.from && day <= during.to);
}

/** Their leave of whole days: an izin of some hours leaves the rest of the day to come in. */
function wholeLeaves(db: TenantDb, userIds: readonly string[], during: During) {
  return db
    .selectFrom('payLeaves')
    .select(['userId', 'storeId', 'kind', 'fromDay', 'toDay'])
    .where('userId', 'in', userIds)
    .where('voidedAt', 'is', null)
    .where('fromMinutes', 'is', null)
    .where('fromDay', '<=', during.to)
    .where('toDay', '>=', during.from)
    .execute();
}

/** The day each person first joined the store; whoever has none on record was always there. */
async function joinedDays(
  db: TenantDb,
  storeId: string,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const times = [
    ...(await db
      .selectFrom('userStores')
      .select(['userId', 'joinedAt'])
      .where('storeId', '=', storeId)
      .where('userId', 'in', [...userIds])
      .execute()),
    ...(await db
      .selectFrom('staffDepartures')
      .select(['userId', 'joinedAt'])
      .where('storeId', '=', storeId)
      .where('userId', 'in', [...userIds])
      .execute()),
  ];
  const first = new Map<string, number>();
  for (const { userId, joinedAt } of times) {
    const at = Number(joinedAt ?? 0);
    first.set(userId, Math.min(first.get(userId) ?? at, at));
  }
  return new Map([...first].map(([userId, at]) => [userId, at === 0 ? '' : storeDayOf(at)]));
}

/**
 * The days the people of `storeId` were at another store: when they first
 * came in there, or the leave it recorded. For whoever keeps the store's Absensi; it tells nothing
 * else of the other store.
 */
export async function elsewhereDays(
  db: TenantDb,
  storeId: string,
  during: During,
): Promise<ElsewhereDays> {
  const userIds = (await staffOf(db, storeId)).map((one) => one.id);
  if (userIds.length === 0) return { userIds, days: [] };
  const names = new Map(
    (await db.selectFrom('stores').select(['id', 'name']).execute()).map((row) => [
      row.id,
      row.name,
    ]),
  );
  const joined = await joinedDays(db, storeId, userIds);
  const days = new Map<string, ElsewhereDay>();
  const add = (day: ElsewhereDay): void => {
    // Where they worked before they came here is not this store's to know.
    if (day.day < (joined.get(day.userId) ?? '')) return;
    const key = `${day.userId}|${day.day}`;
    if (!days.has(key)) days.set(key, day);
  };
  // Clocks first, the earliest of a day before the others: coming in stands over leave.
  const clocks = (await clockedDays(db, userIds, during))
    .filter(({ clock }) => clock.storeId !== storeId)
    .sort((a, b) => a.clock.at - b.clock.at);
  for (const { clock, day } of clocks) {
    const store = names.get(clock.storeId) ?? '';
    add({ userId: clock.userId, day, store, inAt: clock.at, leave: null });
  }
  for (const row of await wholeLeaves(db, userIds, during)) {
    if (row.storeId === storeId) continue;
    const store = names.get(row.storeId) ?? '';
    const to = row.toDay < during.to ? row.toDay : during.to;
    for (
      let day = row.fromDay > during.from ? row.fromDay : during.from;
      day <= to;
      day = addStoreDays(day, 1)
    ) {
      add({ userId: row.userId, day, store, inAt: null, leave: row.kind as ElsewhereDay['leave'] });
    }
  }
  return { userIds, days: [...days.values()] };
}
