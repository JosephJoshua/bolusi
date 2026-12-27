// "Titipan uang", the same on the phone and the PC: a customer leaves money with this store to buy
// from later (money/constants.ts `DEPOSIT_DOCUMENT_KIND`). It is taken like any payment, in one or
// more methods, onto the customer's deposit; a sale to them may then be paid from it ("Titipan" at
// checkout); and someone who may give money back hands back what is left, through a way it came
// in (the Kas refund, money/refund.tsx). The
// server checks every step (money/rules.ts). Each app only draws it.
import { formatMoney, keepCodeWhole } from '@bolusi/i18n';
import { useMemo, useRef, useState } from 'react';

import { useChangeCheck, type ChangeCheck } from '../money/change-check.js';
import { useOpenFirst } from '../money/open-first.js';
import type { ReceivePaymentsInput } from '../money/commands.js';
import { MONEY_PERMISSION, depositDocument } from '../money/constants.js';
import { useCashDrawer, useDrawerHere } from '../money/drawers.js';
import { tm } from '../money/i18n.js';
import {
  newPaymentLine,
  NO_METHOD,
  paymentEntry,
  pickedAccount,
  type PaymentEntry,
  type PaymentLine,
} from '../money/payment-entry.js';
import type { PaymentAccountRow } from '../money/queries.js';
import { methodsByHand, useXenditMethods } from '../money/qris-hooks.js';
import type { MoneyDone } from '../money/receive-debt.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from '../money/runtime.js';
import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { tsales } from './i18n.js';
import { useSalesRuntime } from './runtime.js';

/** Who may take a deposit, and who may hand one back. A store that has closed takes none. */
export function depositAccess({
  hasPermission,
  settling,
}: Pick<MoneyRuntime, 'hasPermission' | 'settling'>): {
  readonly take: boolean;
  readonly giveBack: boolean;
} {
  return {
    take: settling !== true && hasPermission(MONEY_PERMISSION.receive),
    giveBack: hasPermission(MONEY_PERMISSION.refund),
  };
}

export interface DepositTake {
  /** What the lines add up to: the amount left with the store. */
  readonly amount: number;
  readonly accounts: readonly PaymentAccountRow[];
  /** Why only cash is offered, where the store's one other method is through Xendit. */
  readonly methodNote: string | null;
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

/** Money left with the store as it was recorded, with the change its cash lines hand back. */
export interface DepositTaken extends MoneyDone {
  readonly change: number;
}

/** The penawaran a DP is left for: what is still to pay on it. */
export interface DownPaymentFor {
  readonly quoteId: string;
  readonly quoteNumber: string;
  readonly open: number;
}

/** "Penawaran P-K7Q-0003, sisa Rp 400.000": what the DP is for. */
export function downPaymentLine(quote: DownPaymentFor): string {
  return tsales('sales.downPayment.for', {
    number: keepCodeWhole(quote.quoteNumber),
    amount: formatMoney(quote.open),
  });
}

/**
 * Money left with the store: how it came in, each method with its amount; they add up to it. Left
 * as a DP for a penawaran, it is at most what is still to pay on it.
 */
export function useDepositTake(
  customerId: string,
  onDone: (taken: DepositTaken) => void,
  quote: DownPaymentFor | null = null,
): DepositTake {
  const sales = useSalesRuntime();
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const changeCheck = useChangeCheck();
  const cash = useCashDrawer();
  const drawer = useDrawerHere();
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', {})).rows,
    'accounts',
  );
  const { accounts: accountRows, leftOut } = methodsByHand(
    accounts.status === 'ready' ? accounts.data : [],
    useXenditMethods(runtime.qris),
  );
  const [typedLines, setLines] = useState<readonly PaymentLine[] | null>(null);
  const keys = useRef(0);
  const lines = typedLines ?? [newPaymentLine('line0', 0)];
  // Nothing is due: whatever the lines come to is the deposit.
  const amount = paymentEntry(0, lines, accountRows, cash.ref).paid;
  const entry = paymentEntry(amount, lines, accountRows, cash.ref);
  const document = useMemo(() => depositDocument(customerId), [customerId]);
  const overQuote = quote !== null && amount > quote.open;
  const input: ReceivePaymentsInput | null =
    accounts.status === 'ready' && entry.complete && !overQuote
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
          ? tsales(quote === null ? 'sales.deposit.amountHint' : 'sales.downPayment.amountHint')
          : overQuote
            ? tsales('sales.downPayment.tooMuch', { amount: formatMoney(quote.open) })
            : problems.includes('pick')
              ? tm('money.pay.problem.pick')
              : tm('money.receive.hint');
  const submit = (): void => {
    if (input === null) return;
    const byCash = input.payments.some((payment) => payment.account === drawer.ref);
    const save = (): void => {
      void runner
        .run(() =>
          quote === null
            ? runtime.run('receivePayments', input)
            : sales.run('takeQuoteDownPayment', {
                quoteId: quote.quoteId,
                payments: input.payments,
              }),
        )
        .then((result) => {
          if (result === undefined) return;
          if (byCash) drawer.open();
          onDone({
            documents: [input.document],
            entryIds: result.entryIds,
            qr: [],
            at: Date.now(),
            change: entry.change,
          });
        });
    };
    openFirst(byCash, () => changeCheck.guard(input.payments, save));
  };
  const openFirst = useOpenFirst(submit);
  return {
    amount,
    accounts: accountRows,
    methodNote: leftOut === null ? null : tm('money.qris.notForDeposit', { name: leftOut }),
    lines,
    setLines,
    newKey: () => `line${String((keys.current += 1))}`,
    entry,
    input,
    hint,
    dirty: typedLines !== null,
    runner,
    changeCheck,
    submit,
  };
}
