// Slow items: parts a store still holds that nothing has happened to for `SLOW_DAYS`. Nothing
// taken, sold, received, sent or put back; a count alone does not wake a part. A part the store has
// only ever counted has been still since its first count, so one added today is not slow. A part
// that sold out is not slow (nothing is on the shelf), and neither is one restocked lately. Read the
// same way on the device (Barang) and on the server (Tanya AI, the evening summary).
import { sql } from 'kysely';

import type { ReadonlyProjectionDb } from '@bolusi/core';

import { DAY_MS } from './reorder.js';
import type { InventoryDatabase } from './schema.js';
import { stockByPart } from './stock-sql.js';

/** Days with stock on the shelf and no movement before a part counts as slow. */
export const SLOW_DAYS = 90;

export interface SlowScope {
  readonly db: ReadonlyProjectionDb<InventoryDatabase>;
  readonly tenantId: string;
  readonly storeId: string;
}

export interface SlowItem {
  readonly itemId: string;
  /** Pieces on the shelf. */
  readonly onHand: number;
  /** When the part last moved (not a count), or null when the store has only ever counted it. */
  readonly lastMovedAt: number | null;
}

/**
 * The store's slow items as they stood at `at`, by part id. Jasa keeps no stock and an archived
 * part is no longer sold, so neither is listed.
 */
export async function slowItems(
  scope: SlowScope,
  at: number,
): Promise<ReadonlyMap<string, SlowItem>> {
  const { db, tenantId, storeId } = scope;
  const held = await stockByPart(scope, 'stock', undefined, at).execute();
  const onHand = new Map(
    held.map((row) => [row.itemId, Number(row.onHand)] as const).filter(([, qty]) => qty > 0),
  );
  if (onHand.size === 0) return new Map();

  const moved = await db
    .selectFrom('inventoryMovements')
    .select([
      'itemId',
      sql<number | string | null>`max(case when kind <> 'counted' then at end)`.as('lastAt'),
      sql<number | string>`min(at)`.as('firstAt'),
    ])
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('at', '<', at)
    .where((eb) => eb.or([eb('place', '=', 'stock'), eb('fromPlace', '=', 'stock')]))
    .groupBy('itemId')
    .execute();
  const lastMoved = new Map(
    moved.map((row) => [row.itemId, row.lastAt === null ? null : Number(row.lastAt)]),
  );
  const stillSince = new Map(
    moved.map((row) => [row.itemId, Number(row.lastAt ?? row.firstAt)] as const),
  );

  const since = at - SLOW_DAYS * DAY_MS;
  const idle = [...onHand.keys()].filter((id) => (stillSince.get(id) ?? at) < since);
  const slow = new Map<string, SlowItem>();
  for (let i = 0; i < idle.length; i += 500) {
    const kept = await db
      .selectFrom('inventoryItems as p')
      .leftJoin('inventoryCategories as c', 'c.id', 'p.categoryId')
      .select(['p.id'])
      .where('p.tenantId', '=', tenantId)
      .where('p.id', 'in', idle.slice(i, i + 500))
      .where('p.archived', '=', 0)
      .where((eb) => eb.or([eb('c.service', 'is', null), eb('c.service', '=', 0)]))
      .execute();
    for (const { id } of kept) {
      slow.set(id, {
        itemId: id,
        onHand: onHand.get(id)!,
        lastMovedAt: lastMoved.get(id) ?? null,
      });
    }
  }
  return slow;
}
