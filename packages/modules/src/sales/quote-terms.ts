// What a penawaran holds as it was written: the goods, their prices and the pakets it lends a sale.
import type { Kysely } from 'kysely';

import { paketsWithItems, zSalePakets } from './paket.js';
import type { SalesDatabase } from './schema.js';

/** The lines and pakets a quote holds, as they stood when it was written. */
export async function quoteTerms(
  db: Kysely<SalesDatabase>,
  tenantId: string,
  quoteId: string,
  quote: { readonly writtenAt: number | string; readonly paketsJson: string },
) {
  const lines = (
    await db
      .selectFrom('salesQuoteLines')
      .select(['itemId', 'name', 'qty', 'unitPrice'])
      .where('quoteId', '=', quoteId)
      .where('tenantId', '=', tenantId)
      .execute()
  ).map((line) => ({
    itemId: line.itemId,
    name: line.name,
    qty: Number(line.qty),
    unitPrice: Number(line.unitPrice),
  }));
  const pakets = zSalePakets.safeParse(JSON.parse(quote.paketsJson));
  return {
    lines,
    pakets: await paketsWithItems(
      db,
      tenantId,
      pakets.success ? pakets.data : [],
      Number(quote.writtenAt),
      lines,
    ),
  };
}
