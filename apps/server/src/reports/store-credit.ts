// Laporan › Uang: each store's sales and servisan paid later (Bayar nanti, bon): what was owed as the
// days began, what was newly taken unpaid, what was paid back, and what is still owed.
import type { TenantDb } from '@bolusi/db-server';
import { SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { REPAIR_OP, keptCustomerSql } from '@bolusi/modules/repair';
import { STORE_UTC_OFFSET_MS, type ReportColumnId, type ReportTable } from '@bolusi/schemas';
import { sql } from 'kysely';

import { MOVED_MONEY } from '../ai/catalog.js';
import { customersInDebt } from './owing.js';
import { DAY_MS, tableOf, type Counted, type Period, type ReportScope } from './tables.js';

/** A servisan or sale not fully paid by the end of the store day it left the store. */
export interface CreditTaken {
  readonly storeId: string;
  readonly key: string;
  readonly since: number;
  /** When the store day it began on ended. */
  readonly dayEnds: number;
  /** What was still owed on it as that day ended. */
  readonly amount: number;
}

const { receivable } = SYSTEM_ACCOUNT;
/** The servisan or sale a receivable line `l` is on, as `customersOwing` names it. */
const DOCUMENT = sql<string>`COALESCE(${keptCustomerSql('l.documentId')}, l.entry_id)`;

/**
 * Each servisan and sale taken unpaid that began or moved in the days. A servisan is a debt from its
 * latest handover (not while it is back in the store), anything else from its first charge. What is
 * still owed as that store day ends was taken unpaid; money given by then is a plain payment.
 */
async function creditTaken(
  db: TenantDb,
  storeIds: readonly string[],
  { fromMs, beforeMs }: Period,
): Promise<readonly CreditTaken[]> {
  const stores = sql.join([...storeIds]);
  const before = sql`${String(beforeMs)}::bigint`;
  const from = sql`${String(fromMs)}::bigint`;
  const day = sql`${String(DAY_MS)}::bigint`;
  const offset = sql`${String(STORE_UTC_OFFSET_MS)}::bigint`;
  const { rows } = await sql<Record<keyof CreditTaken, string>>`
    WITH docs AS (
      SELECT l.store_id, ${DOCUMENT} AS key,
        MIN(CASE WHEN l.debit > 0 THEN l.at END) AS charged_at, MAX(l.at) AS last_at
      FROM money_lines l
      WHERE l.store_id IN (${stores}) AND l.account = ${receivable} AND l.at < ${before}
      GROUP BY 1, 2
    ), handed AS (
      SELECT t.id, t.location,
        MAX(CASE WHEN e.kind = ${REPAIR_OP.deviceReturned} THEN e.at END) AS handed_at,
        MAX(CASE WHEN e.kind = ${REPAIR_OP.handoverReversed} THEN e.at END) AS taken_back_at
      FROM repair_tickets t
      LEFT JOIN repair_ticket_events e ON e.ticket_id = t.id AND e.at < ${before}
        AND e.kind IN (${REPAIR_OP.deviceReturned}, ${REPAIR_OP.handoverReversed})
      WHERE t.store_id IN (${stores})
      GROUP BY t.id, t.location
    ), debts AS (
      SELECT d.store_id, d.key, d.last_at, COALESCE(h.handed_at, d.charged_at) AS since
      FROM docs d LEFT JOIN handed h ON h.id = d.key
      WHERE h.id IS NULL
        OR (h.handed_at IS NULL AND h.location <> 'in_store')
        OR h.handed_at >= COALESCE(h.taken_back_at, 0)
    ), days AS (
      SELECT store_id, key, since, ((since + ${offset}) / ${day} + 1) * ${day} - ${offset} AS ends
      FROM debts WHERE since >= ${from} OR last_at >= ${from}
    )
    SELECT n.store_id AS "storeId", n.key, n.since, n.ends AS "dayEnds",
      SUM(l.debit - l.credit) AS amount
    FROM days n
    JOIN money_lines l ON l.store_id = n.store_id AND l.account = ${receivable}
      AND l.at < LEAST(n.ends, ${before}) AND ${DOCUMENT} = n.key
    GROUP BY n.store_id, n.key, n.since, n.ends
    HAVING SUM(l.debit - l.credit) > 0
    ORDER BY n.since DESC, n.key`.execute(db);
  return rows.map((row) => ({
    storeId: row.storeId,
    key: row.key,
    since: Number(row.since),
    dayEnds: Number(row.dayEnds),
    amount: Number(row.amount),
  }));
}

/** A customer's payment on something taken unpaid on an earlier day. */
export interface CreditPaid {
  readonly id: string;
  readonly storeId: string;
  readonly amount: number;
}

/** What was newly taken unpaid in the days, and the money paid in them on what was taken before. */
export async function creditMoves(
  db: TenantDb,
  storeIds: readonly string[],
  period: Period,
): Promise<{ readonly taken: readonly CreditTaken[]; readonly paid: readonly CreditPaid[] }> {
  if (storeIds.length === 0) return { taken: [], paid: [] };
  const debts = await creditTaken(db, storeIds, period);
  const endsOf = new Map(debts.map((debt) => [`${debt.storeId}|${debt.key}`, debt.dayEnds]));
  const payments = await db
    .selectFrom('moneyEntries as e')
    .innerJoin('moneyLines as l', 'l.entryId', 'e.id')
    .select(['e.id', 'e.storeId', 'e.amount', 'e.createdAt as at', DOCUMENT.as('key')])
    .where('e.storeId', 'in', [...storeIds])
    .where('e.kind', '=', 'payment_received')
    .where(MOVED_MONEY)
    .where('e.voidedAt', 'is', null)
    .where('e.createdAt', '>=', String(period.fromMs))
    .where('e.createdAt', '<', String(period.beforeMs))
    .where('l.account', '=', receivable)
    .where(sql<boolean>`l.credit > 0`)
    .orderBy('e.createdAt', 'desc')
    .orderBy('e.id')
    .execute();
  return {
    taken: debts.filter((debt) => debt.since >= period.fromMs),
    paid: payments.flatMap((one) => {
      const ends = endsOf.get(`${one.storeId}|${one.key}`);
      return ends !== undefined && Number(one.at) >= ends
        ? [{ id: one.id, storeId: one.storeId, amount: Number(one.amount) }]
        : [];
    }),
  };
}

/**
 * Each store's Bayar nanti over the days. What is left is the debt list's own total
 * (`customersInDebt`), and the rest is what neither side explains: bills lowered, cancelled or paid
 * out of a Titipan.
 */
export async function storeCreditTable(
  db: TenantDb,
  scope: ReportScope,
  storeIds: readonly string[],
): Promise<ReportTable> {
  const sums = (rows: readonly { readonly storeId: string; readonly value: number }[]) => {
    const all = new Map(storeIds.map((id) => [id, 0]));
    for (const { storeId, value } of rows) all.set(storeId, (all.get(storeId) ?? 0) + value);
    return all;
  };
  const standing = async (at: number) =>
    sums((await customersInDebt(db, storeIds, at)).map((one) => ({ ...one, value: one.owed })));
  const opening = await standing(scope.now.fromMs);
  const left = await standing(scope.now.beforeMs);
  const moves = await creditMoves(db, storeIds, scope.now);
  const taken = sums(moves.taken.map((one) => ({ ...one, value: one.amount })));
  const paid = sums(moves.paid.map((one) => ({ ...one, value: -one.amount })));
  const other = new Map(
    storeIds.map((id) => [id, left.get(id)! - opening.get(id)! - taken.get(id)! - paid.get(id)!]),
  );
  const column = (id: ReportColumnId, now: ReadonlyMap<string, number>): Counted => ({
    column: { id, unit: 'rupiah', compares: false },
    now,
  });
  return tableOf({
    id: 'storeCredit',
    label: { id: 'store', unit: 'text', compares: false },
    rows: storeIds.map((id) => ({ key: id, label: scope.stores.get(id) ?? '' })),
    total: storeIds.length > 1,
    columns: [
      column('creditLeft', left),
      column('creditOpening', opening),
      column('creditNew', taken),
      column('creditPaid', paid),
      column('creditOther', other),
    ],
  });
}
