// "Catat" on a line of the bank's file the books know nothing of: what it was for, recorded through
// the bank account on the line's own day. The amount and the day are the bank's, so neither is
// typed, and the line stands in for a cost's receipt.
import { formatDay, formatMoney, joinFactsWhole } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { categoryChoices, useMoneyCategories } from './category-settings.js';
import { useCostMonths } from './cost-months-form.js';
import { hasCategory, MAX_BANK_LINE, MAX_REASON, paymentAccountRef } from './constants.js';
import { tm } from './i18n.js';
import { moveLabel } from './kas.js';
import { bankDayOf, bankDayStart, type StatementLine } from './statement.js';
import { lineWords } from './statement-check.js';
import type { PaymentAccountRow } from './queries.js';
import { keepsRecurringCosts } from './recurring-forms.js';
import { useMoneyRuntime } from './runtime.js';
import { storeDayOf } from '@bolusi/schemas';

/** Money of a bank line with a record of its own, which a cost or income here would count twice. */
const ELSEWHERE = {
  in: ['customer', 'deposit', 'loan'],
  out: ['supplier', 'pay', 'loan', 'drawer'],
} as const;

/** The categories only a bank's lines name: offered first here. */
const BANK_CATEGORIES: readonly (string | null)[] = ['bank', 'interest'];

/** What an owner's money through a bank account can be, by the way it went. */
const KINDS = { in: ['income', 'float'], out: ['expense', 'withdrawal'] } as const;
type LineKind = (typeof KINDS)[keyof typeof KINDS][number];

export function useBankLineForm(
  line: StatementLine,
  account: PaymentAccountRow,
  now: () => number,
  onDone: (words: string) => void,
) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const lists = useMoneyCategories();
  const way = line.amount < 0 ? 'out' : 'in';
  const amount = Math.round(Math.abs(line.amount));
  const words = lineWords(line).text.slice(0, MAX_BANK_LINE);
  const [kind, setKind] = useState<LineKind | null>(null);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [reason, setReason] = useState(words.slice(0, MAX_REASON));
  const costMonths = useCostMonths(null);
  const paidAt = bankDayStart(line.day);
  const all = kind !== null && hasCategory(kind) ? categoryChoices(kind, lists) : [];
  const categories = [
    ...all.filter(({ id }) => BANK_CATEGORIES.includes(id)),
    ...all.filter(({ id }) => !BANK_CATEGORIES.includes(id)),
  ];
  const missing =
    kind === null
      ? tm('money.statement.line.kindFirst')
      : categories.length > 0 && picked === undefined
        ? tm('money.move.hintCategory')
        : reason.trim() === ''
          ? tm('money.move.hintReason')
          : null;
  return {
    runner,
    amount: `${tm(`money.statement.line.${way}`)} ${formatMoney(amount)}`,
    /** The bank's words, the day and the account. */
    facts: [words, joinFactsWhole([formatDay(bankDayStart(line.day)), account.name])],
    kinds: KINDS[way].map((value) => ({ value, label: tm(moveLabel(value, true)) })),
    kind,
    setKind: (next: LineKind) => {
      setKind(next);
      setPicked(undefined);
    },
    categories,
    category: picked,
    setCategory: setPicked,
    /** The months a cost pays for, from the bank's day; null for anything but a cost. */
    months:
      kind === 'expense' ? costMonths.choice(paidAt, amount, keepsRecurringCosts(runtime)) : null,
    reason,
    setReason,
    missing,
    reasonLabel: tm('money.move.reason'),
    /** Money recorded on its own page instead, and where. */
    elsewhere: ELSEWHERE[way].map((what) => tm(`money.statement.line.${what}`)),
    dirty:
      reason !== words.slice(0, MAX_REASON) ||
      picked !== undefined ||
      kind !== null ||
      costMonths.dirty,
    submit: (): void => {
      if (missing !== null || kind === null) return;
      const today = line.day === bankDayOf(now());
      void runner
        .run(() =>
          runtime.run('moveCash', {
            kind,
            amount,
            reason,
            drawer: paymentAccountRef(account.id),
            category: picked ?? null,
            on: today ? null : storeDayOf(paidAt),
            months: kind === 'expense' ? costMonths.at(paidAt) : null,
            bankLine: words,
          }),
        )
        .then((result) => {
          if (result === undefined) return;
          onDone(
            tm('money.statement.line.saved', {
              kind: tm(moveLabel(kind, true)),
              amount: formatMoney(amount),
            }),
          );
        });
    },
  };
}
