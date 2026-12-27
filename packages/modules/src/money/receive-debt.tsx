// A customer paying a debt from the Kas, the same on the phone and the PC: the lines start at the
// whole debt and the counter lowers them for part of it (`debtPayment`). A QRIS line on a method
// connected to Xendit is paid by its QR; the server records that payment, so what is left to record
// here is the other lines, and with none left the step is simply done.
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
import {
  pendingQrPayments,
  useQrisCheckout,
  useQrisConnections,
  type QrisCheckout,
} from './qris-hooks.js';
import type { PaymentAccountRow } from './queries.js';
import { useCashDrawer, useDrawerHere } from './drawers.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';
import type { ReceivePaymentsInput } from './commands.js';

/** Money that just went in or out: its records in Kas, for the paper that proves it. */
export interface MoneyDone {
  /** What it was for: every debt the payment stood over, also one it did not reach. */
  readonly documents: readonly MoneyDocument[];
  readonly entryIds: readonly string[];
  /** Paid by QR: recorded by the server under these ids, perhaps not synced here yet. */
  readonly qr: readonly { readonly id: string; readonly amount: number; readonly method: string }[];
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
  readonly qris: QrisCheckout;
  /** Still owed, as the ledger here says, less QR payments on their way. */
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
  /** Paid by QR with nothing else to record: the step is finished. */
  readonly paidByQr: boolean;
  /** One per debt the payment reaches, oldest first; null while it cannot be taken. */
  readonly inputs: readonly ReceivePaymentsInput[] | null;
  /** Why it cannot be taken yet, under the button: a QR still unpaid, or the amounts. */
  readonly hint: string | null;
}

/** The debts as the ledger here has them now. */
interface DebtsRead {
  /** Each one's balance, in the order asked. */
  readonly balances: readonly number[];
  /** The payments recorded on a debt paid alone, by id; null for several. */
  readonly recorded: ReadonlySet<string> | null;
}

/** Several are read off Kas's open balances, where one no longer listed is settled. */
async function readDebts(
  runtime: MoneyRuntime,
  balances: readonly NamedBalance[],
): Promise<DebtsRead> {
  const [alone, ...others] = balances;
  if (alone !== undefined && others.length === 0) {
    const row = (
      await runtime.query('documentMoney', { kind: alone.documentKind, id: alone.documentId })
    ).rows[0];
    return {
      balances: [row?.balance ?? alone.balance],
      recorded: row === undefined ? null : new Set(row.entries.map((entry) => entry.id)),
    };
  }
  const open = (await runtime.query('openBalances', {})).rows;
  // A QR paid on one of them and still on its way is not owed any more.
  const pending = new Map<string, number>();
  for (const { documentKind: kind, documentId: id } of balances) {
    if (pendingQrPayments(id, null) === 0) continue;
    const row = (await runtime.query('documentMoney', { kind, id })).rows[0];
    pending.set(id, pendingQrPayments(id, new Set(row?.entries.map((entry) => entry.id))));
  }
  return {
    balances: balances.map(
      (one) =>
        (open.find(
          (row) => row.documentKind === one.documentKind && row.documentId === one.documentId,
        )?.balance ?? 0) - (pending.get(one.documentId) ?? 0),
    ),
    recorded: null,
  };
}

/** What is still to pay on each debt, less QR payments on their way. */
function owesOf(read: DebtsRead, balances: readonly NamedBalance[]): readonly number[] {
  return read.balances.map((balance, index) =>
    Math.max(
      0,
      balances.length > 1
        ? balance
        : balance - pendingQrPayments(balances[index]!.documentId, read.recorded),
    ),
  );
}

const sameAmounts = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((amount, index) => amount === b[index]);

/**
 * Several debts of one customer are paid together, oldest first (`allocatePayments`). A QR from
 * Xendit pays one document, so over several its methods are not offered: a payment nobody made would
 * else be booked as received. One debt keeps its QR.
 */
export function useDebtReceipt(balances: readonly NamedBalance[]): DebtReceipt {
  const runtime = useMoneyRuntime();
  const cash = useCashDrawer();
  const balance = balances[0]!;
  const several = balances.length > 1;
  const document = useMemo(
    () => ({ kind: balance.documentKind, id: balance.documentId, label: balance.documentLabel }),
    [balance.documentKind, balance.documentId, balance.documentLabel],
  );
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', {})).rows,
    'accounts',
  );
  // Live, so a payment that syncs in, by QR or from another device, lowers what is owed.
  const live = useMoneyQuery(
    (rt) => readDebts(rt, balances),
    `debts:${balances.map((one) => `${one.documentId}:${String(pendingQrPayments(one.documentId, null))}`).join()}`,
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
  const recorded = read?.recorded ?? null;
  const keys = useRef(0);
  // Null until the counter touches the lines: the first follows what is owed as it loads.
  const [typed, setLines] = useState<readonly PaymentLine[] | null>(null);
  const owes = owesOf(
    read ?? { balances: balances.map((one) => one.balance), recorded: null },
    balances,
  );
  const owed = owes.reduce((sum, amount) => sum + amount, 0);
  const qris = useQrisCheckout({
    port: several ? undefined : runtime.qris,
    document,
    lines: typed ?? (owed > 0 ? [newPaymentLine('line0', owed)] : []),
    setLines,
    recorded,
    newId: () => runtime.newId(),
  });
  // What was owed as the payment opened; a QR paid here since is this payment, not a change to it.
  const owedNow = several ? owes : [owed + qris.received];
  const opened = useRef<readonly number[] | null>(null);
  if (read !== null) opened.current ??= owedNow;
  // Over several debts a method that takes a QR is left out: no QR could be shown for it.
  const connections = useQrisConnections(several ? runtime.qris : undefined);
  const byQr = connections.status === 'ready' ? connections.connections : [];
  const accountRows: readonly PaymentAccountRow[] = (
    accounts.status === 'ready' ? accounts.data : []
  ).filter((row) => !byQr.some((one) => one.accountId === row.id));
  const payment = debtPayment(
    owed,
    qris.lines,
    accountRows,
    cash.ref,
    qris.qrAccounts,
    qris.blocking,
    deposit,
  );
  const ready =
    live.status !== 'loading' &&
    accounts.status === 'ready' &&
    payment.taken !== null &&
    payment.taken.complete;
  const paidByQr = qris.received > 0 && qris.lines.length === 0;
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
    lines: qris.lines,
    setLines,
    newKey: () => `line${String((keys.current += 1))}`,
    qris,
    owed,
    owes,
    debts: balances.flatMap((one, index) =>
      owes[index]! > 0 ? [{ ...one, balance: owes[index]! }] : [],
    ),
    changed: opened.current !== null && !sameAmounts(owedNow, opened.current),
    dirty: typed !== null,
    ready,
    paidByQr,
    inputs,
    hint:
      // Too much is said once, under the payment; a method still to pick, here.
      paidByQr || inputs !== null || payment.entry.overpaid > 0 ? null : receiveHint(payment.entry),
  };
}

/** What to do next, one thing at a time, while the payment cannot be taken. */
function receiveHint(entry: PaymentEntry): string {
  const problems = Object.values(entry.problems);
  if (problems.includes('pick')) return tm('money.pay.problem.pick');
  if (problems.includes('qr')) return tm('money.receive.waitQr');
  if (entry.blocked) return tm('money.qris.blockedHint');
  if (problems.includes('tendered')) return tm('money.receive.tendered');
  if (problems.includes('reference')) return tm('money.receive.reference');
  return tm('money.receive.hint');
}

/**
 * Taking the payment: the lines are recorded as one, with a large change checked first. What is owed
 * is read again as it is saved: when another device took a payment meanwhile, nothing is recorded,
 * and `notice` says the new amount for the counter to confirm. Paid by QR with nothing else to
 * record, the step is simply done.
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
      qr: receipt.qris.receivedBy.map((charge) => ({ ...charge, method: tm('money.kind.qris') })),
      at: Date.now(),
    });
  const submit = (): void => {
    if (receipt.paidByQr) {
      done([]);
      return;
    }
    const { inputs } = receipt;
    if (inputs === null) return;
    const byCash = inputs.some((one) => one.payments.some((paid) => paid.account === drawer.ref));
    const save = (): void => {
      void runner
        .run(async () => {
          const now = owesOf(await readDebts(runtime, balances), balances);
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
  const settled = receipt.owed === 0 && !receipt.paidByQr;
  return {
    receipt: settled ? { ...receipt, hint: null } : receipt,
    /** What is owed changed under the payment: the new amount, or that nothing is left. */
    notice:
      !receipt.changed || receipt.paidByQr || runner.busy || saved.current
        ? null
        : settled
          ? tm('money.receive.settled')
          : tm('money.receive.changed', { amount: formatMoney(receipt.owed) }),
    runner,
    changeCheck,
    submit,
  };
}
