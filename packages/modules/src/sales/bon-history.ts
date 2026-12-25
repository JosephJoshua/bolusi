// What a customer's bon limit was at a moment gone by, from the changes the store kept. A servisan
// taken home unpaid stays what it was then: bon of a customer with a limit, or an owner's one-off
// "Bayar nanti" to one without, whatever their limit becomes afterwards.
import type { QueryContext } from '@bolusi/core';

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

/** The limit each of these customers of this store could owe up to on bon at a moment; 0 for none. */
export async function bonLimitsThen(
  { db, tenantId, storeId }: Scope,
  customerIds: readonly string[],
): Promise<(customerId: string, at: number) => number> {
  if (customerIds.length === 0) return () => 0;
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
    const limit = lastBy(own.get(customerId), at)?.bonLimit ?? null;
    if (limit !== null) return Number(limit);
    const category = lastBy(filed.get(customerId), at)?.categoryId ?? null;
    const listed =
      category === null || (archivedAt.get(category) ?? Infinity) <= at ? tenantId : category;
    return Number(lastBy(ofCategory.get(listed), at)?.bonLimit ?? 0);
  };
}
