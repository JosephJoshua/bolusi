// What limited people used of their day at a store (core authz/limits.ts): one row per accepted
// change that lowered a price, gave money back or let a phone go unpaid, with the record's amount as
// its rule judged it. The push judges the next one against them, and every pull tells the store's
// devices (`PullResponse.limitUses`), so the day's total is one across all of them.
import { DAY_LIMIT_PASSED, type RecordUse } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { storeDayOf, type LimitUse, type SignedOperation } from '@bolusi/schemas';

const DAY_MS = 86_400_000;

/** One person's uses on one store day, with who sent each and when it arrived. */
export async function limitUsesOf(
  db: TenantDb,
  storeId: string,
  userId: string,
  day: string,
): Promise<readonly (RecordUse & { readonly deviceId: string; readonly receivedAt: number })[]> {
  const rows = await db
    .selectFrom('limitUses')
    .select(['recordId', 'kind', 'amount', 'deviceId', 'receivedAt'])
    .where('storeId', '=', storeId)
    .where('userId', '=', userId)
    .where('day', '=', day)
    .execute();
  return rows.map((row) => ({
    record: row.recordId,
    use: row.kind as LimitUse['use'],
    amount: Number(row.amount),
    deviceId: row.deviceId,
    receivedAt: Number(row.receivedAt),
  }));
}

/**
 * One person's uses at a store that reached the server from `since` on, whatever day they say: what
 * a device that had synced by then sent as made on days before it.
 */
export async function limitUsesReceivedSince(
  db: TenantDb,
  storeId: string,
  userId: string,
  since: number,
): Promise<readonly RecordUse[]> {
  const rows = await db
    .selectFrom('limitUses')
    .select(['recordId', 'kind', 'amount'])
    .where('storeId', '=', storeId)
    .where('userId', '=', userId)
    .where('receivedAt', '>=', String(since))
    .execute();
  return rows.map((row) => ({
    record: row.recordId,
    use: row.kind as LimitUse['use'],
    amount: Number(row.amount),
  }));
}

/**
 * Everyone's at the store today, and yesterday for a device still finishing that day; and those
 * past the day's limit an owner has not checked yet, whose amounts Perlu dicek shows.
 */
export async function recentLimitUses(
  db: TenantDb,
  storeId: string,
  now: number,
): Promise<LimitUse[]> {
  const rows = await db
    .selectFrom('limitUses')
    .select(['opId', 'userId', 'day', 'recordId', 'kind', 'amount'])
    .where('storeId', '=', storeId)
    .where((eb) =>
      eb.or([
        eb('day', '>=', storeDayOf(now - DAY_MS)),
        eb(
          'opId',
          'in',
          eb
            .selectFrom('conflicts')
            .select('opAId')
            .where('storeId', '=', storeId)
            .where('conflictKey', '=', DAY_LIMIT_PASSED)
            .where('status', '=', 'surfaced'),
        ),
      ]),
    )
    .orderBy('opId')
    .execute();
  return rows.map((row) => ({
    opId: row.opId,
    storeId,
    userId: row.userId,
    day: row.day,
    record: row.recordId,
    use: row.kind as LimitUse['use'],
    amount: Number(row.amount),
  }));
}

/** Note what an accepted change used, in the push's transaction. */
export async function noteLimitUses(
  db: TenantDb,
  op: Pick<SignedOperation, 'tenantId' | 'deviceId'>,
  uses: readonly LimitUse[],
  receivedAt: number,
): Promise<void> {
  for (const one of uses) {
    await db
      .insertInto('limitUses')
      .values({
        tenantId: op.tenantId,
        storeId: one.storeId,
        opId: one.opId,
        kind: one.use,
        recordId: one.record,
        userId: one.userId,
        day: one.day,
        amount: BigInt(one.amount),
        deviceId: op.deviceId,
        receivedAt: BigInt(receivedAt),
      })
      .onConflict((conflict) =>
        conflict.columns(['opId', 'kind', 'recordId']).doUpdateSet({
          amount: (eb) => eb.fn('greatest', ['limitUses.amount', 'excluded.amount']),
        }),
      )
      .execute();
  }
}
