// A customer's deposit ("Titipan uang") as a money document (money/documents.ts): the money a named
// customer left with this store, to pay later sales from or to take back. Its id is the customer's,
// so each customer has one per store. It is never charged and never delivered: its payments stand
// as money the store holds for them, and Kas shows them apart from what customers owe.
import type { Kysely } from 'kysely';

import type { MoneyDocumentSource } from '../money/documents.js';
import { SALES_CUSTOMER_ENTITY } from './constants.js';
import type { SalesDatabase } from './schema.js';

export const depositMoneyDocument: MoneyDocumentSource = {
  entityType: SALES_CUSTOMER_ENTITY,

  // A customer of this store the store can reach: money is left only by someone with a phone.
  async exists(db, lookup) {
    const customer = await (db as unknown as Kysely<SalesDatabase>)
      .selectFrom('repairCustomers')
      .select('phone')
      .where('id', '=', lookup.documentId)
      .where('tenantId', '=', lookup.tenantId)
      .where('storeId', '=', lookup.storeId)
      .executeTakeFirst();
    return customer !== undefined && customer.phone !== null && customer.phone.trim() !== '';
  },

  async charge() {
    return null;
  },

  async price() {
    return 0;
  },

  async delivered() {
    return false;
  },
};
