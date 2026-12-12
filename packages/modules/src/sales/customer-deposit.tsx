// "Titipan uang", the same on the phone and the PC: a customer leaves money with this store to buy
// from later (money/constants.ts `DEPOSIT_DOCUMENT_KIND`). It is taken like any payment, in one or
// more methods, onto the customer's deposit; a sale to them may then be paid from it ("Titipan" at
// checkout); and someone who may give money back hands back what is left (money/refund.tsx). The
// server checks every step (money/rules.ts). Each app only draws it.
import { formatMoney } from '@bolusi/i18n';
import { useMemo, useRef, useState } from 'react';

import { useChangeCheck, type ChangeCheck } from '../money/change-check.js';
import type { ReceivePaymentsInput } from '../money/commands.js';
import { MONEY_PERMISSION, depositDocument } from '../money/constants.js';
import { useCashDrawer } from '../money/drawers.js';
import { tm } from '../money/i18n.js';
import type { MoneyTarget } from '../money/kas.js';
import {
  digitsOf,
  newPaymentLine,
  paymentEntry,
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

/** Giving back what is left: the refund step over the customer's deposit. */
export function depositTarget(customer: {
  readonly id: string;
  readonly name: string;
}): MoneyTarget {
  return { document: depositDocument(customer.id), customer: customer.name };
}

/** "Titipan Rp 150.000" for a customer row; null with nothing left. */
export function depositText(left: number): string | null {
  return left > 0 ? tsales('sales.deposit.left', { amount: formatMoney(left) }) : null;
}

export interface DepositTake {
  /** The amount as typed, digits only. */
  readonly digits: string;
  readonly setDigits: (text: string) => void;
  readonly amount: number;
  readonly accounts: readonly PaymentAccountRow[];
  readonly lines: readonly PaymentLine[];
  readonly setLines: (lines: readonly PaymentLine[]) => void;
  readonly newKey: () => string;
  /** The lines against the amount. */
  readonly entry: PaymentEntry;
  /** What saving records; null while the amount or a line is not ready. */
  readonly input: ReceivePaymentsInput | null;
  /** Why it cannot be saved yet, under the button. */
  readonly hint: string | null;
  readonly dirty: boolean;
  readonly runner: ActionRunner;
  readonly changeCheck: ChangeCheck;
  readonly submit: () => void;
}

/**
 * Money left with the store: an amount, then how it came in. Until the counter touches the lines,
 * one line follows the amount.
 */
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
  const [digits, setTyped] = useState('');
  const [typedLines, setLines] = useState<readonly PaymentLine[] | null>(null);
  const keys = useRef(0);
  const amount = rupiah(digits) ?? 0;
  const lines = typedLines ?? (amount > 0 ? [newPaymentLine('line0', amount)] : []);
  const entry = paymentEntry(amount, lines, accountRows, cash.ref);
  const document = useMemo(() => depositDocument(customerId), [customerId]);
  const input: ReceivePaymentsInput | null =
    accounts.status === 'ready' && entry.complete
      ? { document, payments: [...entry.payments] }
      : null;
  const problems = Object.values(entry.problems);
  const hint =
    input !== null || entry.overpaid > 0
      ? null
      : amount <= 0
        ? tsales('sales.deposit.amountHint')
        : problems.includes('pick')
          ? tm('money.pay.problem.pick')
          : tm('money.receive.hint');
  return {
    digits,
    setDigits: (text) => {
      const next = digitsOf(text);
      if (next !== null) setTyped(next);
    },
    amount,
    accounts: accountRows,
    lines,
    setLines,
    newKey: () => `line${String((keys.current += 1))}`,
    entry,
    input,
    hint,
    dirty: digits !== '' || typedLines !== null,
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
