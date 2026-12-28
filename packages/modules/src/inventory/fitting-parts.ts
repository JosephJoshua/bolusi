// The spareparts listed for one phone model: what the take step offers first, and the only ones that
// may come into stock out of a dead phone.
import type { Kysely } from 'kysely';

import { fitsPhone, modelKeyPart } from '../shared/model-key.js';
import type { InventoryDatabase } from './schema.js';

/** By `fitsPhone`, so "Samsung A14" finds the parts picked for the Galaxy A14. */
export async function fittingPartIds(
  db: Pick<Kysely<InventoryDatabase>, 'selectFrom'>,
  tenantId: string,
  phone: { readonly brand: string; readonly model: string },
): Promise<string[]> {
  const part = modelKeyPart(phone);
  if (part === null) return [];
  const listed = await db
    .selectFrom('inventoryItemFits as f')
    .innerJoin('inventoryItems as p', (join) =>
      join.onRef('p.id', '=', 'f.itemId').onRef('p.tenantId', '=', 'f.tenantId'),
    )
    .leftJoin('inventoryCategories as c', 'c.id', 'p.categoryId')
    .select(['f.itemId', 'f.brand', 'f.model'])
    .where('f.tenantId', '=', tenantId)
    .where('f.modelKey', 'like', `%${part}%`)
    .where((eb) => eb.or([eb('p.categoryId', 'is', null), eb('c.isPart', '=', 1)]))
    .execute();
  return [...new Set(listed.filter((fit) => fitsPhone(fit, phone)).map((fit) => fit.itemId))];
}
