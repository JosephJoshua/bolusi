// A bon from before Bolusi as a money document (money/documents.ts): what a customer owed when the
// store started, charged to the opening balance rather than to sales, so Laba rugi never counts it
// as this month's selling. It is paid back from Kas like any bon, and the customer's bon reads it.
import type { Kysely } from 'kysely';

import type { MoneyDocumentSource } from '../money/documents.js';
import { SYSTEM_ACCOUNT } from '../money/constants.js';
import { SALES_OPENING_BON_ENTITY } from './constants.js';
import type { SalesDatabase } from './schema.js';

function bonQuery(
  db: Kysely<never>,
  lookup: { tenantId: string; storeId: string; documentId: string },
) {
  return (db as unknown as Kysely<SalesDatabase>)
    .selectFrom('salesOpeningBons')
    .select(['amount', 'customerId', 'voidedAt'])
    .where('id', '=', lookup.documentId)
    .where('tenantId', '=', lookup.tenantId)
    .where('storeId', '=', lookup.storeId)
    .executeTakeFirst();
}

export const openingBonMoneyDocument: MoneyDocumentSource = {
  entityType: SALES_OPENING_BON_ENTITY,

  // A cancelled one still exists: its charge is taken off after it is cancelled.
  async exists(db, lookup) {
    return (await bonQuery(db, lookup)) !== undefined;
  },

  async charge(db, lookup) {
    const bon = await bonQuery(db, lookup);
    return bon === undefined
      ? null
      : { amount: Number(bon.amount), account: SYSTEM_ACCOUNT.openingBalance };
  },

  async price(db, lookup) {
    return Number((await bonQuery(db, lookup))?.amount ?? 0);
  },

  // Owed from the start: what was bought left with the customer before Bolusi.
  async delivered(db, lookup) {
    return (await bonQuery(db, lookup)) !== undefined;
  },

  // Its charge comes off only with its cancel, which the server judged just before: a cancel refused
  // because the bon was paid meanwhile leaves what is still owed in place.
  async reducible(db, lookup) {
    const bon = await bonQuery(db, lookup);
    return bon !== undefined && bon.voidedAt !== null;
  },

  // The customer's deposit may pay it, while it stands.
  async customer(db, lookup) {
    const bon = await bonQuery(db, lookup);
    return bon === undefined || bon.voidedAt !== null ? null : bon.customerId;
  },
};
