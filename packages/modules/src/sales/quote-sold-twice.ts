// "Penawaran": one sale per quote (rules.ts `quoteHeld`), but two devices offline can each sell it.
// Both sales stand, as the goods of both have gone, and the server flags the one that reached it
// second (sync/sales-conflicts.ts) for an owner to look at in Perlu dicek.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { SALES_OP } from './constants.js';
import type { SaleRecordedPayload } from './operations.js';
import type { SalesDatabase } from './schema.js';

/** The sales a quote is sold with, oldest first: none that was cancelled. */
export function standingSalesOfQuote(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  quote: { readonly tenantId: string; readonly quoteId: string },
) {
  return db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber', 'total', 'soldAt', 'soldBy'])
    .where('tenantId', '=', quote.tenantId)
    .where('quoteId', '=', quote.quoteId)
    .where('cancelledAt', 'is', null)
    .orderBy('soldAt')
    .orderBy('id')
    .execute();
}

/** The same, but for one of them. */
export async function otherSalesOfQuote(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  { saleId, ...quote }: Parameters<typeof standingSalesOfQuote>[1] & { readonly saleId: string },
) {
  return (await standingSalesOfQuote(db, quote)).filter((sale) => sale.id !== saleId);
}

/**
 * A standing sale of a quote another standing sale was made from too. One cancelled in the same push
 * (rung up wrong, then sold again) was not sold twice.
 */
export async function quoteSoldTwice(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  op: SignedOperation,
): Promise<boolean> {
  if (op.type !== SALES_OP.saleRecorded) return false;
  const { quoteId } = op.payload as unknown as SaleRecordedPayload;
  if (quoteId == null) return false;
  const standing = await standingSalesOfQuote(db, { tenantId: op.tenantId, quoteId });
  return standing.length > 1 && standing.some((sale) => sale.id === op.entityId);
}

/** Who rang up the flagged sale and another of the quote: neither checks the flag, which names two. */
export async function quoteSellers(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  op: SignedOperation,
): Promise<readonly string[]> {
  const { quoteId } = op.payload as unknown as SaleRecordedPayload;
  const sales =
    quoteId == null ? [] : await standingSalesOfQuote(db, { tenantId: op.tenantId, quoteId });
  return [...new Set([op.userId, ...sales.map((sale) => sale.soldBy)])].slice(0, 2);
}
