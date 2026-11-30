// "Cocokkan mutasi", shared by the phone and the PC: the transfer, QRIS and EDC payments the
// counter took by hand, for an owner to tick off against the bank statement. A payment Xendit
// confirmed is not here, nor a cancelled one. One flagged missing stays, with who took it and who
// flagged it, until it is found (matched) or cancelled.
import { formatDate, formatDateTime, formatMoney } from '@bolusi/i18n';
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

/**
 * One payment as the list shows it. What tells payments apart leads: for whom (the customer, else
 * the nota, else the method), with its amount; then by what and when, which nota and reference,
 * and who took it. Every row of a store says "Transfer BRI", so the method never leads alone.
 */
export interface CheckLine {
  readonly title: string;
  readonly method: string;
  /**
   * The muted lines under the title, each one whole: by what and when ("Transfer BRI · 28/11/2026
   * 17.37"), then its nota, reference and who took it ("K7Q-0098 · Ref. Budi S. · Diterima oleh Siti").
   */
  readonly lines: readonly string[];
  /** Flagged missing: who flagged it and when ("Ditandai oleh Andi Pratama · 28/11/2026"). */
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
  const method = accountLabel(entry.account ?? '', accounts, []);
  const title = customer ?? entry.documentLabel ?? method;
  const lines = [
    [title === method ? null : method, formatDateTime(entry.createdAt)],
    [
      title === entry.documentLabel ? null : entry.documentLabel,
      entry.reference === null || entry.reference === ''
        ? null
        : tm('money.checks.reference', { value: entry.reference }),
      entry.createdByName === null
        ? null
        : tm('money.checks.takenBy', { name: unbroken(entry.createdByName) }),
    ],
  ]
    .map(joinParts)
    .filter((line) => line !== '');
  return {
    title: unbroken(title),
    method,
    lines,
    // Who flagged it and since when: this group is about how long a payment has been missing.
    flaggedBy: missing
      ? joinParts([
          entry.checkedByName === null
            ? tm('money.checks.missing')
            : tm('money.checks.flaggedBy', { name: unbroken(entry.checkedByName) }),
          entry.checkedAt === null ? null : formatDate(entry.checkedAt),
        ])
      : null,
    missing,
    answers: missing ? ['matched'] : ['matched', 'missing'],
  };
}

/** A person's name held on one line: wrapping breaks between parts of a line, never inside a name. */
function unbroken(name: string): string {
  return name.replace(/ /g, '\u00a0');
}

/** Parts of one line: a wrap never starts a line with "·", which stays with the part before it. */
function joinParts(parts: readonly (string | null)[]): string {
  return parts.filter((part): part is string => part !== null && part !== '').join('\u00a0· ');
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
  /** `title` names the payment in the done note ("Maria Kogoya Rp 480.000 ditandai cocok."). */
  readonly answer: (entry: MoneyEntryRow, outcome: PaymentCheckOutcome, title: string) => void;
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
    answer: (entry, outcome, title) => {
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
          say(
            tm(DONE_KEY[outcome], { title, amount: formatMoney(entry.amount) }),
            async () => {
              await runtime.run('checkPayment', { entryId: entry.id, outcome: before });
            },
            [entry.id],
            // Money that may be missing is no good news: no success tick.
            outcome === 'missing' ? 'neutral' : 'success',
          );
        });
    },
    errorCode: runner.errorCode,
    clearError: runner.clearError,
    note,
    clearNote: () => say(null),
  };
}
