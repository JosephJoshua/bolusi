// Stok di toko lain (owner decision 2026-12-10): every store's pieces on the shelf of the parts
// asked, counted as Barang counts them (inventory queries `stockByPart`): the latest count of the
// shelf plus every movement after it, by when it happened, and whether the part lies still there
// (inventory `slowItems`), and how many requests still open ask of it. Pieces only, never a cost.
import { SLOW_DAYS } from '@bolusi/modules/inventory';
import type { StockElsewhereRes } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { sql } from 'kysely';

const DAY_MS = 86_400_000;

export async function stockElsewhere(
  db: TenantDb,
  itemIds: readonly string[],
  now: number,
): Promise<StockElsewhereRes> {
  const stores = await db
    .selectFrom('stores')
    .select(['id', 'name', 'kind'])
    .where('closedAt', 'is', null)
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
      // A count alone does not wake a part.
      sql<string | null>`max(m.at) filter (where m.kind <> 'counted'
        and (m.place = 'stock' or m.from_place = 'stock'))`.as('movedAt'),
      // One only ever counted has been still since its first count.
      sql<string | null>`min(m.at) filter (where m.place = 'stock' or m.from_place = 'stock')`.as(
        'firstAt',
      ),
    ])
    .where('m.itemId', 'in', ids)
    .groupBy(['m.storeId', 'm.itemId'])
    .execute();
  const asked = new Map<string, number>();
  for (const request of await db
    .selectFrom('inventoryStockRequests')
    .select(['fromStoreId', 'linesJson'])
    .where('closedAs', 'is', null)
    .execute()) {
    const lines = JSON.parse(request.linesJson) as readonly { itemId: string; qty: number }[];
    for (const line of lines) {
      const key = `${request.fromStoreId}:${line.itemId}`;
      asked.set(key, (asked.get(key) ?? 0) + line.qty);
    }
  }
  const idleSince = now - SLOW_DAYS * DAY_MS;
  const held = new Map(
    rows.map((row) => {
      const onHand = Number(row.onHand);
      const idle = onHand > 0 && Number(row.movedAt ?? row.firstAt) < idleSince;
      return [`${row.storeId}:${row.itemId}`, { onHand, idle }];
    }),
  );
  return {
    stores: stores.map((store) => ({
      id: store.id,
      name: store.name,
      kind: store.kind,
      items: ids.map((itemId) => ({
        itemId,
        ...(held.get(`${store.id}:${itemId}`) ?? { onHand: 0, idle: false }),
        asked: asked.get(`${store.id}:${itemId}`) ?? 0,
      })),
    })),
  };
}
