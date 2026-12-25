// What customers still owe the stores (Bayar nanti, bon), as Laporan, "Uang 30 hari" and Tanya AI
// read it.
import type { TenantDb } from '@bolusi/db-server';
import { SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { REPAIR_OP, keptCustomerSql } from '@bolusi/modules/repair';
import { sql } from 'kysely';

export interface Owing {
  readonly storeId: string;
  /** The servisan or sale owed on, else the record that charged it. */
  readonly key: string;
  readonly firstAt: number;
  readonly owed: number;
  /** The business's own store that owes it, for a phone it sent here to be repaired. */
  readonly byStoreId: string | null;
}

/**
 * What customers must pay by then (Bayar nanti), as each store's own debt list has it (repair
 * money-document.ts `owedSince`): a servisan whose handover was taken back is no debt while its
 * phone is in the store, and one handed over again is owed from then.
 */
export async function customersInDebt(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
): Promise<Owing[]> {
  const owing = await customersOwing(db, storeIds, beforeMs);
  if (owing.length === 0) return [];
  const tickets = await db
    .selectFrom('repairTickets as t')
    .leftJoin('repairTicketEvents as e', (join) =>
      join
        .onRef('e.ticketId', '=', 't.id')
        .on('e.kind', 'in', [REPAIR_OP.deviceReturned, REPAIR_OP.handoverReversed])
        .on('e.at', '<', String(beforeMs)),
    )
    .select([
      't.id',
      't.location',
      sql<string | null>`MAX(CASE WHEN e.kind = ${REPAIR_OP.deviceReturned} THEN e.at END)`.as(
        'handedAt',
      ),
      sql<string | null>`MAX(CASE WHEN e.kind = ${REPAIR_OP.handoverReversed} THEN e.at END)`.as(
        'takenBackAt',
      ),
    ])
    .where('t.storeId', 'in', [...storeIds])
    .where(sql<boolean>`t.id::text IN (${sql.join(owing.map((one) => one.key))})`)
    .groupBy(['t.id', 't.location'])
    .execute();
  const byId = new Map(tickets.map((row) => [row.id, row]));
  return owing.flatMap((one) => {
    const ticket = byId.get(one.key);
    if (ticket === undefined) return [one];
    if (ticket.handedAt === null) return ticket.location === 'in_store' ? [] : [one];
    const handedAt = Number(ticket.handedAt);
    if (Number(ticket.takenBackAt ?? 0) > handedAt) return [];
    return [{ ...one, firstAt: handedAt }];
  });
}

/**
 * What the ledger holds as owed by customers at the end of the period, each servisan or sale apart:
 * what was charged to them less what they paid, from when it was first charged. A servisan whose
 * handover was taken back is still in it: `customersInDebt` is what must be paid.
 */
export async function customersOwing(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
): Promise<Owing[]> {
  if (storeIds.length === 0) return [];
  const rows = await db
    .selectFrom('moneyLines')
    .select([
      'storeId',
      sql<string>`COALESCE(${keptCustomerSql('documentId')}, entry_id)`.as('key'),
      sql<string>`MIN(CASE WHEN debit > 0 THEN at END)`.as('firstAt'),
      sql<string>`SUM(debit - credit)`.as('owed'),
    ])
    .where('storeId', 'in', [...storeIds])
    .where('account', '=', SYSTEM_ACCOUNT.receivable)
    .where('at', '<', String(beforeMs))
    .groupBy(['storeId', sql`COALESCE(${keptCustomerSql('documentId')}, entry_id)`])
    .having(sql<boolean>`SUM(debit - credit) > 0`)
    .execute();
  const sisters = new Map(
    (
      await db
        .selectFrom('repairStoreJobs')
        .select(['takenTicketId', 'storeId'])
        .where('toStoreId', 'in', [...storeIds])
        .where('takenTicketId', 'is not', null)
        .execute()
    ).map((job) => [job.takenTicketId, job.storeId]),
  );
  return rows.map((row) => ({
    storeId: row.storeId,
    key: row.key,
    firstAt: Number(row.firstAt),
    owed: Number(row.owed),
    byStoreId: sisters.get(row.key) ?? null,
  }));
}
