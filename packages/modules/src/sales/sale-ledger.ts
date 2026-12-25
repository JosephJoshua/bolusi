// What stands on a sale once owners lowered it and goods were swapped: read the same by its rules,
// its commands and its screens, so what is offered is what the server accepts.
import type { Kysely } from 'kysely';

import { documentTotal } from '../money/rules.js';
import { SALES_DOCUMENT_KIND } from './constants.js';
import type { SalesDatabase } from './schema.js';

type Db = Pick<Kysely<SalesDatabase>, 'selectFrom'>;

export interface SaleLookup {
  readonly tenantId: string;
  readonly storeId: string;
}

/**
 * What is still billed on a sale: its charge less everything taken off it, by its returns or by an
 * owner. Goods brought back are worth no more than this.
 */
export async function stillBilled(db: object, storeId: string, saleId: string): Promise<number> {
  const money = db as Parameters<typeof documentTotal>[0];
  const document = { kind: SALES_DOCUMENT_KIND, id: saleId };
  const charged = await documentTotal(money, storeId, document, 'charge_recorded');
  return Math.max(0, charged - (await documentTotal(money, storeId, document, 'charge_reduced')));
}

/** One "Tukar barang": pieces of `from`, worth `amount` there, that paid for the sale `to`. */
export interface SaleSwap {
  readonly from: string;
  readonly to: string;
  readonly amount: number;
}

/** Every swap that links to this sale, however far: the sales it came from and those after it. */
export async function linkedSwaps(
  db: Db,
  { tenantId, storeId }: SaleLookup,
  saleId: string,
): Promise<readonly SaleSwap[]> {
  const swaps = new Map<string, SaleSwap>();
  const seen = new Set([saleId]);
  let next = [saleId];
  while (next.length > 0) {
    const rows = await db
      .selectFrom('salesReturns')
      .select(['id', 'saleId', 'exchangeSaleId', 'amount'])
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where('exchangeSaleId', 'is not', null)
      .where((eb) => eb.or([eb('saleId', 'in', next), eb('exchangeSaleId', 'in', next)]))
      .execute();
    next = [];
    for (const row of rows) {
      if (row.exchangeSaleId === null) continue;
      swaps.set(row.id, {
        from: row.saleId,
        to: row.exchangeSaleId,
        amount: Number(row.amount),
      });
      for (const id of [row.saleId, row.exchangeSaleId]) {
        if (seen.has(id)) continue;
        seen.add(id);
        next.push(id);
      }
    }
  }
  return [...swaps.values()];
}

/**
 * When the return days of a sale start: its own time, or, for goods that replaced others ("Tukar
 * barang"), when the first of those were bought, so a swap never buys more days.
 */
export async function returnDaysFrom(
  db: Db,
  lookup: SaleLookup,
  sale: { readonly id: string; readonly soldAt: number },
): Promise<number> {
  const cameFrom = new Map(
    (await linkedSwaps(db, lookup, sale.id)).map((swap) => [swap.to, swap.from]),
  );
  let first = sale.id;
  for (let from = cameFrom.get(first); from !== undefined; from = cameFrom.get(first)) {
    cameFrom.delete(first);
    first = from;
  }
  if (first === sale.id) return sale.soldAt;
  const row = await db
    .selectFrom('salesSales')
    .select('soldAt')
    .where('tenantId', '=', lookup.tenantId)
    .where('storeId', '=', lookup.storeId)
    .where('id', '=', first)
    .executeTakeFirst();
  return row === undefined ? sale.soldAt : Number(row.soldAt);
}
