// What stands on a sale once owners lowered it and goods were swapped: read the same by its rules,
// its commands and its screens, so what is offered is what the server accepts.
import type { OpRuleContext } from '@bolusi/core';
import type { Kysely } from 'kysely';

import { documentTotal, unheardReductions } from '../money/rules.js';
import { SALES_DOCUMENT_KIND, SALES_OP } from './constants.js';
import { salePaketsWithItems } from './paket.js';
import { swapsOf, NO_SWAPS, zKeptPieces, type LinkedSale, type SaleSwaps } from './returns.js';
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

/** Where a sale stood: what was still billed on it, and what its returns had brought back. */
export interface SaleStanding {
  readonly left: number;
  /** Pieces back so far, by item. */
  readonly pieces: ReadonlyMap<string, number>;
  /** What came off the sale for them. */
  readonly amount: number;
  /** What swaps did to its pakets. */
  readonly swaps: SaleSwaps;
}

/**
 * Where a sale stands now, first, then as the op's phone may still have known it: before each
 * change another device made to it that the phone had not heard of (an owner's price drop, a piece
 * taken back at the other counter), or to a sale its goods were swapped from or for. Goods already
 * handed over go by what the phone knew.
 */
export async function saleStandings(
  db: Db,
  ctx: Pick<OpRuleContext<never>, 'unheard' | 'unheardFrom'>,
  lookup: SaleLookup,
  saleId: string,
): Promise<readonly SaleStanding[]> {
  const { tenantId, storeId } = lookup;
  const document = { kind: SALES_DOCUMENT_KIND, id: saleId };
  const money = db as unknown as Parameters<typeof documentTotal>[0];
  const charged = await documentTotal(money, storeId, document, 'charge_recorded');
  const reduced = await documentTotal(money, storeId, document, 'charge_reduced');
  const drops = await unheardReductions(money, ctx, storeId, document);
  const returns = (
    await db
      .selectFrom('salesReturns')
      .select(['id', 'amount', 'returnedAt'])
      .where('saleId', '=', saleId)
      .where('tenantId', '=', tenantId)
      .execute()
  ).map((row) => ({ id: row.id, amount: Number(row.amount), at: Number(row.returnedAt) }));
  const lines = await db
    .selectFrom('salesReturnLines')
    .select(['returnId', 'itemId', 'qty'])
    .where('saleId', '=', saleId)
    .where('tenantId', '=', tenantId)
    .execute();
  const linked = await linkedSales(db, lookup, saleId);
  const ids = new Set([...returns, ...linked.flatMap((sale) => sale.returns)].map((row) => row.id));
  const unheard = ids.size === 0 ? undefined : await ctx.unheard?.([...ids]);
  const unseen = [...returns, ...linked.flatMap((sale) => sale.returns)].filter(
    (row) => unheard?.has(row.id) === true,
  );
  const cancels: { readonly id: string; readonly at: number }[] = [];
  for (const { id, cancelled } of linked) {
    const at = cancelled ? await ctx.unheardFrom?.([SALES_OP.saleCancelled], [id]) : null;
    if (at != null) cancels.push({ id, at });
  }
  /** Without what the phone had not heard of from `from` on. */
  const standing = (from: number): SaleStanding => {
    const hidden = new Set(
      [...unseen, ...cancels].filter((row) => row.at >= from).map((row) => row.id),
    );
    const known = returns.filter((row) => !hidden.has(row.id));
    const pieces = new Map<string, number>();
    for (const line of lines) {
      if (hidden.has(line.returnId)) continue;
      pieces.set(line.itemId, (pieces.get(line.itemId) ?? 0) + Number(line.qty));
    }
    const back = drops.filter((row) => row.at >= from).reduce((sum, row) => sum + row.amount, 0);
    return {
      left: Math.max(0, charged - (reduced - back)),
      pieces,
      amount: known.reduce((sum, row) => sum + row.amount, 0),
      swaps: swapsOf(
        linked.map((sale) => ({
          ...sale,
          cancelled: sale.cancelled && !hidden.has(sale.id),
          returns: sale.returns.filter((row) => !hidden.has(row.id)),
        })),
        saleId,
      ),
    };
  };
  const changed = new Set([...drops, ...unseen, ...cancels].map((row) => row.at));
  return [Infinity, ...[...changed].sort((a, b) => b - a)].map(standing);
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

type LedgerSale = Omit<LinkedSale, 'returns'> & {
  readonly returns: readonly (LinkedSale['returns'][number] & {
    readonly id: string;
    readonly at: number;
  })[];
};

/** Every sale swaps link to this one, itself with them, with what came back; none without a swap. */
async function linkedSales(db: Db, lookup: SaleLookup, saleId: string): Promise<LedgerSale[]> {
  const ids = [
    ...new Set((await linkedSwaps(db, lookup, saleId)).flatMap((swap) => [swap.from, swap.to])),
  ];
  if (ids.length === 0) return [];
  const { tenantId } = lookup;
  const [sales, lines, returns, returnLines] = await Promise.all([
    db
      .selectFrom('salesSales')
      .select(['id', 'total', 'soldAt', 'cancelledAt'])
      .where('id', 'in', ids)
      .where('tenantId', '=', tenantId)
      .execute(),
    db
      .selectFrom('salesSaleLines')
      .select(['saleId', 'itemId', 'qty', 'unitPrice'])
      .where('saleId', 'in', ids)
      .where('tenantId', '=', tenantId)
      .execute(),
    db
      .selectFrom('salesReturns')
      .select(['id', 'saleId', 'amount', 'returnedAt', 'exchangeSaleId', 'kept'])
      .where('saleId', 'in', ids)
      .where('tenantId', '=', tenantId)
      .orderBy('returnedAt')
      .orderBy('id')
      .execute(),
    db
      .selectFrom('salesReturnLines')
      .select(['returnId', 'itemId', 'qty'])
      .where('saleId', 'in', ids)
      .where('tenantId', '=', tenantId)
      .execute(),
  ]);
  return Promise.all(
    sales.map(async (sale) => {
      const sold = lines
        .filter((line) => line.saleId === sale.id)
        .map((line) => ({
          itemId: line.itemId,
          qty: Number(line.qty),
          unitPrice: Number(line.unitPrice),
        }));
      return {
        id: sale.id,
        total: Number(sale.total),
        cancelled: sale.cancelledAt !== null,
        lines: sold,
        pakets: await salePaketsWithItems(db, tenantId, sale.id, Number(sale.soldAt), sold),
        returns: returns
          .filter((row) => row.saleId === sale.id)
          .map((row) => ({
            id: row.id,
            at: Number(row.returnedAt),
            amount: Number(row.amount),
            to: row.exchangeSaleId,
            kept: row.kept === null ? [] : zKeptPieces.parse(JSON.parse(row.kept)),
            lines: returnLines
              .filter((line) => line.returnId === row.id)
              .map((line) => ({ itemId: line.itemId, qty: Number(line.qty) })),
          })),
      };
    }),
  );
}

/** What swaps for the same product did to a sale's pakets, as it stands (`swapsOf`). */
export async function saleSwaps(db: Db, lookup: SaleLookup, saleId: string): Promise<SaleSwaps> {
  const linked = await linkedSales(db, lookup, saleId);
  return linked.length === 0 ? NO_SWAPS : swapsOf(linked, saleId);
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
