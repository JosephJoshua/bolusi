// A customer paying a debt from the Kas, the same on the phone and the PC: the lines start at the
// whole debt and the counter lowers them for part of it (`debtPayment`).
import { formatMoney } from '@bolusi/i18n';
import { useMemo, useRef, useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import { useChangeCheck } from './change-check.js';
import { useOpenFirst } from './open-first.js';
import type { MoneyDocument } from './documents.js';
import type { NamedBalance } from './kas.js';
import { allocatePayments, debtPayment, type DebtPayment } from './kas.js';
import { tm } from './i18n.js';
import {
  newPaymentLine,
  type PaymentDeposit,
  type PaymentEntry,
  type PaymentLine,
} from './payment-entry.js';
import type { PaymentAccountRow } from './queries.js';
import { useCashDrawer, useDrawerHere } from './drawers.js';
import { takenAtCounter } from './paid-into.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';
import type { ReceivePaymentsInput } from './commands.js';

/** Money that just went in or out: its records in Kas, for the paper that proves it. */
export interface MoneyDone {
  /** What it was for: every debt the payment stood over, also one it did not reach. */
  readonly documents: readonly MoneyDocument[];
  readonly entryIds: readonly string[];
  readonly at: number;
}

export interface DebtReceipt extends DebtPayment {
  readonly accounts: readonly PaymentAccountRow[];
  /** The customer's deposit ("Titipan"), offered as a method while something is left. */
  readonly deposit: PaymentDeposit | null;
  /** Whether cash is offered (`CashDrawer.takesCash`). */
  readonly takesCash: boolean;
  readonly lines: readonly PaymentLine[];
  readonly setLines: (lines: readonly PaymentLine[]) => void;
  readonly newKey: () => string;
  /** Still owed, as the ledger here says. */
  readonly owed: number;
  /** What each debt still owes, in the order they were opened with. */
  readonly owes: readonly number[];
  /** Those still owing something. */
  readonly debts: readonly NamedBalance[];
  /** What is owed changed since the payment was opened: paid or lowered on another device. */
  readonly changed: boolean;
  /** The counter changed something. */
  readonly dirty: boolean;
  /** Lines to record, all complete. */
  readonly ready: boolean;
  /** One per debt the payment reaches, oldest first; null while it cannot be taken. */
  readonly inputs: readonly ReceivePaymentsInput[] | null;
  /** Why it cannot be taken yet, under the button. */
  readonly hint: string | null;
}

/**
 * What is still to pay on each debt as the ledger here has it now, in the order asked. Several are
 * read off Kas's open balances, where one no longer listed is settled.
 */
async function readOwes(
  runtime: MoneyRuntime,
  balances: readonly NamedBalance[],
): Promise<readonly number[]> {
  const [alone, ...others] = balances;
  if (alone !== undefined && others.length === 0) {
    const row = (
      await runtime.query('documentMoney', { kind: alone.documentKind, id: alone.documentId })
    ).rows[0];
    return [Math.max(0, row?.balance ?? alone.balance)];
  }
  const open = (await runtime.query('openBalances', {})).rows;
  return balances.map((one) =>
    Math.max(
      0,
      open.find((row) => row.documentKind === one.documentKind && row.documentId === one.documentId)
        ?.balance ?? 0,
    ),
  );
}

const sameAmounts = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((amount, index) => amount === b[index]);

/**
 * Several debts of one customer are paid together, oldest first (`allocatePayments`).
 */
export function useDebtReceipt(balances: readonly NamedBalance[]): DebtReceipt {
  const cash = useCashDrawer();
  const balance = balances[0]!;
  const several = balances.length > 1;
  const document = useMemo(
    () => ({ kind: balance.documentKind, id: balance.documentId, label: balance.documentLabel }),
    [balance.documentKind, balance.documentId, balance.documentLabel],
  );
  const accounts = useMoneyQuery(
    async (rt) => takenAtCounter((await rt.query('paymentAccounts', {})).rows),
    'accounts',
  );
  // Live, so a payment that syncs in from another device lowers what is owed.
  const live = useMoneyQuery(
    (rt) => readOwes(rt, balances),
    `debts:${balances.map((one) => one.documentId).join()}`,
  );
  const documents = useMemo(
    () => balances.map((one) => ({ kind: one.documentKind, id: one.documentId })),
    [balances],
  );
  const deposits = useMoneyQuery(
    async (rt) => (await rt.query('customerDeposit', { documents })).rows[0] ?? null,
    `customerDeposit:${documents.map((one) => one.id).join()}`,
  );
  const deposit = deposits.status === 'ready' ? deposits.data : null;
  const read = live.status === 'ready' ? live.data : null;
  const keys = useRef(0);
  // Null until the counter touches the lines: the first follows what is owed as it loads.
  const [typed, setLines] = useState<readonly PaymentLine[] | null>(null);
  const owes = read ?? balances.map((one) => Math.max(0, one.balance));
  const owed = owes.reduce((sum, amount) => sum + amount, 0);
  const lines = typed ?? (owed > 0 ? [newPaymentLine('line0', owed)] : []);
  // What was owed as the payment opened.
  const opened = useRef<readonly number[] | null>(null);
  if (read !== null) opened.current ??= read;
  const accountRows = accounts.status === 'ready' ? accounts.data : [];
  const payment = debtPayment(owed, lines, accountRows, cash.ref, deposit);
  const ready =
    live.status !== 'loading' &&
    accounts.status === 'ready' &&
    payment.taken !== null &&
    payment.taken.complete;
  const inputs =
    !ready || payment.taken === null
      ? null
      : several
        ? allocatePayments(
            payment.taken.payments,
            balances.map((one, index) => ({
              document: { kind: one.documentKind, id: one.documentId, label: one.documentLabel },
              owed: owes[index]!,
              payer: deposit?.payers[index],
            })),
          )
        : [{ document, payments: [...payment.taken.payments] }];
  return {
    ...payment,
    accounts: accountRows,
    deposit,
    takesCash: cash.takesCash,
    lines,
    setLines,
    newKey: () => `line${String((keys.current += 1))}`,
    owed,
    owes,
    debts: balances.flatMap((one, index) =>
      owes[index]! > 0 ? [{ ...one, balance: owes[index]! }] : [],
    ),
    changed: opened.current !== null && !sameAmounts(owes, opened.current),
    dirty: typed !== null,
    ready,
    inputs,
    hint:
      // Too much is said once, under the payment; a method still to pick, here.
      inputs !== null || payment.entry.overpaid > 0 ? null : receiveHint(payment.entry),
  };
}

/** What to do next, one thing at a time, while the payment cannot be taken. */
function receiveHint(entry: PaymentEntry): string {
  const problems = Object.values(entry.problems);
  if (problems.includes('pick')) return tm('money.pay.problem.pick');
  if (problems.includes('which')) return tm('money.pay.problem.which');
  if (problems.includes('tendered')) return tm('money.receive.tendered');
  if (problems.includes('reference')) return tm('money.receive.reference');
  return tm('money.receive.hint');
}

/**
 * Taking the payment: the lines are recorded as one, with a large change checked first. What is owed
 * is read again as it is saved: when another device took a payment meanwhile, nothing is recorded,
 * and `notice` says the new amount for the counter to confirm.
 */
export function useReceiveDebt(
  balances: readonly NamedBalance[],
  onDone: (paid: MoneyDone) => void,
) {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const receipt = useDebtReceipt(balances);
  const drawer = useDrawerHere();
  const changeCheck = useChangeCheck();
  // Its own payment lowers what is owed too, just before the step closes.
  const saved = useRef(false);
  const done = (entryIds: readonly string[]): void =>
    onDone({
      documents: balances.map((balance) => ({
        kind: balance.documentKind,
        id: balance.documentId,
        label: balance.documentLabel,
      })),
      entryIds,
      at: Date.now(),
    });
  const submit = (): void => {
    const { inputs } = receipt;
    if (inputs === null) return;
    const byCash = inputs.some((one) => one.payments.some((paid) => paid.account === drawer.ref));
    const save = (): void => {
      void runner
        .run(async () => {
          const now = await readOwes(runtime, balances);
          if (!sameAmounts(now, receipt.owes)) return undefined;
          const { entryIds } = await runtime.run('receiveDebts', { receipts: [...inputs] });
          saved.current = true;
          if (byCash) drawer.open();
          return entryIds;
        })
        .then((entryIds) => {
          if (entryIds !== undefined) done(entryIds);
        });
    };
    // The change is checked on the lines as typed, before they are split over the debts.
    openFirst(byCash, () => changeCheck.guard(receipt.taken?.payments ?? [], save));
  };
  const openFirst = useOpenFirst(submit);
  const settled = receipt.owed === 0;
  return {
    receipt: settled ? { ...receipt, hint: null } : receipt,
    /** What is owed changed under the payment: the new amount, or that nothing is left. */
    notice:
      !receipt.changed || runner.busy || saved.current
        ? null
        : settled
          ? tm('money.receive.settled')
          : tm('money.receive.changed', { amount: formatMoney(receipt.owed) }),
    runner,
    changeCheck,
    submit,
  };
}
