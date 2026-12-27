// Every read a busy store's counter makes stays one index seek however long the store has run: a
// week of servisan, sales, Kas days and a supplier delivery is written through the real commands
// (scripts/store-history.ts), and the plan of each read they made is checked. A read that walks the
// op log or a store's whole book makes every sale slower as history grows, which no test with a
// handful of rows would notice (first-sync bench, 2026-12-13: a sale took 93 ms after a month).
import { CompiledQuery } from 'kysely';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { observeStatements } from '@bolusi/sqlite-test-driver';

import { writeStoreHistory } from '../scripts/store-history.js';
import type { RepairHarness } from './support/repair-harness.js';

/** Each read the counter makes, with the plan SQLite chose for it. */
const plans = new Map<string, string[]>();
let writer: RepairHarness;

beforeAll(async () => {
  const statements = new Set<string>();
  const stop = observeStatements((sql) => statements.add(sql));
  try {
    ({ writer } = await writeStoreHistory({
      days: 7,
      ticketsPerDay: 6,
      salesPerDay: 10,
      catalogItems: 40,
      seed: 3,
    }));
  } finally {
    stop();
  }
  for (const sql of statements) {
    if (!/^\s*(select|with|update|delete)\b/i.test(sql) || !/\bwhere\b/i.test(sql)) continue;
    const params = Array<null>((sql.match(/\?/g) ?? []).length).fill(null);
    const { rows } = await writer.db.executeQuery<{ detail: string }>(
      CompiledQuery.raw(`EXPLAIN QUERY PLAN ${sql}`, params),
    );
    plans.set(
      sql.replace(/\s+/g, ' ').trim(),
      rows.map((row) => row.detail),
    );
  }
}, 120_000);

afterAll(async () => {
  await writer?.close();
});

/** The plans of the reads whose text matches `pattern`; at least one must have been made. */
function plansOf(pattern: RegExp): [string, string[]][] {
  const found = [...plans].filter(([sql]) => pattern.test(sql));
  expect(found, `no read matched ${pattern}`).not.toHaveLength(0);
  return found;
}

describe('reads at the counter', () => {
  test('the op log is read by record or by id, never walked', () => {
    const walks = [...plans]
      .filter(([sql]) => /\boperations\b/.test(sql))
      .flatMap(([sql, plan]) =>
        plan
          .filter((step) => /^(SCAN|SEARCH) (operations|o)\b/.test(step))
          .filter((step) => !/\b(id|entity_id)=\?/.test(step) && !/\blimit\b/i.test(sql))
          // This index holds the refused ops alone, a handful however long the log.
          .filter((step) => !step.endsWith('USING INDEX idx_operations_rejected'))
          .map((step) => `${step} <- ${sql}`),
      );
    expect(walks).toEqual([]);
  });

  test("a drawer's book is summed from its index alone", () => {
    for (const [sql, plan] of plansOf(
      /^select COALESCE\(SUM\(debit - credit\), 0\) as "balance" from "money_lines" where "store_id" = \? and "account" = \?$/,
    )) {
      expect(plan.join('\n'), sql).toContain('COVERING INDEX idx_money_lines_store_account ');
    }
  });

  test.each([
    // A read naming the store too may seek the store's document index instead: one seek either way.
    [/from "money_entries" where .*"document_id" = \?/, 'idx_money_entries_(store_)?document'],
    [/from "money_lines" where .*"document_id" = \?/, 'idx_money_lines_(store_)?document'],
    [/from "money_entries" where .*"related_entry_id" (=|in)/, 'idx_money_entries_related'],
    [/from "repair_tickets" where "customer_id" = \?/, 'idx_repair_tickets_customer'],
    [/"claim_of_ticket_id" = \?/, 'idx_repair_tickets_claim_of'],
    [/from "sales_sales" where .*substr\(sale_number, 1, 6\)/, 'idx_sales_sales_device_counter'],
    [
      /from "sales_checkouts" where .*substr\(sale_number, 1, 6\)/,
      'idx_sales_checkouts_device_counter',
    ],
    [
      /from "purchasing_orders" where .*substr\(order_number, 1, 7\)/,
      'idx_purchasing_orders_device_counter',
    ],
    [/FROM "sales_sales" t WHERE t.store_id = \?/, 'idx_sales_sales_number'],
    [/FROM "purchasing_orders" t WHERE t.store_id = \?/, 'idx_purchasing_orders_number'],
    [/FROM "repair_tickets" t WHERE t.store_id = \?/, 'idx_repair_tickets_number'],
  ])('%s reads %s', (pattern, index) => {
    for (const [sql, plan] of plansOf(pattern)) {
      expect(plan.join('\n'), sql).toMatch(new RegExp(`INDEX ${index} `));
    }
  });
});
