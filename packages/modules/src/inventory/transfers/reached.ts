// Goods between stores that reached someone (shared/reached.ts): a Kiriman on its way here, one
// that came in at the other store, and a Permintaan barang asked of this store or declined.
import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';
import { z } from 'zod';

import type { Reached, ReachedPick } from '../../shared/reached.js';
import { INVENTORY_PERMISSION } from '../constants.js';
import type { InventoryDatabase } from '../schema.js';
import { waits } from './requests.js';
import { loadTransferStates } from './state.js';

type Db = ReadonlyProjectionDb<InventoryDatabase>;

const NAMES_NONE = (pick: ReachedPick): boolean => 'ids' in pick && pick.ids.length === 0;

/** Kiriman nothing of which has come in yet, for whoever counts goods in at the other store. */
export async function transfersSent(
  db: Db,
  tenantId: string,
  pick: ReachedPick,
): Promise<Reached[]> {
  if (NAMES_NONE(pick)) return [];
  const query = db
    .selectFrom('inventoryTransfers')
    .select('id')
    .where('tenantId', '=', tenantId)
    .where('cancelledAt', 'is', null);
  const rows = await (
    'ids' in pick
      ? query.where('id', 'in', pick.ids)
      : query.where('toStoreId', '=', pick.storeId).where('sentAt', '>=', pick.since)
  ).execute();
  const states = await loadTransferStates(
    db,
    tenantId,
    rows.map((row) => row.id),
  );
  return [...states.values()]
    .filter((state) =>
      // Not by its stage: the movements that left the shelf may sync a moment after it.
      state.lines.every(
        ({ arrived, back, lost, broken, damaged }) =>
          arrived + back + lost + broken + damaged === 0,
      ),
    )
    .map((state) => ({
      kind: 'goodsSent',
      id: state.id,
      storeId: state.toStoreId,
      userId: null,
      permission: INVENTORY_PERMISSION.receive,
      by: state.sentBy,
      at: state.sentAt,
    }));
}

/** Arrivals the other store counted in, for whoever sent the Kiriman. */
export async function transfersArrived(
  db: Db,
  tenantId: string,
  pick: ReachedPick,
): Promise<Reached[]> {
  if (NAMES_NONE(pick)) return [];
  const query = db
    .selectFrom('inventoryTransferArrivals as a')
    .innerJoin('inventoryTransfers as t', 't.id', 'a.transferId')
    .select(['t.id', 't.storeId', 't.sentBy', 'a.userId', 'a.at'])
    .where('a.tenantId', '=', tenantId)
    .where('a.voidedAt', 'is', null)
    // Broken pieces an owner's decision charged came in no second time.
    .where('a.settlementId', 'is', null);
  const rows = await (
    'ids' in pick
      ? query.where('a.id', 'in', pick.ids)
      : query.where('t.storeId', '=', pick.storeId).where('a.at', '>=', pick.since)
  ).execute();
  return rows.map((row) => ({
    kind: 'goodsArrived',
    id: row.id,
    storeId: row.storeId,
    userId: row.sentBy,
    permission: INVENTORY_PERMISSION.read,
    by: row.userId,
    at: Number(row.at),
  }));
}

/** Permintaan barang waiting for this store's answer, and those the store asked declined. */
export async function requestsReached(
  db: Db,
  tenantId: string,
  pick: ReachedPick,
): Promise<Reached[]> {
  if (NAMES_NONE(pick)) return [];
  let query = db
    .selectFrom('inventoryStockRequests')
    .select([
      'id',
      'storeId',
      'fromStoreId',
      'createdBy',
      'createdAt',
      'closedAs',
      'closedBy',
      'closedAt',
    ])
    .select(waits)
    .where('tenantId', '=', tenantId);
  if ('ids' in pick) query = query.where('id', 'in', pick.ids);
  else {
    const { storeId, since } = pick;
    query = query.where((eb) =>
      eb.or([
        eb.and([eb('fromStoreId', '=', storeId), eb('createdAt', '>=', since)]),
        eb.and([eb('storeId', '=', storeId), eb('closedAt', '>=', since)]),
      ]),
    );
  }
  return (await query.execute()).flatMap((row): Reached[] => {
    const news: Reached | null =
      Number(row.waits) === 1
        ? {
            kind: 'goodsAsked',
            id: row.id,
            storeId: row.fromStoreId,
            userId: null,
            permission: INVENTORY_PERMISSION.transfer,
            by: row.createdBy,
            at: Number(row.createdAt),
          }
        : row.closedAs === 'declined' && row.closedBy !== null
          ? {
              kind: 'goodsDeclined',
              id: row.id,
              storeId: row.storeId,
              userId: row.createdBy,
              permission: INVENTORY_PERMISSION.read,
              by: row.closedBy,
              at: Number(row.closedAt),
            }
          : null;
    return news === null || ('storeId' in pick && news.storeId !== pick.storeId) ? [] : [news];
  });
}

export const goodsReachedInput = z.object({ since: z.number().int() }).strict();

/** What reached this store since a moment, for the installed PC app. */
export const goodsReachedQuery = {
  name: 'goodsReached',
  permission: INVENTORY_PERMISSION.read,
  input: goodsReachedInput,
  handler: async (
    { since }: z.output<typeof goodsReachedInput>,
    qctx: QueryContext<InventoryDatabase>,
  ): Promise<QueryPage<Reached>> => {
    const { db, tenantId } = qctx;
    const pick = { storeId: qctx.storeId ?? '', since };
    const news = [
      ...(await transfersSent(db, tenantId, pick)),
      ...(await transfersArrived(db, tenantId, pick)),
      ...(await requestsReached(db, tenantId, pick)),
    ];
    return { rows: news.filter((one) => one.at >= since), nextCursor: null };
  },
} as const;
