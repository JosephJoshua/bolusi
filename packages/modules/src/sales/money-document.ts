// A sale as a money document (money/documents.ts): what the money module may charge for it. A sale
// is charged its total the moment it is rung up, and the goods leave with the customer at once. A
// cart paid by QR is a document before that (`sales_checkouts`): the QR may take up to its total,
// and nothing is charged or delivered until the sale is rung up.
import type { Kysely } from 'kysely';

import type { MoneyDocumentSource } from '../money/documents.js';
import { SYSTEM_ACCOUNT } from '../money/constants.js';
import { SALES_SALE_ENTITY } from './constants.js';
import { linkedSwaps } from './sale-ledger.js';
import type { SalesDatabase } from './schema.js';

function saleQuery(
  db: Kysely<never>,
  lookup: { tenantId: string; storeId: string; documentId: string },
) {
  return (db as unknown as Kysely<SalesDatabase>)
    .selectFrom('salesSales')
    .select(['total', 'customerId', 'cancelledAt'])
    .where('id', '=', lookup.documentId)
    .where('tenantId', '=', lookup.tenantId)
    .where('storeId', '=', lookup.storeId)
    .executeTakeFirst();
}

function checkoutQuery(
  db: Kysely<never>,
  lookup: { tenantId: string; storeId: string; documentId: string },
) {
  return (db as unknown as Kysely<SalesDatabase>)
    .selectFrom('salesCheckouts')
    .select(['total'])
    .where('id', '=', lookup.documentId)
    .where('tenantId', '=', lookup.tenantId)
    .where('storeId', '=', lookup.storeId)
    .executeTakeFirst();
}

export const salesMoneyDocument: MoneyDocumentSource = {
  entityType: SALES_SALE_ENTITY,

  async exists(db, lookup) {
    return (
      (await saleQuery(db, lookup)) !== undefined || (await checkoutQuery(db, lookup)) !== undefined
    );
  },

  async charge(db, lookup) {
    const sale = await saleQuery(db, lookup);
    return sale === undefined
      ? null
      : { amount: Number(sale.total), account: SYSTEM_ACCOUNT.salesRevenue };
  },

  async price(db, lookup) {
    const sale = await saleQuery(db, lookup);
    return Number((sale ?? (await checkoutQuery(db, lookup)))?.total ?? 0);
  },

  async delivered(db, lookup) {
    return (await saleQuery(db, lookup)) !== undefined;
  },

  async takenBack(db, { tenantId, storeId, documentId }, { by, at, amount }) {
    const sales = db as unknown as Kysely<SalesDatabase>;
    const cancelled = await sales
      .selectFrom('salesSales')
      .select('id')
      .where('id', '=', documentId)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where('cancelledBy', '=', by)
      .where('cancelledAt', '=', at)
      .executeTakeFirst();
    if (cancelled !== undefined) return true;
    const returned = await sales
      .selectFrom('salesReturns')
      .select('id')
      .where('saleId', '=', documentId)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where('returnedBy', '=', by)
      .where('returnedAt', '=', at)
      .where('amount', '=', amount)
      .where('exchangeSaleId', 'is', null)
      .executeTakeFirst();
    return returned !== undefined;
  },

  async exchangedOff(db, lookup) {
    const row = await (db as unknown as Kysely<SalesDatabase>)
      .selectFrom('salesReturns')
      .select((eb) => eb.fn.coalesce(eb.fn.sum<number | string>('amount'), eb.lit(0)).as('off'))
      .where('saleId', '=', lookup.documentId)
      .where('tenantId', '=', lookup.tenantId)
      .where('storeId', '=', lookup.storeId)
      .where('exchangeSaleId', 'is not', null)
      .executeTakeFirst();
    return Number(row?.off ?? 0);
  },

  async exchangeRest(db, lookup) {
    const rows = await (db as unknown as Kysely<SalesDatabase>)
      .selectFrom('salesReturns')
      .innerJoin('salesSales', 'salesSales.id', 'salesReturns.exchangeSaleId')
      .select(['salesReturns.amount', 'salesSales.total'])
      .where('salesReturns.saleId', '=', lookup.documentId)
      .where('salesReturns.tenantId', '=', lookup.tenantId)
      .where('salesReturns.storeId', '=', lookup.storeId)
      .execute();
    return rows.reduce((sum, row) => sum + Math.max(0, Number(row.amount) - Number(row.total)), 0);
  },

  async exchangedFrom(db, lookup) {
    const row = await (db as unknown as Kysely<SalesDatabase>)
      .selectFrom('salesReturns')
      .select(['saleId', 'amount'])
      .where('exchangeSaleId', '=', lookup.documentId)
      .where('tenantId', '=', lookup.tenantId)
      .where('storeId', '=', lookup.storeId)
      .executeTakeFirst();
    return row === undefined ? null : { documentId: row.saleId, amount: Number(row.amount) };
  },

  // A swap carries the pieces' worth on, up to what the new goods cost; the rest came off for good.
  async exchangeLinks(db, lookup) {
    const sales = db as unknown as Kysely<SalesDatabase>;
    const swaps = await linkedSwaps(sales, lookup, lookup.documentId);
    if (swaps.length === 0) return { documentIds: [], carried: 0 };
    const costs = new Map(
      (
        await sales
          .selectFrom('salesSales')
          .select(['id', 'total'])
          .where('tenantId', '=', lookup.tenantId)
          .where('storeId', '=', lookup.storeId)
          .where(
            'id',
            'in',
            swaps.map((swap) => swap.to),
          )
          .execute()
      ).map((row) => [row.id, Number(row.total)]),
    );
    const documentIds = new Set(swaps.flatMap((swap) => [swap.from, swap.to]));
    documentIds.delete(lookup.documentId);
    return {
      documentIds: [...documentIds],
      carried: swaps.reduce((sum, { to, amount }) => sum + Math.min(amount, costs.get(to) ?? 0), 0),
    };
  },

  // A rung-up sale to a named customer, still standing, may be paid from their deposit; a cart
  // before it is rung up names nobody yet.
  async customer(db, lookup) {
    const sale = await saleQuery(db, lookup);
    return sale === undefined || sale.cancelledAt !== null ? null : sale.customerId;
  },
};
