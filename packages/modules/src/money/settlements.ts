// How documents stand in the ledger, many at once: what is still owed, what the customer was
// charged after any owner reduction, and when it was last paid off. Read from the lines, as the
// rules read a balance (rules.ts `documentBalance`), so a void counts the moment it is recorded.
// For modules that pay out on settled documents (commission on a servisan paid in full).
import { sql } from 'kysely';

import type { ReadonlyProjectionDb } from '@bolusi/core';

import { chunks } from '../shared/chunks.js';
import { SYSTEM_ACCOUNT } from './constants.js';
import type { MoneyDatabase } from './schema.js';

export interface DocumentSettlement {
  /** Positive while the customer owes, zero or negative once paid in full. */
  readonly balance: number;
  /** Service revenue on it, less what owners took off the bill. */
  readonly revenue: number;
  /**
   * When it last went from owed to paid in full; null while it never was owed (paid ahead). Money
   * given back or a bill lowered after that does not move it: it was paid off already.
   */
  readonly settledAt: number | null;
}

export async function documentSettlements(
  db: ReadonlyProjectionDb<MoneyDatabase>,
  storeId: string,
  documentKind: string,
  documentIds: readonly string[],
): Promise<Map<string, DocumentSettlement>> {
  const out = new Map<string, DocumentSettlement>();
  const { receivable, serviceRevenue, salesRevenue, revenueAdjustment } = SYSTEM_ACCOUNT;
  for (const ids of chunks([...new Set(documentIds)])) {
    const rows = await db
      .selectFrom('moneyLines')
      .select([
        'documentId',
        sql<
          string | number
        >`COALESCE(SUM(CASE WHEN account = ${receivable} THEN debit - credit ELSE 0 END), 0)`.as(
          'balance',
        ),
        sql<
          string | number
        >`COALESCE(SUM(CASE WHEN account = ${serviceRevenue} THEN credit - debit WHEN account = ${salesRevenue} THEN credit - debit WHEN account = ${revenueAdjustment} THEN credit - debit ELSE 0 END), 0)`.as(
          'revenue',
        ),
      ])
      .where('storeId', '=', storeId)
      .where('documentKind', '=', documentKind)
      .where('documentId', 'in', ids)
      .groupBy('documentId')
      .execute();
    // A moment's lines count together: a charge and its payment are one step at the counter.
    const steps = db
      .selectFrom('moneyLines')
      .select((eb) => ['documentId', 'at', eb.fn.sum<number>(sql`debit - credit`).as('moved')])
      .where('storeId', '=', storeId)
      .where('documentKind', '=', documentKind)
      .where('documentId', 'in', ids)
      .where('account', '=', receivable)
      .groupBy(['documentId', 'at']);
    const balances = db
      .selectFrom(steps.as('steps'))
      .select([
        'documentId',
        'at',
        'moved',
        sql<number>`SUM(moved) OVER (PARTITION BY document_id ORDER BY at)`.as('owed'),
      ]);
    const settledAt = new Map(
      (
        await db
          .selectFrom(balances.as('balances'))
          .select((eb) => ['documentId', eb.fn.max<string | number>('at').as('at')])
          .where('owed', '<=', 0)
          .whereRef('moved', '<', 'owed')
          .groupBy('documentId')
          .execute()
      ).map((row) => [row.documentId, Number(row.at)]),
    );
    for (const row of rows) {
      out.set(row.documentId!, {
        balance: Number(row.balance),
        revenue: Number(row.revenue),
        settledAt: settledAt.get(row.documentId) ?? null,
      });
    }
  }
  return out;
}
