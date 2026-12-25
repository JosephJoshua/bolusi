// How much a customer may owe here on bon, as the phone that recorded the debt knew it: one answer
// for a sale left on bon (sales/rules.ts) and a repaired phone taken home unpaid (repair/rules.ts).
import type { Kysely } from 'kysely';

import { knownFrom, type OpRuleContext } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import type { RepairCustomersTable } from '../repair/schema.js';
import { DAY_MS, SALES_OP } from './constants.js';
import type { SalesDatabase } from './schema.js';

type Db = Kysely<SalesDatabase & { readonly repairCustomers: RepairCustomersTable }>;

/** When a bon taken at `since` falls due, for a customer whose category gives `bonDays`. */
export function bonDueAt(since: number, bonDays: number): number {
  return since + bonDays * DAY_MS;
}

/** The changes that decide who may owe on bon, and how much. */
const BON_TERMS = [
  SALES_OP.priceCategoriesSet,
  SALES_OP.customerCategorySet,
  SALES_OP.customerBonLimitSet,
] as const;

/**
 * The categories a customer could buy at by what the selling phone knew, the one at the sale first:
 * any that stood from `since` up to the sale, as for prices (Joseph 2026-12-10).
 */
export async function categoriesSince(
  db: Db,
  op: SignedOperation,
  customerId: string,
  since: number,
): Promise<readonly string[]> {
  const scope = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
  const changes = await db
    .selectFrom('salesCustomerCategories')
    .select('setAt')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('customerId', '=', customerId)
    .where('setAt', '>', since)
    .where('setAt', '<=', op.timestamp)
    .execute();
  const found = new Set<string>();
  for (const at of [op.timestamp, ...changes.map((row) => Number(row.setAt)), since]) {
    found.add(await customerCategoryAt(db, scope, customerId, at));
  }
  return [...found];
}

/** A customer's price category at `at`: their own while it stood on the list, else Umum (the tenant id). */
export async function customerCategoryAt(
  db: Db,
  scope: { readonly tenantId: string; readonly storeId: string },
  customerId: string,
  at: number,
): Promise<string> {
  const last = await db
    .selectFrom('salesCustomerCategories')
    .select('categoryId')
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('customerId', '=', customerId)
    .where('setAt', '<=', at)
    .orderBy('setAt', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst();
  const categoryId = last?.categoryId ?? null;
  if (categoryId === null) return scope.tenantId;
  const listed = await db
    .selectFrom('salesPriceCategories')
    .select(['archived', 'updatedAt'])
    .where('id', '=', categoryId)
    .where('tenantId', '=', scope.tenantId)
    .executeTakeFirst();
  // An archived category's last change is its archiving: the list saves never touch it again.
  if (listed === undefined || (Number(listed.archived) === 1 && Number(listed.updatedAt) <= at)) {
    return scope.tenantId;
  }
  return categoryId;
}

/**
 * Of a history newest first, the entries in force at some time from `from` on: every change since,
 * and the one standing at `from`. `standing` says whether one stood at `from` at all.
 */
function inForceSince<T extends { readonly setAt: number | string }>(
  newestFirst: readonly T[],
  from: number,
): { readonly rows: readonly T[]; readonly standing: boolean } {
  const at = newestFirst.findIndex((row) => Number(row.setAt) <= from);
  return at === -1
    ? { rows: newestFirst, standing: false }
    : { rows: newestFirst.slice(0, at + 1), standing: true };
}

/**
 * The most a customer could owe on bon by what the selling phone knew: any limit in force from when
 * it last synced up to the sale, their own when set, else their category's. A phone offline has not
 * heard of a limit lowered meanwhile, as for prices (Joseph 2026-12-10); a sale stamped earlier only
 * finds the limits of that time.
 */
async function bonLimitAt(
  db: Db,
  op: SignedOperation,
  customerId: string,
  categoryId: string,
  from: number,
): Promise<number> {
  const own = inForceSince(
    await db
      .selectFrom('salesCustomerBonLimits')
      .select(['bonLimit', 'setAt'])
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .where('customerId', '=', customerId)
      .where('setAt', '<=', op.timestamp)
      .orderBy('setAt', 'desc')
      .orderBy('id', 'desc')
      .execute(),
    from,
  );
  const limits = own.rows.flatMap((row) => (row.bonLimit === null ? [] : [Number(row.bonLimit)]));
  // Their category's applies whenever they had no limit of their own.
  if (!own.standing || own.rows.some((row) => row.bonLimit === null)) {
    const category = inForceSince(
      await db
        .selectFrom('salesCategoryBonLimits')
        .select(['bonLimit', 'setAt'])
        .where('tenantId', '=', op.tenantId)
        .where('categoryId', '=', categoryId)
        .where('setAt', '<=', op.timestamp)
        .orderBy('setAt', 'desc')
        .orderBy('id', 'desc')
        .execute(),
      from,
    );
    limits.push(...category.rows.map((row) => Number(row.bonLimit)));
  }
  return Math.max(0, ...limits);
}

/**
 * The most a customer could owe on bon by what the counter's phone knew, for a sale or a repaired
 * phone; the highest of the categories they may have been in by then, whatever the prices were. Zero
 * without a phone number, as for a sale's bon. A record joined into another goes by the terms of the
 * one kept, or its own while the counter had not heard of the join.
 */
export async function customerBonLimit(
  op: SignedOperation,
  ctx: Pick<OpRuleContext<never>, 'deviceSyncedAt' | 'unheardFrom'>,
  db: Db,
  customerId: string,
): Promise<number> {
  const recorded = await db
    .selectFrom('repairCustomers')
    .select(['phone', 'joinedInto'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('id', '=', customerId)
    .executeTakeFirst();
  if (recorded === undefined || recorded.phone === null) return 0;
  const records = [customerId, ...(recorded.joinedInto === null ? [] : [recorded.joinedInto])];
  const since = await knownFrom(op, ctx, BON_TERMS, [
    op.tenantId,
    ...(op.storeId === null ? [] : [op.storeId]),
    ...records,
  ]);
  let limit = 0;
  for (const id of records) {
    for (const categoryId of await categoriesSince(db, op, id, since)) {
      limit = Math.max(limit, await bonLimitAt(db, op, id, categoryId, since));
    }
  }
  return limit;
}
