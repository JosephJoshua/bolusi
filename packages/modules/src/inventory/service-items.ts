// Jasa ("Pasang tempered glass", "Ongkir"): items in a service category, sold with no stock. A
// category is Jasa from the day it is made and an item never moves in or out of one (rules.ts), so
// whether an item is Jasa never changes.
import type { Kysely } from 'kysely';

import type { InventoryDatabase } from './schema.js';

/** Which of these items are Jasa. */
export async function serviceItemIds(
  /** Any module's database, query side or judging side: each holds inventory's tables. */
  db: object,
  tenantId: string,
  itemIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await (db as Kysely<InventoryDatabase>)
    .selectFrom('inventoryItems as i')
    .innerJoin('inventoryCategories as c', 'c.id', 'i.categoryId')
    .select('i.id')
    .where('i.tenantId', '=', tenantId)
    .where('c.tenantId', '=', tenantId)
    .where('i.id', 'in', [...itemIds])
    .where('c.service', '=', 1)
    .execute();
  return new Set(rows.map((row) => row.id));
}
