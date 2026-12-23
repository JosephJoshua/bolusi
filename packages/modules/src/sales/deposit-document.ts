// A customer's deposit ("Titipan uang") as a money document (money/documents.ts): the money a named
// customer left with this store, to pay later sales from or to take back. Its id is the customer's,
// so each customer has one per store. It is never charged and never delivered: its payments stand
// as money the store holds for them, and Kas shows them apart from what customers owe.
import type { Kysely } from 'kysely';

import type { MoneyDocumentSource } from '../money/documents.js';
import { reachable } from '../repair/contact.js';
import { customerRecords } from '../shared/same-customer.js';
import { SALES_CUSTOMER_ENTITY } from './constants.js';
import type { SalesDatabase } from './schema.js';

/**
 * The store's customers with the same number as `customerId`, itself included: one customer that
 * two devices saved apart while offline. Empty when it has no number.
 */
export async function customersSharingPhone(
  db: Kysely<never>,
  lookup: { tenantId: string; storeId: string; customerId: string },
): Promise<string[]> {
  const sales = db as unknown as Kysely<SalesDatabase>;
  const rows = await sales
    .selectFrom('repairCustomers as same')
    .innerJoin('repairCustomers as asked', (join) =>
      join
        .onRef('asked.phone', '=', 'same.phone')
        .onRef('asked.tenantId', '=', 'same.tenantId')
        .onRef('asked.storeId', '=', 'same.storeId'),
    )
    .select('same.id')
    .where('asked.id', '=', lookup.customerId)
    .where('asked.tenantId', '=', lookup.tenantId)
    .where('asked.storeId', '=', lookup.storeId)
    .execute();
  return rows.map((row) => row.id);
}

export const depositMoneyDocument: MoneyDocumentSource = {
  entityType: SALES_CUSTOMER_ENTITY,

  // A customer of this store the store can reach: money is left only by someone with a phone, under
  // any of their records.
  async exists(db, lookup) {
    const records = await customerRecords(db, lookup.storeId);
    const rows = await (db as unknown as Kysely<SalesDatabase>)
      .selectFrom('repairCustomers')
      .select(['id', 'phone'])
      .where('id', 'in', [...records.all(lookup.documentId)])
      .where('tenantId', '=', lookup.tenantId)
      .where('storeId', '=', lookup.storeId)
      .execute();
    return rows.some((row) => row.id === lookup.documentId) && reachable(rows);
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

  async sameAs(db, lookup) {
    return customersSharingPhone(db, { ...lookup, customerId: lookup.documentId });
  },
};
