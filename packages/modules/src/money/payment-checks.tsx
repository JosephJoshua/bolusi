// "Cocokkan mutasi", shared by the phone and the PC: the transfer, QRIS and EDC payments the
// counter took by hand, for an owner to tick off against the bank statement. A payment Xendit
// confirmed is not here, nor a cancelled one. One flagged missing stays, with who took it and who
// flagged it, until it is found (matched) or cancelled.
import { formatDateTime, formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { MONEY_PERMISSION, type PaymentCheckOutcome } from './constants.js';
import { tm } from './i18n.js';
import { accountLabel } from './kas.js';
import type { MoneyEntryRow, PaymentAccountRow } from './queries.js';
import { useMoneyQuery, useMoneyRuntime } from './runtime.js';
import { useActionRunner, useDoneNote, type QueryState } from '../screen-kit/index.js';

/** The most `paymentChecks` returns at once; more pages load on demand. */
const PAGE = 200;

export interface PaymentChecks {
  readonly rows: readonly MoneyEntryRow[];
  /** More waiting than the pages read so far. */
  readonly more: boolean;
  readonly customers: ReadonlyMap<string, string>;
  readonly accounts: readonly PaymentAccountRow[];
}

/** Whether this person ticks payments off: the owners, or whom they gave it to. */
export function useMayCheckPayments(): boolean {
  return useMoneyRuntime().hasPermission(MONEY_PERMISSION.checkPayments);
}

const NONE: PaymentChecks = { rows: [], more: false, customers: new Map(), accounts: [] };

/**
 * The payments still to check, oldest first, `pages` pages of them; `nonce` reads them again.
 * Nothing for someone who may not check them, so the board asks nothing it cannot read.
 */
export function usePaymentChecks(pages: number, nonce: number): QueryState<PaymentChecks> {
  const may = useMayCheckPayments();
  return useMoneyQuery<PaymentChecks>(
    async (rt) => {
      if (!may) return NONE;
      const rows: MoneyEntryRow[] = [];
      let cursor: string | null | undefined;
      for (let page = 0; page < pages; page += 1) {
        const result = await rt.query('paymentChecks', {
          limit: PAGE,
          ...(cursor === undefined || cursor === null ? {} : { cursor }),
        });
        rows.push(...result.rows);
        cursor = result.nextCursor;
        if (cursor === null) break;
      }
      const [customers, accounts] = await Promise.all([
        rt.customersOf(
          rows
            .filter((row) => row.documentKind !== null && row.documentId !== null)
            .map((row) => ({ kind: row.documentKind!, id: row.documentId! })),
        ),
        rt
          .query('paymentAccounts', { includeInactive: true })
          .then((result) => result.rows)
          .catch(() => [] as PaymentAccountRow[]),
      ]);
      return { rows, more: cursor !== null && cursor !== undefined, customers, accounts };
    },
    `paymentChecks:${String(may)}:${String(pages)}:${String(nonce)}`,
  );
}

/** How many payments wait for a check, and how many of them were flagged missing. */
export interface PaymentChecksCount {
  readonly open: number;
  readonly missing: number;
  /** More than one page waits: the count is at least `open`. */
  readonly more: boolean;
}

export function checksCount(checks: PaymentChecks): PaymentChecksCount {
  return {
    open: checks.rows.length,
    missing: checks.rows.filter((row) => row.checkedOutcome === 'missing').length,
    more: checks.more,
  };
}

/** One payment as the list shows it: method and amount lead, then when, for whom, by whom. */
export interface CheckLine {
  readonly method: string;
  /** When and for what: the time, customer, nota and reference. */
  readonly details: readonly string[];
  /** Who took it at the counter ("Diterima oleh Siti Rahayu"), on its own so it never splits. */
  readonly takenBy: string | null;
  /** Flagged missing: who flagged it, said beside who took it. */
  readonly flaggedBy: string | null;
  readonly missing: boolean;
  /** The answers still open, "Cocok" first: a payment flagged missing can only be found now. */
  readonly answers: readonly PaymentCheckOutcome[];
}

export function checkLine(
  entry: MoneyEntryRow,
  accounts: readonly PaymentAccountRow[],
  customer: string | null,
): CheckLine {
  const missing = entry.checkedOutcome === 'missing';
  return {
    method: accountLabel(entry.account ?? '', accounts, []),
    details: [
      formatDateTime(entry.createdAt),
      customer,
      entry.documentLabel,
      entry.reference,
    ].filter((part): part is string => part !== null && part !== ''),
    takenBy:
      entry.createdByName === null
        ? null
        : tm('money.checks.takenBy', { name: unbroken(entry.createdByName) }),
    flaggedBy:
      missing && entry.checkedByName !== null
        ? tm('money.checks.flaggedBy', { name: unbroken(entry.checkedByName) })
        : null,
    missing,
    answers: missing ? ['matched'] : ['matched', 'missing'],
  };
}

/** A person's name held on one line: wrapping breaks between parts of a line, never inside a name. */
function unbroken(name: string): string {
  return name.replace(/ /g, '\u00a0');
}

/** The button for each answer. */
export const CHECK_ANSWER_KEY = {
  matched: 'money.checks.matched',
  missing: 'money.checks.notFound',
} as const satisfies Record<PaymentCheckOutcome, string>;

/** Answering payments, shared by the phone and the PC: one at a time, the others wait. */
export interface CheckAnswers {
  /** The payment being answered, or null. */
  readonly answering: string | null;
  /** `method` names the payment in the done note ("Transfer BRI Rp 480.000 ditandai cocok."). */
  readonly answer: (entry: MoneyEntryRow, outcome: PaymentCheckOutcome, method: string) => void;
  readonly errorCode: string | null;
  readonly clearError: () => void;
  /** The done note, where no toast host shows it (a screen drawn on its own). */
  readonly note: string | null;
  readonly clearNote: () => void;
}

const DONE_KEY = {
  matched: 'money.checks.doneMatched',
  missing: 'money.checks.doneMissing',
} as const satisfies Record<PaymentCheckOutcome, string>;

export function useCheckAnswers(): CheckAnswers {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const { note, say } = useDoneNote();
  const [answering, setAnswering] = useState<string | null>(null);
  return {
    answering,
    answer: (entry, outcome, method) => {
      if (answering !== null) return;
      setAnswering(entry.id);
      // Batalkan puts back the answer it had: unchecked, or flagged missing.
      const before = entry.checkedOutcome;
      let done = false;
      void runner
        .run(async () => {
          await runtime.run('checkPayment', { entryId: entry.id, outcome });
          done = true;
        })
        .finally(() => {
          setAnswering(null);
          if (!done) return;
          say(tm(DONE_KEY[outcome], { method, amount: formatMoney(entry.amount) }), async () => {
            await runtime.run('checkPayment', { entryId: entry.id, outcome: before });
          });
        });
    },
    errorCode: runner.errorCode,
    clearError: runner.clearError,
    note,
    clearNote: () => say(null),
  };
}
