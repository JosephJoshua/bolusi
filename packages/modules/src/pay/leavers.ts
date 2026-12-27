// People who left a store are still paid what they are owed: their last salary and commission,
// and a kasbon taken off it or written off by an owner ("Leaving: the last payout takes what it
// can; only the owner writes off the rest"). Someone no longer active holds no permission, so
// whether they worked here is read from the store's own pay records instead, alike by the payout
// rule and by the Gaji list.
import {
  earnedSales,
  earnedServisan,
  type CommissionDb,
  type EarnedSale,
  type EarnedServisan,
  type PayScope,
} from './commission.js';

/** How long someone who left stays on the Gaji list with nothing owed either way. */
export const LEFT_RECENTLY_MS = 60 * 86_400_000;

/** What a caller already has, and whether kasbon is read at all. */
export interface PayRecordReads {
  readonly earned?: readonly EarnedServisan[];
  readonly sold?: readonly EarnedSale[];
  /**
   * Kasbon given or repaid counts; false for someone who sees Gaji but not kasbon (a bookkeeper's
   * jabatan), whose device never holds it.
   */
  readonly kasbon?: boolean;
}

/**
 * When `userId` last had anything to do with pay at this store up to `until`: terms set for them,
 * kasbon given or repaid, a payout, a change by hand, a THR or bonus, or a servisan or sale that earned them
 * commission.
 * Null when they never did: then nothing says they worked here.
 */
export async function lastPayRecord(
  db: CommissionDb,
  scope: PayScope,
  userId: string,
  until: number,
  { earned, sold, kasbon = true }: PayRecordReads = {},
): Promise<number | null> {
  const times: number[] = [];
  const terms = await db
    .selectFrom('payTerms')
    .select((eb) => eb.fn.max('setAt').as('at'))
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('setAt', '<=', until)
    .executeTakeFirst();
  const advances = !kasbon
    ? undefined
    : await db
        .selectFrom('payAdvances')
        .select((eb) => eb.fn.max('createdAt').as('at'))
        .where('tenantId', '=', scope.tenantId)
        .where('storeId', '=', scope.storeId)
        .where('userId', '=', userId)
        .where('createdAt', '<=', until)
        .executeTakeFirst();
  const repayments = !kasbon
    ? undefined
    : await db
        .selectFrom('payRepayments')
        .select((eb) => eb.fn.max('createdAt').as('at'))
        .where('tenantId', '=', scope.tenantId)
        .where('storeId', '=', scope.storeId)
        .where('userId', '=', userId)
        .where('createdAt', '<=', until)
        .executeTakeFirst();
  const payouts = await db
    .selectFrom('payPayouts')
    .select((eb) => eb.fn.max('createdAt').as('at'))
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('createdAt', '<=', until)
    .executeTakeFirst();
  const adjustments = await db
    .selectFrom('payAdjustments')
    .select((eb) => eb.fn.max('createdAt').as('at'))
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('createdAt', '<=', until)
    .executeTakeFirst();
  const extras = await db
    .selectFrom('payExtras')
    .select((eb) => eb.fn.max('createdAt').as('at'))
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('createdAt', '<=', until)
    .executeTakeFirst();
  for (const row of [terms, advances, repayments, payouts, adjustments, extras]) {
    if (row?.at != null) times.push(Number(row.at));
  }
  const servisan = earned ?? (await earnedServisan(db, scope, { until, technicianId: userId }));
  for (const row of servisan) if (row.technicianId === userId) times.push(row.earnedAt);
  const sales = sold ?? (await earnedSales(db, scope, { until, sellerId: userId }));
  for (const row of sales) if (row.sellerId === userId) times.push(row.earnedAt);
  return times.length === 0 ? null : Math.max(...times);
}

/**
 * Whether someone no longer active is still listed in Gaji: they worked here (`last`, from
 * `lastPayRecord`), and a month's salary or kasbon is still owed, commission is owed either way, a bonus
 * waits for their last pay, or they left recently
 * enough that a last payout may be due.
 */
export function formerStillListed(
  last: number | null,
  owed: {
    readonly kasbon: number;
    readonly commission: number;
    readonly bonus?: number;
    readonly salary: boolean;
  },
  at: number,
): boolean {
  if (last === null) return false;
  return (
    owed.salary ||
    owed.kasbon > 0 ||
    owed.commission !== 0 ||
    (owed.bonus ?? 0) > 0 ||
    at - last <= LEFT_RECENTLY_MS
  );
}
