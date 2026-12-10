// Stok di toko lain (owner decision 2026-12-10): every store's pieces on the shelf of the parts
// asked, counted as Barang counts them (inventory queries `stockByPart`): the latest count of the
// shelf plus every movement after it, by when it happened. Pieces only, never a cost.
import type { StockElsewhereRes } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

export async function stockElsewhere(
  db: TenantDb,
  itemIds: readonly string[],
): Promise<StockElsewhereRes> {
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'name', 'kind'])
    .orderBy('name')
    .execute();
  const ids = [...new Set(itemIds)];
  const latest = db
    .selectFrom('inventoryMovements')
    .select([
      'storeId',
      'itemId',
      'counted',
      'at',
      'id',
      sql<number>`row_number() over (partition by store_id, item_id order by at desc, id desc)`.as(
        'rn',
      ),
    ])
    .where('itemId', 'in', ids)
    .where('kind', '=', 'counted')
    .where('place', '=', 'stock');
  const rows = await db
    .selectFrom('inventoryMovements as m')
    .leftJoin(latest.as('l'), (join) =>
      join
        .onRef('l.storeId', '=', 'm.storeId')
        .onRef('l.itemId', '=', 'm.itemId')
        .on('l.rn', '=', 1),
    )
    .select([
      'm.storeId',
      'm.itemId',
      sql<string>`coalesce(max(l.counted), 0) + coalesce(sum(case
        when m.kind <> 'counted' and (l.at is null or m.at > l.at or (m.at = l.at and m.id > l.id))
        then (case when m.place = 'stock' then m.qty else 0 end)
          - (case when m.from_place = 'stock' then m.qty else 0 end)
        else 0 end), 0)`.as('onHand'),
    ])
    .where('m.itemId', 'in', ids)
    .groupBy(['m.storeId', 'm.itemId'])
    .execute();
  const held = new Map(rows.map((row) => [`${row.storeId}:${row.itemId}`, Number(row.onHand)]));
  return {
    stores: stores.map((store) => ({
      id: store.id,
      name: store.name,
      kind: store.kind,
      items: ids.map((itemId) => ({ itemId, onHand: held.get(`${store.id}:${itemId}`) ?? 0 })),
    })),
  };
}
