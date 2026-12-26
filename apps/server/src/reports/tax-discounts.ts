// What discounts took off the omzet of some days. PPh final counts omzet before discounts (PP
// 55/2022; owner, 2026-12-26), and the books keep what was charged after them, so Pajak adds them
// back: a sale's discount and paket savings, a servisan's discounts, and what was taken off a bill
// later. Goods brought back, a cancelled sale or servisan and money given back are no discount: that
// omzet was not earned, and a return takes its share of the sale's discount with it.
import type { TenantDb } from '@bolusi/db-server';
import { SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { REPAIR_DOCUMENT_KIND } from '@bolusi/modules/repair';
import { SALES_DOCUMENT_KIND } from '@bolusi/modules/sales';
import { sql } from 'kysely';

import type { Period } from './tables.js';

export async function discountsOf(
  db: TenantDb,
  stores: readonly string[],
  period: Period,
): Promise<number> {
  return (
    (await saleDiscounts(db, stores, period)) +
    (await repairDiscounts(db, stores, period)) +
    (await takenOffBills(db, stores, period))
  );
}

/**
 * Each sale's discount and paket savings, counted the day it was sold. What came back takes its
 * share off again the day it came back, and a cancel the rest.
 */
async function saleDiscounts(
  db: TenantDb,
  stores: readonly string[],
  { fromMs, beforeMs }: Period,
): Promise<number> {
  const { rows } = await sql<{ amount: string }>`
    WITH touched AS (
      SELECT s.id, s.sold_at, s.cancelled_at,
        s.discount + COALESCE((
          SELECT SUM(p.saving * p.count) FROM sales_sale_pakets p WHERE p.sale_id = s.id
        ), 0) AS discounts,
        (SELECT SUM(l.qty * l.unit_price) FROM sales_sale_lines l WHERE l.sale_id = s.id) AS gross
      FROM sales_sales s
      WHERE s.store_id IN (${sql.join([...stores])}) AND s.sold_at < ${String(beforeMs)}
        AND (s.sold_at >= ${String(fromMs)} OR s.cancelled_at >= ${String(fromMs)} OR EXISTS (
          SELECT 1 FROM sales_returns r
          WHERE r.sale_id = s.id AND r.returned_at >= ${String(fromMs)}
        ))
    ), discounted AS (
      SELECT * FROM touched WHERE discounts > 0 AND gross > 0
    ), back AS (
      SELECT r.sale_id, r.returned_at,
        FLOOR(d.discounts * SUM(b.qty * l.unit_price) / d.gross) AS discounts
      FROM discounted d
      JOIN sales_returns r ON r.sale_id = d.id
      JOIN sales_return_lines b ON b.return_id = r.id
      JOIN sales_sale_lines l ON l.sale_id = d.id AND l.item_id = b.item_id
      GROUP BY r.id, r.sale_id, r.returned_at, d.discounts, d.gross
    ), counted AS (
      SELECT sold_at AS at, discounts AS amount FROM discounted
      UNION ALL
      SELECT returned_at, -discounts FROM back
      UNION ALL
      SELECT d.cancelled_at, COALESCE((
        SELECT SUM(b.discounts) FROM back b WHERE b.sale_id = d.id
      ), 0) - d.discounts
      FROM discounted d WHERE d.cancelled_at IS NOT NULL
    )
    SELECT COALESCE(SUM(amount), 0) AS amount FROM counted
    WHERE at >= ${String(fromMs)} AND at < ${String(beforeMs)}
  `.execute(db);
  return Number(rows[0]!.amount);
}

/** The discounts on the servisan first billed over the days, as repaired and still billed. */
async function repairDiscounts(
  db: TenantDb,
  stores: readonly string[],
  { fromMs, beforeMs }: Period,
): Promise<number> {
  const { rows } = await sql<{ amount: string }>`
    WITH billed AS (
      SELECT e.document_id, MIN(e.created_at) AS at
      FROM money_entries e
      WHERE e.store_id IN (${sql.join([...stores])})
        AND e.kind = 'charge_recorded'
        AND e.document_kind = ${REPAIR_DOCUMENT_KIND}
        AND e.account = ${SYSTEM_ACCOUNT.serviceRevenue}
        AND e.created_at < ${String(beforeMs)}
      GROUP BY e.document_id
    )
    SELECT COALESCE(SUM(-q.amount), 0) AS amount
    FROM billed b
    JOIN repair_tickets t ON t.id = b.document_id
    JOIN repair_quote_lines q ON q.ticket_id = t.id
    WHERE b.at >= ${String(fromMs)}
      AND t.outcome = 'repaired' AND t.location NOT IN ('lost', 'released')
      AND q.kind = 'discount' AND q.status IN ('intake', 'applied')
      AND NOT EXISTS (SELECT 1 FROM repair_store_jobs j WHERE j.taken_ticket_id = t.id)
  `.execute(db);
  return Number(rows[0]!.amount);
}

/**
 * What was taken off bills after they were charged ("Kurangi tagihan"), less what of it was no
 * discount: pieces brought back and money given back are recorded in one go with what they take off,
 * so they share its moment.
 */
async function takenOffBills(
  db: TenantDb,
  stores: readonly string[],
  { fromMs, beforeMs }: Period,
): Promise<number> {
  const { rows } = await sql<{ amount: string }>`
    SELECT COALESCE(SUM(l.debit - l.credit), 0) AS amount
    FROM money_lines l
    JOIN money_entries e ON e.id = l.entry_id
    WHERE l.store_id IN (${sql.join([...stores])})
      AND l.at >= ${String(fromMs)} AND l.at < ${String(beforeMs)}
      AND e.kind = 'charge_reduced'
      AND l.account IN (${SYSTEM_ACCOUNT.salesRevenue}, ${SYSTEM_ACCOUNT.revenueAdjustment})
      AND NOT EXISTS (
        SELECT 1 FROM money_entries r
        WHERE r.store_id = e.store_id AND r.kind = 'refund_paid'
          AND r.document_id = e.document_id AND r.created_at = e.created_at
      )
      AND NOT EXISTS (
        SELECT 1 FROM sales_returns r
        WHERE e.document_kind = ${SALES_DOCUMENT_KIND}
          AND r.sale_id = e.document_id AND r.returned_at = e.created_at
      )
      AND NOT EXISTS (
        SELECT 1 FROM sales_sales s
        WHERE e.document_kind = ${SALES_DOCUMENT_KIND}
          AND s.id = e.document_id AND s.cancelled_at IS NOT NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM repair_tickets t
        WHERE e.document_kind = ${REPAIR_DOCUMENT_KIND} AND t.id = e.document_id
          AND (t.outcome <> 'repaired' OR t.location IN ('lost', 'released'))
      )
      AND NOT EXISTS (
        SELECT 1 FROM repair_store_jobs j WHERE j.taken_ticket_id = e.document_id
      )
  `.execute(db);
  return Number(rows[0]!.amount);
}
