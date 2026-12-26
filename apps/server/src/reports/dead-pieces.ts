// Pieces put into Rusak as the supplier's fault (`rusakCause`) with no servisan claim to count them:
// found broken on the shelf, bad once fitted on a servisan, or brought back by whoever bought them.
// A claimed servisan's old part is counted by its claim (returns.ts `readClaims`) and never here.
import type { TenantDb } from '@bolusi/db-server';
import { PART_USE_KINDS, type RusakCause } from '@bolusi/modules/inventory';

import type { Period } from './tables.js';

export interface DeadPieces {
  readonly movementId: string;
  readonly itemId: string;
  /** The servisan they were tried on; null for pieces off the shelf or a sale. */
  readonly ticketId: string | null;
  /** The movement they left the shelf by, which names their supplier; null when none is known. */
  readonly takeId: string | null;
  readonly qty: number;
}

/** The dead pieces put into Rusak in the days, at `stores`, less those an owner put back to use. */
export async function readDeadPieces(
  db: TenantDb,
  stores: ReadonlySet<string>,
  period: Pick<Period, 'fromMs' | 'beforeMs'>,
): Promise<readonly DeadPieces[]> {
  if (stores.size === 0) return [];
  const rows = await db
    .selectFrom('inventoryMovements as m')
    .leftJoin('repairTickets as t', (join) =>
      join.onRef('t.id', '=', 'm.useId').on('m.useKind', '=', PART_USE_KINDS[0]),
    )
    .select(['m.id', 'm.itemId', 'm.storeId', 'm.useId', 'm.fromPlace', 'm.at', 'm.qty'])
    .select(['t.id as ticketId', 'm.kind', 'm.place'])
    .where('m.storeId', 'in', [...stores])
    .where((eb) =>
      eb.or([
        eb.and([
          eb('m.place', '=', 'rusak'),
          eb('m.rusakCause', '=', 'supplier' satisfies RusakCause),
          eb('m.qty', '>', 0),
          eb('t.claimOfTicketId', 'is', null),
        ]),
        eb.and([eb('m.kind', '=', 'moved'), eb('m.fromPlace', '=', 'rusak')]),
      ]),
    )
    .where('m.at', '>=', String(period.fromMs))
    .where('m.at', '<', String(period.beforeMs))
    .orderBy('m.at')
    .orderBy('m.id')
    .execute();
  const found: { row: (typeof rows)[number]; left: number }[] = [];
  for (const row of rows) {
    if (row.fromPlace !== 'rusak') {
      found.push({ row, left: Number(row.qty) });
      continue;
    }
    // Good after all: the latest of them put aside at that store first.
    let back = Number(row.qty);
    for (const one of [...found].reverse()) {
      if (one.row.itemId !== row.itemId || one.row.storeId !== row.storeId) continue;
      const taken = Math.min(back, one.left);
      one.left -= taken;
      back -= taken;
    }
  }
  const dead = found.filter((one) => one.left > 0);
  // Pieces that came back into Rusak left the shelf by an earlier take or sale of the same use.
  const uses = [
    ...new Set(
      dead.flatMap(({ row }) => (row.fromPlace === null && row.useId !== null ? [row.useId] : [])),
    ),
  ];
  const takes = new Map<string, string>();
  if (uses.length > 0) {
    const left = await db
      .selectFrom('inventoryMovements')
      .select(['id', 'itemId', 'useId'])
      .where('storeId', 'in', [...stores])
      .where('useId', 'in', uses)
      .where('kind', 'in', ['taken', 'sold'])
      .where('qty', '<', 0)
      .orderBy('at')
      .orderBy('id')
      .execute();
    for (const take of left) takes.set(`${take.useId ?? ''}|${take.itemId}`, take.id);
  }
  return dead.map(({ row, left }) => ({
    movementId: row.id,
    itemId: row.itemId,
    ticketId: row.ticketId,
    // Moved straight off the shelf, the movement itself is what they left it by. A warranty swap's
    // is the new piece's: whose the old one was, nobody can say.
    takeId: row.kind === 'moved' ? row.id : (takes.get(`${row.useId ?? ''}|${row.itemId}`) ?? null),
    qty: left,
  }));
}

/** Pieces of `itemIds` sold over the counter in the days, less those that came back. */
export async function readSoldPieces(
  db: TenantDb,
  stores: ReadonlySet<string>,
  period: Pick<Period, 'fromMs' | 'beforeMs'>,
  itemIds: readonly string[],
): Promise<
  readonly {
    /** The sale they left the shelf by, which names their supplier. */
    readonly takeId: string;
    readonly itemId: string;
    readonly qty: number;
  }[]
> {
  if (itemIds.length === 0 || stores.size === 0) return [];
  const rows = await db
    .selectFrom('inventoryMovements')
    .select(['id', 'itemId', 'useId', 'qty'])
    .where('storeId', 'in', [...stores])
    .where('itemId', 'in', [...itemIds])
    .where('kind', '=', 'sold')
    // A warranty swap's move into Rusak is no sale.
    .where('fromPlace', 'is', null)
    .where('at', '>=', String(period.fromMs))
    .where('at', '<', String(period.beforeMs))
    .orderBy('at')
    .orderBy('id')
    .execute();
  const sales = new Map<string, string>();
  return rows.flatMap((row) => {
    const key = `${row.useId ?? ''}|${row.itemId}`;
    if (Number(row.qty) < 0) sales.set(key, row.id);
    // Back after the days it was sold in: those days count it as sold already.
    const takeId = sales.get(key);
    return takeId === undefined ? [] : [{ takeId, itemId: row.itemId, qty: -Number(row.qty) }];
  });
}
