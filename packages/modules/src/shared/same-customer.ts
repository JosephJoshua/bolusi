// Pelanggan recorded more than once and joined by an owner or Manajer (`repair.customer_joined`).
// A joined record keeps its own rows and its own money: nothing is rewritten, so work saved offline
// under it still lands and the join can be taken back. What belongs to a customer is read over every
// record of theirs, which these helpers name. A joined record always points at the kept one itself.
import { expressionBuilder, sql, type Kysely, type RawBuilder } from 'kysely';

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
