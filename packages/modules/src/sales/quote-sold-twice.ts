// "Penawaran": one sale per quote (rules.ts `quoteHeld`), but two devices offline can each sell it.
// Both sales stand, as the goods of both have gone, and the server flags the one that reached it
// second (sync/sales-conflicts.ts) for an owner to look at in Perlu dicek.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { SALES_OP } from './constants.js';
import type { SaleRecordedPayload } from './operations.js';
import type { SalesDatabase } from './schema.js';

/** The sales a quote is sold with, but for `saleId`: none that was cancelled. */
export function otherSalesOfQuote(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  quote: { readonly tenantId: string; readonly quoteId: string; readonly saleId: string },
) {
  return db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber', 'total', 'soldAt', 'soldBy'])
    .where('tenantId', '=', quote.tenantId)
    .where('quoteId', '=', quote.quoteId)
    .where('cancelledAt', 'is', null)
    .where('id', '!=', quote.saleId)
    .orderBy('soldAt')
    .orderBy('id')
    .execute();
}

/** A sale of a quote another sale, still standing, was already made from. */
export async function quoteSoldTwice(
  db: Pick<Kysely<SalesDatabase>, 'selectFrom'>,
  op: SignedOperation,
): Promise<boolean> {
  if (op.type !== SALES_OP.saleRecorded) return false;
  const { quoteId } = op.payload as unknown as SaleRecordedPayload;
  if (quoteId == null) return false;
  const others = await otherSalesOfQuote(db, {
    tenantId: op.tenantId,
    quoteId,
    saleId: op.entityId,
  });
  return others.length > 0;
}
