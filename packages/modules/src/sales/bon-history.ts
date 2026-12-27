// What a customer's bon terms were at a moment gone by, from the changes the store kept. A servisan
// taken home unpaid stays what it was then: bon of a customer with a limit, or an owner's one-off
// "Bayar nanti" to one without, whatever their limit becomes afterwards. It falls due by the
// category they bought at then, too, as a sale does by its own.
import type { QueryContext } from '@bolusi/core';

import { DEFAULT_BON_DAYS } from './constants.js';
import type { SalesDatabase } from './schema.js';

type Scope = Pick<QueryContext<SalesDatabase>, 'db' | 'tenantId' | 'storeId'>;

/** The last of a history (oldest first) set by `at`. */
function lastBy<T extends { readonly setAt: number | string }>(
  history: readonly T[] | undefined,
  at: number,
): T | undefined {
  return history?.filter((row) => Number(row.setAt) <= at).at(-1);
}

function grouped<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
}

/**
 * The days bon stays unpaid before it is overdue, by the price category it was taken at. One off the
 * list since keeps the days it had.
 */
export async function categoryBonDays({
  db,
  tenantId,
}: Pick<Scope, 'db' | 'tenantId'>): Promise<(categoryId: string) => number> {
  const days = new Map(
    (
      await db
        .selectFrom('salesPriceCategories')
        .select(['id', 'bonDays'])
        .where('tenantId', '=', tenantId)
        .execute()
    ).map((row) => [row.id, Number(row.bonDays)]),
  );
  return (categoryId) => days.get(categoryId) ?? DEFAULT_BON_DAYS;
}

export interface BonTermsThen {
  /** The limit they could owe up to on bon; 0 for none. */
  readonly limit: number;
  readonly categoryId: string;
}

/** The bon terms each of these customers of this store had at a moment. */
export async function bonTermsThen(
  { db, tenantId, storeId }: Scope,
  customerIds: readonly string[],
): Promise<(customerId: string, at: number) => BonTermsThen> {
  if (customerIds.length === 0) return () => ({ limit: 0, categoryId: tenantId });
  const own = grouped(
    await db
      .selectFrom('salesCustomerBonLimits')
      .select(['customerId', 'bonLimit', 'setAt'])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId ?? '')
      .where('customerId', 'in', [...customerIds])
      .orderBy('setAt')
      .orderBy('id')
      .execute(),
    (row) => row.customerId,
  );
  const filed = grouped(
    await db
      .selectFrom('salesCustomerCategories')
      .select(['customerId', 'categoryId', 'setAt'])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId ?? '')
      .where('customerId', 'in', [...customerIds])
      .orderBy('setAt')
      .orderBy('id')
      .execute(),
    (row) => row.customerId,
  );
  const ofCategory = grouped(
    await db
      .selectFrom('salesCategoryBonLimits')
      .select(['categoryId', 'bonLimit', 'setAt'])
      .where('tenantId', '=', tenantId)
      .orderBy('setAt')
      .orderBy('id')
      .execute(),
    (row) => row.categoryId,
  );
  // An archived category's last change is its archiving: from then on its customers buy at Umum.
  const archivedAt = new Map(
    (
      await db
        .selectFrom('salesPriceCategories')
        .select(['id', 'updatedAt'])
        .where('tenantId', '=', tenantId)
        .where('archived', '=', 1)
        .execute()
    ).map((row) => [row.id, Number(row.updatedAt)]),
  );
  return (customerId, at) => {
    const filedAt = lastBy(filed.get(customerId), at)?.categoryId ?? null;
    const categoryId =
      filedAt === null || (archivedAt.get(filedAt) ?? Infinity) <= at ? tenantId : filedAt;
    const limit =
      lastBy(own.get(customerId), at)?.bonLimit ??
      lastBy(ofCategory.get(categoryId), at)?.bonLimit ??
      0;
    return { limit: Number(limit), categoryId };
  };
}
