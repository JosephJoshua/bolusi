// The ledger Pembukuan reads: Kas's lines and the owners' book's (bank and own-money payouts kept
// off store devices, money/payout-book.ts), which move the same accounts, and beside them the BPJS
// and PPh 21 a payout held back.
//
// Kas posts what a payout took from a drawer or bank. What was held back of it, and the store's own
// BPJS share, is a cost of that day too, owed until it is paid over: `staffDues`. Paying it over is
// an ordinary Biaya toko under its own category, which settles that debt instead of costing twice.
// With BPJS and PPh 21 off nothing is ever held, so none of this shows.
import { STAFF_DUES_CATEGORY, SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { sql } from 'kysely';

/** BPJS and PPh 21 held back of pay, not paid over yet: an account of the reports alone. */
export const STAFF_DUES = 'staff_dues';

export interface LedgerLine {
  readonly id: string;
  readonly storeId: string;
  readonly entryId: string;
  readonly account: string;
  readonly at: string;
  readonly debit: string;
  readonly credit: string;
  readonly documentKind: string | null;
}

/**
 * What each payout, THR and bonus held back, with its reversal once cancelled, dated as the
 * payout's own lines are (money/applier.ts). A December that gives PPh 21 back holds below zero.
 */
const HELD = sql`(
  SELECT p.id, p.store_id, p.created_at, p.voided_at, p.bpjs + p.bpjs_store + p.pph21 AS amount
    FROM pay_payouts p
  UNION ALL
  SELECT x.id, x.store_id, x.created_at, x.voided_at, COALESCE(x.pph21, 0)
    FROM pay_extras x WHERE x.account IS NOT NULL
)`;

/** Kas's lines and what pay held back. */
export function sharedLines() {
  return sql<LedgerLine>`(
    SELECT m.id, m.store_id, m.entry_id,
      CASE WHEN m.account = ${SYSTEM_ACCOUNT.expense} AND m.entry_id IN (
          SELECT e.id FROM money_entries e WHERE e.category = ${STAFF_DUES_CATEGORY})
        THEN ${STAFF_DUES} ELSE m.account END AS account,
      m.at, m.debit, m.credit, m.document_kind
    FROM money_lines m
    UNION ALL
    SELECT h.id::text || s.suffix, h.store_id, h.id, s.account, h.created_at,
      GREATEST(h.amount * s.sign, 0), GREATEST(-h.amount * s.sign, 0), NULL
    FROM ${HELD} h
    JOIN (VALUES
      (':held', ${SYSTEM_ACCOUNT.salaries}::text, 1, false),
      (':held:dues', ${STAFF_DUES}::text, -1, false),
      (':void:held', ${SYSTEM_ACCOUNT.salaries}::text, -1, true),
      (':void:held:dues', ${STAFF_DUES}::text, 1, true)
    ) AS s (suffix, account, sign, reverses) ON NOT s.reverses OR h.voided_at IS NOT NULL
    WHERE h.amount <> 0
  )`;
}

/** The owners' book's lines. */
export function ownerLines() {
  return sql<LedgerLine>`(
    SELECT id, store_id, entry_id, account, at, debit, credit, document_kind FROM money_owner_lines
  )`;
}

/** Every ledger line, both books, as one table `l`. */
export function ledgerLines() {
  return sql<LedgerLine>`(
    SELECT * FROM ${sharedLines()} shared UNION ALL SELECT * FROM ${ownerLines()} owners
  )`.as('l');
}
