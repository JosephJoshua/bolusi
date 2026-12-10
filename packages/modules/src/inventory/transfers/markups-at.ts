// The markup a Gudang had on each part's category at one moment (shipping-price.ts): a Kiriman is
// priced at the markup in force when it was sent, however late it arrives or the markup changes.
import type { Kysely } from 'kysely';

import type { InventoryDatabase } from '../schema.js';

type Db = Pick<Kysely<InventoryDatabase>, 'selectFrom'>;

/** Each part's markup at the Gudang `storeId` as it stood at `at`, whole percent; absent with none. */
export async function markupsAt(
  db: Db,
  args: {
    readonly tenantId: string;
    readonly storeId: string;
    readonly itemIds: readonly string[];
    readonly at: number;
  },
): Promise<ReadonlyMap<string, number>> {
  if (args.itemIds.length === 0) return new Map();
  const items = await db
    .selectFrom('inventoryItems')
    .select(['id', 'categoryId'])
    .where('tenantId', '=', args.tenantId)
    .where('id', 'in', [...args.itemIds])
    .execute();
  const categories = [
    ...new Set(items.flatMap((item) => (item.categoryId === null ? [] : [item.categoryId]))),
  ];
  if (categories.length === 0) return new Map();
  const history = await db
    .selectFrom('inventoryMarkupHistory')
    .select(['categoryId', 'percent'])
    .where('tenantId', '=', args.tenantId)
    .where('storeId', '=', args.storeId)
    .where('categoryId', 'in', categories)
    .where('setAt', '<=', args.at)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  const byCategory = new Map<string, number | null>();
  for (const row of history) {
    byCategory.set(row.categoryId, row.percent === null ? null : Number(row.percent));
  }
  const markups = new Map<string, number>();
  for (const item of items) {
    const percent = item.categoryId === null ? null : (byCategory.get(item.categoryId) ?? null);
    if (percent !== null) markups.set(item.id, percent);
  }
  return markups;
}
