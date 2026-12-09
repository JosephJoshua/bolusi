// A sale as a money document (money/documents.ts): what the money module may charge for it. A sale
// is charged its total the moment it is rung up, and the goods leave with the customer at once.
import type { Kysely } from 'kysely';

import type { MoneyDocumentSource } from '../money/documents.js';
import { SYSTEM_ACCOUNT } from '../money/constants.js';
import { SALES_SALE_ENTITY } from './constants.js';
import type { SalesDatabase } from './schema.js';

function saleQuery(
  db: Kysely<never>,
  lookup: { tenantId: string; storeId: string; documentId: string },
) {
  return (db as unknown as Kysely<SalesDatabase>)
    .selectFrom('salesSales')
    .select(['total'])
    .where('id', '=', lookup.documentId)
    .where('tenantId', '=', lookup.tenantId)
    .where('storeId', '=', lookup.storeId)
    .executeTakeFirst();
}

export const salesMoneyDocument: MoneyDocumentSource = {
  entityType: SALES_SALE_ENTITY,

  async exists(db, lookup) {
    return (await saleQuery(db, lookup)) !== undefined;
  },

  async charge(db, lookup) {
    const sale = await saleQuery(db, lookup);
    return sale === undefined
      ? null
      : { amount: Number(sale.total), account: SYSTEM_ACCOUNT.salesRevenue };
  },

  async price(db, lookup) {
    return Number((await saleQuery(db, lookup))?.total ?? 0);
  },

  async delivered(db, lookup) {
    return (await saleQuery(db, lookup)) !== undefined;
  },
};
