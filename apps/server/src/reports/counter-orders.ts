// What Laporan › Kontrol staf says of orders sales staff send to the cashier: those nobody paid, and
// what a cashier took off one before taking the money for it.
import { storeDayBounds } from '@bolusi/schemas';
import { sql } from 'kysely';

/** Who rang up a sale `s` and took its money, whoever it counts for. */
export const rangUpBy = sql<string>`COALESCE(s.cashier_id, s.sold_by)`;

/**
 * Whether order `o` was never paid: no sale was ever made from it, and it is off the cashier's list,
 * called off or left there at the end of its day. One its sender took back to change, or the cashier
 * typed in by hand, is not, unless a cashier had opened it by then.
 */
export function neverPaid(nowMs: number) {
  const today = String(storeDayBounds(nowMs).start);
  return sql<boolean>`(
    NOT EXISTS (SELECT 1 FROM sales_sales p WHERE p.order_id = o.id)
    AND (o.closed_at IS NOT NULL OR o.sent_at < ${today})
    AND (o.close_why IS NULL OR o.close_why = 'cancelled' OR o.taken_by IS NOT NULL)
  )`;
}

/** What sale `s` holds less of than order `o` it was made from, as `{name, qty}`; null when nothing. */
export const takenOffSql = sql<{ readonly name: string; readonly qty: number }[] | null>`(
  SELECT jsonb_agg(
    jsonb_build_object('name', x.line->>'name', 'qty', (x.line->>'qty')::int - COALESCE(l.qty, 0))
    ORDER BY x.line->>'name'
  )
  FROM jsonb_array_elements(o.lines::jsonb) AS x(line)
  LEFT JOIN sales_sale_lines l
    ON l.sale_id = s.id AND l.item_id = (x.line->>'itemId')::uuid
  WHERE COALESCE(l.qty, 0) < (x.line->>'qty')::int
)`;
