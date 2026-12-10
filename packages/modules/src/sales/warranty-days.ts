// "Garansi": the days each item category's warranty lasts, kept as every setting made, so a sale is
// covered by the days in force when it was made: an owner changing them later changes no sale
// already made. The rule, the sale and the settings read them here alike.
import type { Kysely } from 'kysely';

import type { SalesDatabase } from './schema.js';

/** Each category's days in force at `at` (the latest setting at or before it); absent: none. */
export async function warrantyDaysAt(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  tenantId: string,
  categoryIds: readonly string[],
  at: number,
): Promise<Map<string, number>> {
  if (categoryIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('salesWarranties')
    .select(['categoryId', 'days'])
    .where('tenantId', '=', tenantId)
    .where('categoryId', 'in', [...new Set(categoryIds)])
    .where('setAt', '<=', at)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  return new Map(rows.map((row) => [row.categoryId, Number(row.days)]));
}

/** The days in force now: every setting so far. */
export const NOW = Number.MAX_SAFE_INTEGER;
