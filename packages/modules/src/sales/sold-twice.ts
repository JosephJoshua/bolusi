// "Penawaran" and orders sent to the cashier: one sale each (rules.ts `quoteHeld`, `requireOrder`),
// but two devices offline can each sell it.
// Both sales stand, as the goods of both have gone, and the server flags the one that reached it
// second (sync/sales-conflicts.ts) for an owner to look at in Perlu dicek.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { SALES_OP } from './constants.js';
import type { SaleRecordedPayload } from './operations.js';
import type { SalesDatabase } from './schema.js';

type Db = Pick<Kysely<SalesDatabase>, 'selectFrom'>;

/** What may be sold once: a quote, or an order sent to the cashier. */
export type SoldOnce = { readonly tenantId: string } & (
  { readonly quoteId: string } | { readonly orderId: string }
);

/** The sales it is sold with, oldest first: none that was cancelled. */
export function standingSalesOf(db: Db, sold: SoldOnce) {
  return db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber', 'total', 'soldAt', 'soldBy', 'cashierId'])
    .where('tenantId', '=', sold.tenantId)
    .where((eb) =>
      'quoteId' in sold ? eb('quoteId', '=', sold.quoteId) : eb('orderId', '=', sold.orderId),
    )
    .where('cancelledAt', 'is', null)
    .orderBy('soldAt')
    .orderBy('id')
    .execute();
}

/** The same, but for one of them. */
export async function otherSalesOf(db: Db, sold: SoldOnce, saleId: string) {
  return (await standingSalesOf(db, sold)).filter((sale) => sale.id !== saleId);
}

/** What a recorded sale was made from that may be sold once; null for any other. */
function soldOnce(op: SignedOperation): SoldOnce | null {
  if (op.type !== SALES_OP.saleRecorded) return null;
  const { quoteId, orderId } = op.payload as unknown as SaleRecordedPayload;
  if (orderId != null) return { tenantId: op.tenantId, orderId };
  return quoteId == null ? null : { tenantId: op.tenantId, quoteId };
}

/**
 * A standing sale of a quote or an order another standing sale was made from too. One cancelled in
 * the same push (rung up wrong, then sold again) was not sold twice.
 */
export async function soldTwice(db: Db, op: SignedOperation): Promise<boolean> {
  const sold = soldOnce(op);
  if (sold === null) return false;
  const standing = await standingSalesOf(db, sold);
  return standing.length > 1 && standing.some((sale) => sale.id === op.entityId);
}

/** Who rang up the flagged sale and another of the same: neither checks the flag, which names two. */
export async function soldTwiceCashiers(db: Db, op: SignedOperation): Promise<readonly string[]> {
  const sold = soldOnce(op);
  const sales = sold === null ? [] : await standingSalesOf(db, sold);
  return [...new Set([op.userId, ...sales.map((sale) => sale.cashierId ?? sale.soldBy)])].slice(
    0,
    2,
  );
}
