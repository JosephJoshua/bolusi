// What a part was last bought for, and from whom (docs/ai.md, "Answering a question"): read off the
// deliveries that stand, by whoever may read what the stock cost.
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { sql } from 'kysely';
import { z } from 'zod';

import { serverWords } from '../words.js';
import { appReads } from './app-reads.js';
import { entries, facts, pieces, type EntryOf } from './entry-kit.js';
import { searchItems } from './records.js';
import { storeIds, storesFor, tool, ToolRefusal } from './tool-kit.js';

/** The matching parts told of, and the buys told of each. */
const PARTS_TOLD = 6;
const BUYS_TOLD = 3;

/**
 * What came in of these goods in these stores and stands: `rp` is a piece's price on the nota, as a
 * price list says it, without the nota's ongkir and discount. Where no nota says it, the cost typed
 * when it came in, or was first counted. Goods from another store, and those a supplier sent back or
 * replaced, came at an average and were not bought.
 */
const boughtIn = (db: TenantDb, stores: readonly string[], items: readonly string[]) =>
  db
    .selectFrom('inventoryMovements as m')
    .leftJoin('inventoryCosts as c', 'c.movementId', 'm.id')
    .leftJoin('purchasingReceipts as d', (join) =>
      join.onRef('d.id', '=', 'm.useId').on('m.useKind', '=', 'purchase_receipt'),
    )
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom((inner) =>
            inner
              .selectFrom('purchasingBills as b')
              .innerJoin('purchasingBillLines as l', 'l.billId', 'b.id')
              .select(['b.id', 'b.billedOn', 'l.position'])
              .select(sql<string>`round(l.unit_price::numeric / l.pack_size)`.as('rp'))
              .select(
                sql<boolean>`min(l.unit_price::numeric / l.pack_size) OVER () = max(l.unit_price::numeric / l.pack_size) OVER ()`.as(
                  'agree',
                ),
              )
              .whereRef('b.orderId', '=', 'd.orderId')
              .whereRef('l.itemId', '=', 'm.itemId')
              .where('b.voidedAt', 'is', null)
              .where('l.unitPrice', '>', '0')
              .as('all'),
          )
          .select(['all.id', 'all.rp'])
          // Notas of one order at two prices: which delivery each is for is not known.
          .where('all.agree', '=', true)
          .orderBy('all.billedOn', 'desc')
          .orderBy('all.id', 'desc')
          .orderBy('all.position')
          .limit(1)
          .as('nota'),
      (join) => join.onTrue(),
    )
    .select(['m.itemId', 'm.storeId', 'm.at'])
    .select(sql<string | null>`coalesce(nota.rp, nullif(c.unit_cost, 0))`.as('rp'))
    .where('m.storeId', 'in', [...stores])
    .where('m.itemId', 'in', [...items])
    .where(({ not, exists, selectFrom }) =>
      not(
        exists(
          selectFrom('inventoryMovements as r')
            .select('r.id')
            .whereRef('r.itemId', '=', 'm.itemId')
            .whereRef('r.storeId', '=', 'm.storeId')
            .whereRef('r.useId', '=', 'm.useId')
            .where('r.kind', '=', 'reversed'),
        ),
      ),
    );

const DELIVERED = sql<boolean>`(m.kind = 'received' AND coalesce(m.use_kind, 'purchase_receipt') = 'purchase_receipt')`;

export interface OwnPrice {
  readonly rp: number;
  readonly storeId: string;
  readonly at: number | null;
}

/** What each of these goods was last bought for in any of the stores. */
export async function lastBought(
  db: TenantDb,
  stores: readonly string[],
  items: readonly string[],
): Promise<Map<string, OwnPrice>> {
  if (items.length === 0) return new Map();
  const rows = await boughtIn(db, stores, items)
    .where(sql<boolean>`(m.kind = 'counted' OR ${DELIVERED})`)
    .where(sql<boolean>`coalesce(nota.rp, nullif(c.unit_cost, 0)) > 0`)
    .distinctOn('m.itemId')
    .orderBy('m.itemId')
    .orderBy('m.at', 'desc')
    .orderBy('m.id', 'desc')
    .execute();
  return new Map(
    rows.map((row) => [
      row.itemId,
      { rp: Number(row.rp), storeId: row.storeId, at: Number(row.at) },
    ]),
  );
}

export const PART_BUY_TOOLS = {
  last_buys: tool({
    description:
      'What the business paid for a part or goods each of the last times it was bought: the price of one piece, the supplier, the day, the store and how many. Use it for "terakhir beli LCD A15 berapa, dari siapa?", harga beli, harga modal.',
    args: z.object({
      words: z.string().min(1).describe('the part by name, phone or barcode'),
      supplier: z.string().optional().describe('only bought from this supplier'),
      storeIds,
    }),
    look: ({ words }) => ({ kind: 'buys', words }),
    async run(args, on) {
      serverWords();
      const stores = await storesFor(on, INVENTORY_PERMISSION.readCost, args.storeIds);
      const billsIn = new Set(await on.person.readable(PURCHASING_PERMISSION.bills));
      const parts = (await searchItems(on.db, args.words)).slice(0, PARTS_TOLD);
      if (parts.length === 0) throw new ToolRefusal('No part is called so: try other words.');
      const supplier = args.supplier?.trim() ?? '';
      const ranked = boughtIn(
        on.db,
        stores,
        parts.map((one) => one.id),
      )
        .leftJoin('purchasingOrders as o', 'o.id', 'd.orderId')
        .leftJoin('purchasingSuppliers as s', 's.id', 'o.supplierId')
        .select(['m.id', 'm.qty', 'nota.id as billId', 's.name as supplier', 'o.orderNumber'])
        .select(
          sql<number>`row_number() OVER (PARTITION BY m.item_id ORDER BY m.at DESC, m.id DESC)`.as(
            'nth',
          ),
        )
        .where(DELIVERED)
        .$if(supplier !== '', (query) =>
          query.where('s.name', 'ilike', `%${supplier.replace(/[%_\\]/g, '\\$&')}%`),
        )
        .as('buys');
      const rows = await on.db
        .selectFrom(ranked)
        .selectAll()
        .where('nth', '<=', BUYS_TOLD)
        .orderBy('at', 'desc')
        .execute();
      const listed = parts.flatMap(({ id, name }) =>
        rows
          .filter((row) => row.itemId === id)
          .map((row): EntryOf => ({
            id: row.id,
            storeId: row.storeId,
            title: name,
            at: Number(row.at),
            ...(row.rp === null ? {} : { value: { value: Number(row.rp), unit: 'rp' as const } }),
            facts: facts(
              row.rp === null ? 'Harga belum dicatat' : null,
              row.supplier === null ? 'Tanpa catatan supplier' : `Dari ${row.supplier}`,
              pieces(Number(row.qty)),
            ),
            record:
              row.billId !== null && billsIn.has(row.storeId)
                ? { kind: 'purchasing.bill', id: row.billId }
                : { kind: 'inventory.item', id },
          })),
      );
      const bought = new Set(rows.map((row) => row.itemId));
      const outcome = entries(on, appReads(on), 'buys', listed, {
        note: `Rp is the price of one piece, the newest first for each part, at most ${String(BUYS_TOLD)} each. Best match first; leave out matches that are clearly another item. In the answer say the last price, the supplier and the day. One with no Rp came in before its price was recorded: say so.`,
        [supplier === '' ? 'noDelivery' : 'noneFromThisSupplier']: parts
          .filter((one) => !bought.has(one.id))
          .map((one) => one.name),
      });
      return {
        ...outcome,
        reads: [{ permission: INVENTORY_PERMISSION.readCost, storeIds: stores }],
      };
    },
  }),
};
