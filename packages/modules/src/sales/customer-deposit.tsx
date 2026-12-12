// "Titipan uang", the same on the phone and the PC: a customer leaves money with this store to buy
// from later (money/constants.ts `DEPOSIT_DOCUMENT_KIND`). It is taken like any payment, in one or
// more methods, onto the customer's deposit; a sale to them may then be paid from it ("Titipan" at
// checkout); and someone who may give money back hands back what is left (money/refund.tsx). The
// server checks every step (money/rules.ts). Each app only draws it.
import { useMemo, useRef, useState } from 'react';

import { useChangeCheck, type ChangeCheck } from '../money/change-check.js';
import type { ReceivePaymentsInput } from '../money/commands.js';
import { MONEY_PERMISSION, depositDocument } from '../money/constants.js';
import { useCashDrawer } from '../money/drawers.js';
import { tm } from '../money/i18n.js';
import {
  digitsOf,
  newPaymentLine,
  NO_METHOD,
  paymentEntry,
  pickedAccount,
  rupiah,
  type PaymentEntry,
  type PaymentLine,
} from '../money/payment-entry.js';
import type { PaymentAccountRow } from '../money/queries.js';
import { useMoneyQuery, useMoneyRuntime } from '../money/runtime.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { tsales } from './i18n.js';

/** Who may take a deposit, and who may hand one back. */
export function depositAccess(hasPermission: (id: string) => boolean): {
  readonly take: boolean;
  readonly giveBack: boolean;
} {
  return {
    take: hasPermission(MONEY_PERMISSION.receive),
    giveBack: hasPermission(MONEY_PERMISSION.refund),
  };
}

export interface DepositTake {
  /** What the lines add up to: the amount left with the store. */
  readonly amount: number;
  readonly accounts: readonly PaymentAccountRow[];
  readonly lines: readonly PaymentLine[];
  readonly setLines: (lines: readonly PaymentLine[]) => void;
  readonly newKey: () => string;
  /** The lines, each complete or not. */
  readonly entry: PaymentEntry;
  /** What saving records; null while a line is not ready. */
  readonly input: ReceivePaymentsInput | null;
  /** Why it cannot be saved yet, under the button. */
  readonly hint: string | null;
  readonly dirty: boolean;
  readonly runner: ActionRunner;
  readonly changeCheck: ChangeCheck;
  readonly submit: () => void;
}

/** Money left with the store: how it came in, each method with its amount; they add up to it. */
export function useDepositTake(customerId: string, onDone: () => void): DepositTake {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const changeCheck = useChangeCheck();
  const cash = useCashDrawer();
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', {})).rows,
    'accounts',
  );
  const accountRows: readonly PaymentAccountRow[] =
    accounts.status === 'ready' ? accounts.data : [];
  const [typedLines, setLines] = useState<readonly PaymentLine[] | null>(null);
  const keys = useRef(0);
  const lines = typedLines ?? [newPaymentLine('line0', 0)];
  // Nothing is due: whatever the lines come to is the deposit.
  const amount = paymentEntry(0, lines, accountRows, cash.ref).paid;
  const entry = paymentEntry(amount, lines, accountRows, cash.ref);
  const document = useMemo(() => depositDocument(customerId), [customerId]);
  const input: ReceivePaymentsInput | null =
    accounts.status === 'ready' && entry.complete
      ? { document, payments: [...entry.payments] }
      : null;
  const problems = Object.values(entry.problems);
  const hint =
    input !== null
      ? null
      : // The method comes first: before it is picked there is no amount to fill in.
        lines.some((line) => pickedAccount(line.account, accountRows) === NO_METHOD)
        ? tm('money.pay.problem.pick')
        : amount <= 0
          ? tsales('sales.deposit.amountHint')
          : problems.includes('pick')
            ? tm('money.pay.problem.pick')
            : tm('money.receive.hint');
  return {
    amount,
    accounts: accountRows,
    lines,
    setLines,
    newKey: () => `line${String((keys.current += 1))}`,
    entry,
    input,
    hint,
    dirty: typedLines !== null,
    runner,
    changeCheck,
    submit: () => {
      if (input === null) return;
      changeCheck.guard(input.payments, () => {
        void runner
          .run(() => runtime.run('receivePayments', input))
          .then((result) => {
            if (result !== undefined) onDone();
          });
      });
    },
  };
}

export interface DepositGiveBack {
  /** What is left of the deposit, as this device knows it. */
  readonly left: number;
  /** The amount as typed, digits only; what is left until typed. */
  readonly digits: string;
  readonly setDigits: (text: string) => void;
  readonly amount: number;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** Why it cannot be saved yet. */
  readonly problem: 'amount' | 'tooMuch' | 'reason' | null;
  readonly dirty: boolean;
  readonly runner: ActionRunner;
  readonly submit: () => void;
}

/**
 * What is left handed back in cash, from this device's drawer, any part of it, with why. The server
 * holds it to what is left and to the person's refund limit (money/rules.ts).
 */
export function useDepositGiveBack(
  customerId: string,
  left: number,
  onDone: () => void,
): DepositGiveBack {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const cash = useCashDrawer();
  const [typed, setTyped] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const digits = typed ?? (left > 0 ? String(left) : '');
  const amount = rupiah(digits) ?? 0;
  const problem =
    amount <= 0 ? 'amount' : amount > left ? 'tooMuch' : reason.trim() === '' ? 'reason' : null;
  return {
    left,
    digits,
    setDigits: (text) => {
      const next = digitsOf(text);
      if (next !== null) setTyped(next);
    },
    amount,
    reason,
    setReason,
    problem,
    dirty: typed !== null || reason.trim() !== '',
    runner,
    submit: () => {
      if (problem !== null) return;
      void runner
        .run(() =>
          runtime.run('refund', {
            document: depositDocument(customerId),
            account: cash.ref,
            amount,
            reason: reason.trim(),
            reference: null,
          }),
        )
        .then((result) => {
          if (result !== undefined) onDone();
        });
    },
  };
}

/** What still stops giving it back, under the button; null once it can. */
export function backHint(form: Pick<DepositGiveBack, 'problem'>): string | null {
  switch (form.problem) {
    case 'amount':
      return tsales('sales.deposit.backAmountHint');
    case 'reason':
      return tsales('sales.deposit.backReasonHint');
    case 'tooMuch':
    case null:
      return null;
  }
}
