// The cash differences owners settled, each on the shift it happened in rather than on whoever
// counted (money/drawer-shift.ts `answersFor`): Kontrol staf and the records behind it add up alike.
import {
  answersFor,
  SYSTEM_ACCOUNT,
  type AnsweredCount,
  type CountShift,
} from '@bolusi/modules/money';
import { sql } from 'kysely';

import type { TenantDb } from '@bolusi/db-server';

/** When the difference an adjustment `a` settles was found: at its count `c`, as the ledger books it. */
const COUNTED_AT = sql<string>`COALESCE(c.created_at, a.created_at)`;

/** What of a settled count (`a`) was in the drawer before Bolusi: nobody's difference. */
const openingMoney = sql<string>`COALESCE((
  SELECT SUM(l.credit) FROM money_lines l
   WHERE l.entry_id = a.id AND l.account = ${SYSTEM_ACCOUNT.openingBalance}), 0)`;

export interface ShiftDifference {
  /** The owner's adjustment that settled it. */
  readonly id: string;
  readonly storeId: string;
  /** When it was found: at the count. */
  readonly at: number;
  readonly userId: string;
  readonly amount: number;
}

export async function shiftDifferences(
  db: TenantDb,
  storeIds: readonly string[],
  period: { readonly fromMs: number; readonly beforeMs: number },
): Promise<readonly ShiftDifference[]> {
  if (storeIds.length === 0) return [];
  const adjusted = await db
    .selectFrom('moneyEntries as a')
    .leftJoin('moneyEntries as c', 'c.id', 'a.relatedEntryId')
    .select(['a.id', 'a.storeId', 'a.createdBy', 'c.id as countId', COUNTED_AT.as('at')])
    .select(sql<string>`a.amount - ${openingMoney}`.as('amount'))
    .where('a.storeId', 'in', [...storeIds])
    .where('a.kind', '=', 'cash_adjusted')
    .where('a.voidedAt', 'is', null)
    .where(COUNTED_AT, '>=', String(period.fromMs))
    .where(COUNTED_AT, '<', String(period.beforeMs))
    .execute();
  if (adjusted.length === 0) return [];
  const counts = await db
    .selectFrom('moneyEntries as c')
    .select(['c.id', 'c.storeId', 'c.drawer', 'c.countShift', 'c.createdBy', 'c.createdAt'])
    .select(['c.amount', 'c.expectedSeen', 'c.relatedEntryId'])
    .select(
      sql<boolean>`EXISTS (
        SELECT 1 FROM money_entries s
         WHERE s.related_entry_id = c.id AND s.kind = 'cash_adjusted' AND s.voided_at IS NULL)`.as(
        'settled',
      ),
    )
    .where('c.storeId', 'in', [...new Set(adjusted.map((row) => row.storeId))])
    .where('c.kind', '=', 'cash_counted')
    .where('c.createdAt', '<', String(period.beforeMs))
    .orderBy('c.createdAt', 'desc')
    .orderBy('c.id', 'desc')
    .execute();
  const drawerOf = new Map<string, AnsweredCount[]>();
  const byDrawer = new Map<string, AnsweredCount[]>();
  for (const row of counts) {
    const key = `${row.storeId}:${row.drawer ?? ''}`;
    const drawer = byDrawer.get(key) ?? [];
    byDrawer.set(key, drawer);
    drawerOf.set(row.id, drawer);
    drawer.push({
      id: row.id,
      shift: row.countShift as CountShift | null,
      countedBy: row.createdBy,
      countedAt: Number(row.createdAt),
      checkedCount: row.relatedEntryId,
      difference: row.expectedSeen === null ? 0 : Number(row.amount) - Number(row.expectedSeen),
      settled: row.settled,
    });
  }
  return adjusted.flatMap((row) => {
    const amount = Number(row.amount);
    const drawer = row.countId === null ? undefined : drawerOf.get(row.countId);
    const count = drawer?.find((one) => one.id === row.countId);
    const shares =
      drawer === undefined || count === undefined
        ? [{ userId: row.createdBy, amount }]
        : answersFor(drawer, count, amount);
    // One person may answer for two shifts in a row: one line of theirs.
    const own = new Map<string, number>();
    for (const share of shares) own.set(share.userId, (own.get(share.userId) ?? 0) + share.amount);
    return [...own]
      .filter(([, value]) => value !== 0)
      .map(([userId, value]) => ({
        id: row.id,
        storeId: row.storeId,
        at: Number(row.at),
        userId,
        amount: value,
      }));
  });
}
