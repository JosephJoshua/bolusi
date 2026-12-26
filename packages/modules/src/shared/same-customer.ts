// Pelanggan recorded more than once and joined by an owner or Manajer (`repair.customer_joined`).
// A joined record keeps its own rows and its own money: nothing is rewritten, so work saved offline
// under it still lands and the join can be taken back. What belongs to a customer is read over every
// record of theirs, which these helpers name. A joined record always points at the kept one itself.
import {
  expressionBuilder,
  sql,
  type ExpressionBuilder,
  type Kysely,
  type RawBuilder,
} from 'kysely';

import type { RepairCustomersTable } from '../repair/schema.js';

interface CustomersDatabase {
  readonly repairCustomers: RepairCustomersTable;
}

export interface CustomerRecords {
  /** The record a customer is kept under: `id` itself unless it was joined into another. */
  kept(id: string): string;
  /** Every record of the customer `id` belongs to, the kept one first. */
  all(id: string): readonly string[];
}

/** The joined customers of one store (few), read once for any number of customers. */
export async function customerRecords(
  db: { readonly selectFrom: unknown },
  storeId: string,
): Promise<CustomerRecords> {
  const rows = await (db as unknown as Kysely<CustomersDatabase>)
    .selectFrom('repairCustomers')
    .select(['id', 'joinedInto'])
    .where('storeId', '=', storeId)
    .where('joinedInto', 'is not', null)
    .orderBy('id')
    .execute();
  const keptOf = new Map(rows.map((row) => [row.id, row.joinedInto ?? row.id]));
  const kept = (id: string): string => keptOf.get(id) ?? id;
  return {
    kept,
    all: (id) => {
      const root = kept(id);
      return [root, ...rows.filter((row) => row.joinedInto === root).map((row) => row.id)];
    },
  };
}

/** A number the customer is reached on: the first of their records that has one, the kept one first. */
export function phoneOf(records: readonly { readonly phone: string | null }[]): string | null {
  return records.find(({ phone }) => phone !== null && phone.trim() !== '')?.phone ?? null;
}

/** `phoneOf` for the customer a record belongs to. */
export async function customerPhone(
  db: { readonly selectFrom: unknown },
  storeId: string,
  customerId: string,
): Promise<string | null> {
  const mine = (await customerRecords(db, storeId)).all(customerId);
  const rows = await (db as unknown as Kysely<CustomersDatabase>)
    .selectFrom('repairCustomers')
    .select(['id', 'phone'])
    .where('storeId', '=', storeId)
    .where('id', 'in', [...mine])
    .execute();
  return phoneOf(mine.flatMap((id) => rows.filter((row) => row.id === id)));
}

/** A record as a query read it: whose it is, and what it says of them. */
export interface CustomerRecord {
  readonly customerId: string;
  readonly name: string;
  readonly phone: string | null;
}

/** Who a customer is, whichever of their records something was written under. */
export interface CustomerContact {
  /** The record they are kept under, and its name. */
  readonly keptId: string;
  readonly name: string;
  /** The number to reach them on (`phoneOf`). */
  readonly phone: string | null;
  /** Every name and number of theirs, the kept record's first. */
  readonly names: readonly string[];
  readonly phones: readonly string[];
}

/**
 * The customers of one store as they are to be named and reached, for any number of records already
 * read: only the joined ones (few) are read again.
 */
export async function customerContacts(
  db: { readonly selectFrom: unknown },
  storeId: string,
): Promise<(own: CustomerRecord) => CustomerContact> {
  const customers = db as unknown as Kysely<CustomersDatabase>;
  const joined = (eb: ExpressionBuilder<CustomersDatabase, 'repairCustomers'>) =>
    eb
      .selectFrom('repairCustomers as j')
      .select('j.joinedInto')
      .where('j.storeId', '=', storeId)
      .where('j.joinedInto', 'is not', null);
  const rows = await customers
    .selectFrom('repairCustomers')
    .select(['id', 'name', 'phone', 'joinedInto'])
    .where('storeId', '=', storeId)
    .where((eb) => eb.or([eb('joinedInto', 'is not', null), eb('id', 'in', joined(eb))]))
    .orderBy('id')
    .execute();
  const byId = new Map(rows.map((row) => [row.id, row]));
  const joinedTo = new Map<string, typeof rows>();
  for (const row of rows) {
    if (row.joinedInto === null) continue;
    joinedTo.set(row.joinedInto, [...(joinedTo.get(row.joinedInto) ?? []), row]);
  }
  return (own) => {
    const keptId = byId.get(own.customerId)?.joinedInto ?? own.customerId;
    const kept = byId.get(keptId);
    const mine = kept === undefined ? [own] : [kept, ...(joinedTo.get(keptId) ?? [])];
    return {
      keptId,
      name: (kept ?? own).name,
      phone: phoneOf(mine),
      names: mine.map((row) => row.name),
      phones: mine.flatMap((row) => row.phone ?? []),
    };
  };
}

/** Whether the customer read as `alias` (`repairCustomers`) has a number on any of their records. */
export function reachableSql(alias: string, storeId: string): RawBuilder<boolean> {
  // Read once for the whole query, since it does not name the row: a store has thousands.
  const withNumber = expressionBuilder<CustomersDatabase, never>()
    .selectFrom('repairCustomers as n')
    .select(sql<string>`COALESCE(${sql.ref('n.joinedInto')}, ${sql.ref('n.id')})`.as('id'))
    .where('n.storeId', '=', storeId)
    .where('n.phone', 'is not', null);
  const kept = sql`COALESCE(${sql.ref(`${alias}.joinedInto`)}, ${sql.ref(`${alias}.id`)})`;
  return sql<boolean>`(${sql.ref(`${alias}.phone`)} IS NOT NULL OR ${kept} IN ${withNumber})`;
}

/** A map by customer record, summed under the record each customer is kept under. */
export function underKept(
  amounts: ReadonlyMap<string, number>,
  records: CustomerRecords,
): Map<string, number> {
  const sums = new Map<string, number>();
  for (const [id, amount] of amounts) {
    const kept = records.kept(id);
    sums.set(kept, (sums.get(kept) ?? 0) + amount);
  }
  return sums;
}

/** Whether the customer in `column` is the one `id` names, under any of their records. */
export function sameCustomerSql(column: string, id: RawBuilder<unknown>): RawBuilder<boolean> {
  // Built with Kysely, so the device can tell which table it reads (core query/reads-here.ts).
  const records = expressionBuilder<CustomersDatabase, never>()
    .selectFrom(['repairCustomers as mine', 'repairCustomers as asked'])
    .select('mine.id')
    .where('asked.id', '=', id as RawBuilder<string>)
    .where(
      sql<boolean>`COALESCE(${sql.ref('mine.joinedInto')}, ${sql.ref('mine.id')}) = COALESCE(${sql.ref('asked.joinedInto')}, ${sql.ref('asked.id')})`,
    );
  return sql<boolean>`${sql.ref(column)} IN ${records}`;
}

/** The record the customer in a deposit document's column is kept under, inside a query. */
export function keptCustomerSql<T extends string | null>(column: string): RawBuilder<T> {
  const joinedInto = expressionBuilder<CustomersDatabase, never>()
    .selectFrom('repairCustomers as joined')
    .select('joined.joinedInto')
    .where('joined.id', '=', sql.ref<string>(column));
  return sql<T>`COALESCE(${joinedInto}, ${sql.ref(column)})`;
}
