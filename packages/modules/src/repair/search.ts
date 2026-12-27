// What repair makes searchable, for the shared fuzzy search in @bolusi/core (search/). Tickets are
// found by customer name or phone, ticket number, IMEI, brand, model or complaint (so "matot" or
// "layar" finds the fault in the shop's words); customers by name or phone.
// Names and phones are encrypted at rest, so the database cannot match them: the core keeps an
// in-memory index per store, loads it once, and reloads only the entities that change.
import type {
  ChangedEntities,
  ReadonlyProjectionDb,
  SearchDocument,
  SearchScope,
  SearchSource,
} from '@bolusi/core';

import { chunks } from '../shared/chunks.js';
import {
  customerContacts,
  type CustomerContact,
  type CustomerRecord,
} from '../shared/same-customer.js';
import {
  REPAIR_CUSTOMER_ENTITY,
  REPAIR_STORE_JOB_ENTITY,
  REPAIR_TABLE,
  REPAIR_TICKET_ENTITY,
} from './constants.js';
import type { RepairDatabase } from './schema.js';

type Db = ReadonlyProjectionDb<RepairDatabase>;

function ticketRows(db: Db, scope: SearchScope) {
  return (
    db
      .selectFrom('repairTickets as t')
      .innerJoin('repairCustomers as c', 'c.id', 't.customerId')
      // Of a phone another store sent, that store's own number: it is what they ask by.
      .leftJoin('repairStoreJobs as j', 'j.takenTicketId', 't.id')
      .select([
        't.id',
        't.ticketNumber',
        't.deviceBrand',
        't.deviceModel',
        't.deviceImei',
        't.complaint',
        't.createdAt',
        't.customerId',
        'c.name',
        'c.phone',
        'j.ticketNumber as theirNumber',
      ])
      .where('t.tenantId', '=', scope.tenantId)
      .where('t.storeId', '=', scope.storeId)
  );
}

type TicketSearchRow = Awaited<ReturnType<ReturnType<typeof ticketRows>['execute']>>[number];

/** Found under every name and number of its customer, joined records included. */
function ticketDocument(
  row: TicketSearchRow,
  contactOf: (own: CustomerRecord) => CustomerContact,
): SearchDocument {
  const { names, phones } = contactOf(row);
  return {
    id: row.id,
    text: [...names, row.deviceBrand, row.deviceModel, row.complaint],
    phones,
    numbers: [row.deviceImei],
    codes: [row.ticketNumber, row.theirNumber],
    rank: Number(row.createdAt),
  };
}

/** These customer records and those they are, or were until now, joined with. */
async function everyRecord(db: Db, ids: readonly string[]): Promise<readonly string[]> {
  const found = new Set(ids);
  for (const some of chunks(ids)) {
    const rows = await db
      .selectFrom('repairCustomers')
      .select(['joinedInto', 'separatedFrom'])
      .where('id', 'in', some)
      .execute();
    for (const { joinedInto, separatedFrom } of rows) {
      for (const id of [joinedInto, separatedFrom]) if (id !== null) found.add(id);
    }
  }
  for (const some of chunks([...found])) {
    const joined = await db
      .selectFrom('repairCustomers')
      .select('id')
      .where('joinedInto', 'in', some)
      .execute();
    for (const { id } of joined) found.add(id);
  }
  return [...found];
}

export const ticketSearchSource: SearchSource<RepairDatabase> = {
  name: 'repair.tickets',
  tables: [REPAIR_TABLE.tickets, REPAIR_TABLE.customers, REPAIR_TABLE.storeJobs],
  entityTypes: [REPAIR_TICKET_ENTITY, REPAIR_CUSTOMER_ENTITY, REPAIR_STORE_JOB_ENTITY],
  async loadAll(db, scope) {
    const contactOf = await customerContacts(db, scope.storeId ?? '');
    return (await ticketRows(db, scope).execute()).map((row) => ticketDocument(row, contactOf));
  },
  async loadChanged(db, scope, changed: ChangedEntities) {
    const ticketIds = changed.get(REPAIR_TICKET_ENTITY) ?? [];
    const contactOf = await customerContacts(db, scope.storeId ?? '');
    const customerIds = await everyRecord(db, changed.get(REPAIR_CUSTOMER_ENTITY) ?? []);
    const documents: SearchDocument[] = [];
    for (const ids of chunks(ticketIds)) {
      const rows = await ticketRows(db, scope).where('t.id', 'in', ids).execute();
      documents.push(...rows.map((row) => ticketDocument(row, contactOf)));
    }
    // A corrected name or phone, or a join, changes every ticket of that customer.
    for (const ids of chunks(customerIds)) {
      const rows = await ticketRows(db, scope).where('t.customerId', 'in', ids).execute();
      documents.push(...rows.map((row) => ticketDocument(row, contactOf)));
    }
    for (const ids of chunks(changed.get(REPAIR_STORE_JOB_ENTITY) ?? [])) {
      const rows = await ticketRows(db, scope).where('j.id', 'in', ids).execute();
      documents.push(...rows.map((row) => ticketDocument(row, contactOf)));
    }
    return { documents, checked: ticketIds };
  },
};

/** Customers need only their own table, so any module that holds it can search them. */
type CustomersDb = Pick<RepairDatabase, 'repairCustomers'>;

function customerRows(db: ReadonlyProjectionDb<CustomersDb>, scope: SearchScope) {
  return db
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'phone', 'createdAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId);
}

type CustomerSearchRow = Awaited<ReturnType<ReturnType<typeof customerRows>['execute']>>[number];

/** One customer as the fuzzy search sees them; the made-up store indexes its own the same way. */
export function customerDocument(row: CustomerSearchRow): SearchDocument {
  return { id: row.id, text: [row.name], phones: [row.phone], rank: Number(row.createdAt) };
}

const customerSource: SearchSource<CustomersDb> = {
  name: 'repair.customers',
  tables: [REPAIR_TABLE.customers],
  entityTypes: [REPAIR_CUSTOMER_ENTITY],
  async loadAll(db, scope) {
    return (await customerRows(db, scope).execute()).map(customerDocument);
  },
  async loadChanged(db, scope, changed) {
    const ids = changed.get(REPAIR_CUSTOMER_ENTITY) ?? [];
    const documents: SearchDocument[] = [];
    for (const chunk of chunks(ids)) {
      documents.push(
        ...(await customerRows(db, scope).where('id', 'in', chunk).execute()).map(customerDocument),
      );
    }
    return { documents, checked: ids };
  },
};

/**
 * Customers by name or phone, for any module whose database holds the customer table. The source
 * reads only that table, so it serves every such database.
 */
export function customerSearchFor<DB extends CustomersDb>(): SearchSource<DB> {
  return customerSource as unknown as SearchSource<DB>;
}

export const customerSearchSource = customerSearchFor<RepairDatabase>();
