// Money back to a customer, and an owner lowering what a customer owes: the state the phone's steps
// and the PC's dialogs share (owner decisions, 2026-10-28).
//
// The counter gives back only what the customer paid beyond their bill, through the method it came
// in by (rules.ts refundPaidRule). An owner gives back what was paid, any part of it, also after the
// phone went home: beyond the overpayment the bill is lowered by the difference first
// (commands.ts refundHandler), so the customer does not end up owing it. Either way it goes back
// through a method the customer paid with, as much as went in through it. A manager beyond their
// limit asks an owner instead (approval-kinds.ts) for the same refund or cut.
import type { LimitRoom } from '@bolusi/core';
import { limitLine } from '../approvals/copy.js';
import { formatMoney } from '@bolusi/i18n';
import { storeDayOf } from '@bolusi/schemas';
import { useMemo, useState } from 'react';

import { useActionRunner, type ActionRunner } from '../screen-kit/index.js';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import {
  CASH_ACCOUNT,
  DEPOSIT_DOCUMENT_KIND,
  MONEY_APPROVAL_KIND,
  MONEY_PERMISSION,
  SYSTEM_ACCOUNT,
} from './constants.js';
import type { RefundInput, ReduceChargeInput } from './commands.js';
import type { MoneyDocument } from './documents.js';
import { accountLabel, moneyInByMethod, swapAsCash, type MoneyTarget } from './kas.js';
import { tm } from './i18n.js';
import { rupiah } from './payment-entry.js';
import { useDrawerHere, useStoreDrawers } from './drawers.js';
import type { DocumentMoney, DrawerRow, PaymentAccountRow } from './queries.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';

/** A method money can go back through, and the most that can. */
export interface RefundMethod {
  readonly account: string;
  readonly label: string;
  readonly limit: number;
}

/**
 * The methods a refund can go through: those the customer paid with, net of what already went
 * back through them. The counter is held to the overpayment as well.
 */
export function refundMethods(
  money: DocumentMoney,
  accounts: readonly PaymentAccountRow[],
  drawers: readonly DrawerRow[],
  owner: boolean,
  /** The drawer here: what goods brought back by a swap paid goes back as cash from it. */
  drawer: string = CASH_ACCOUNT,
): RefundMethod[] {
  const credit = Math.max(0, -money.balance);
  const paid = new Map(
    moneyInByMethod(money.entries).map((total) => [total.account, total.amount] as const),
  );
  return [...(owner ? swapAsCash(paid, drawer) : paid)]
    .filter(([account, amount]) => amount > 0 && account !== SYSTEM_ACCOUNT.exchangedSale)
    .map(([account, amount]) => ({
      account,
      label: accountLabel(account, accounts, drawers),
      limit: owner ? amount : Math.min(credit, amount),
    }))
    .filter((method) => method.limit > 0);
}

/** Live: a payment or refund that syncs in changes what can go back. */
function useDocumentMoney(document: MoneyDocument) {
  const money = useMoneyQuery(
    async (rt) =>
      (await rt.query('documentMoney', { kind: document.kind, id: document.id })).rows[0] ?? null,
    `documentMoney:${document.id}`,
  );
  const accounts = useMoneyQuery(
    async (rt) => (await rt.query('paymentAccounts', { includeInactive: true })).rows,
    'accounts:all',
  );
  return {
    money: money.status === 'ready' ? money.data : null,
    accounts: accounts.status === 'ready' ? accounts.data : null,
  };
}

/** An approval request a form sends instead of saving, when the amount is beyond the limit. */
export interface MoneyAsk {
  readonly kind: string;
  readonly input: Record<string, unknown>;
  readonly reason: string;
}

/** What a form does once saved: `onAsked` is set where it may ask an owner instead. */
export interface MoneyFormDone {
  /** With the amount saved, for the done note, and a refund's record in Kas. */
  readonly onDone: (amount: number, entryIds: readonly string[]) => void;
  /** Beyond a manager's limit an owner is asked instead, and this runs once asked. */
  readonly onAsked?: (() => void) | undefined;
}

/** Saves `input` with `command`, or sends `ask` instead; then `onDone`, or `onAsked` once asked. */
function useSaveOrAsk<I extends { readonly amount: number }>(
  command: 'refund' | 'reduceCharge',
  done: MoneyFormDone,
  /** Runs once `input` is saved; not when it was asked for instead. */
  onSaved: (input: I) => void = () => undefined,
): {
  readonly runner: ActionRunner;
  readonly save: (input: I | null, ask: MoneyAsk | null) => void;
} {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const save = (input: I | null, ask: MoneyAsk | null): void => {
    const run =
      ask !== null
        ? () => runtime.approvals.run('requestApproval', ask)
        : input !== null
          ? () => runtime.run(command, input as never)
          : null;
    if (run === null) return;
    void runner.run<unknown>(run).then((result) => {
      if (result === undefined) return;
      if (ask !== null && done.onAsked !== undefined) done.onAsked();
      else {
        if (ask === null && input !== null) onSaved(input);
        done.onDone(
          input?.amount ?? 0,
          (result as { readonly entryIds?: readonly string[] } | null)?.entryIds ?? [],
        );
      }
    });
  };
  return { runner, save };
}

/** A limited role (a manager) beyond its limit asks an owner, where the step lets it ask. */
function mayAskBeyond(runtime: MoneyRuntime, limit: number | null): boolean {
  return limit !== null && runtime.approvals.hasPermission(APPROVAL_PERMISSION.use);
}

export type RefundProblem = 'method' | 'amount' | 'tooMuch' | 'reason';

export interface RefundForm {
  /** The document's money and the store's methods have loaded. */
  readonly ready: boolean;
  /** A customer's deposit (Titipan): what is left of it goes back, nothing was charged. */
  readonly deposit: boolean;
  /** Gives back beyond the overpayment, after pickup too. */
  readonly owner: boolean;
  /** What the customer paid beyond their bill. */
  readonly credit: number;
  /** What the customer paid that still counts. */
  readonly paid: number;
  readonly methods: readonly RefundMethod[];
  /** The method picked; '' when none is. */
  readonly account: string;
  readonly setAccount: (account: string) => void;
  /** The amount as typed, digits only. */
  readonly digits: string;
  readonly setDigits: (digits: string) => void;
  /**
   * The most the picked method can give back, within a limited role's limit unless beyond it is
   * asked for.
   */
  readonly max: number;
  /** A limited role's (a manager's) refund limit per document; null when not limited. */
  readonly limit: LimitRoom | null;
  /** The amount is above `max` because of `limit`, not the method, and nobody can be asked. */
  readonly overLimit: boolean;
  /** The amount is above `limit`, so saving asks an owner for it instead (`ask`). */
  readonly asking: boolean;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** Not for cash: the transfer's or reversal's number, if there is one. */
  readonly reference: string;
  readonly setReference: (reference: string) => void;
  /** An owner giving back beyond the overpayment lowers the bill by this much. */
  readonly lowersBill: number;
  readonly problem: RefundProblem | null;
  readonly dirty: boolean;
  /** What saving records, unless `asking`. */
  readonly input: RefundInput | null;
  /** What saving asks for when `asking`. */
  readonly ask: MoneyAsk | null;
  readonly runner: ActionRunner;
  /**
   * Asks an owner for it at once; money going out is said first (`confirming`) and given back on
   * `confirm`.
   */
  readonly submit: () => void;
  /** What the confirm says before the money goes out; null until asked. */
  readonly confirming: { readonly title: string; readonly message: string } | null;
  readonly confirm: () => void;
  readonly keep: () => void;
}

/** With `done.onAsked` the step can send an approval request, and says where its answer shows. */
export function useRefund(target: MoneyTarget, done: MoneyFormDone): RefundForm {
  const runtime = useMoneyRuntime();
  const askable = done.onAsked !== undefined;
  const drawer = useDrawerHere();
  const { runner, save } = useSaveOrAsk<RefundInput>('refund', done, (input) => {
    if (input.account === drawer.ref) drawer.open();
  });
  const owner = runtime.hasPermission(MONEY_PERMISSION.refund);
  const room = owner ? runtime.roomOf(MONEY_PERMISSION.refund, target.document.id) : null;
  const limit = room?.amount ?? null;
  const mayAsk = askable && mayAskBeyond(runtime, limit);
  const { money, accounts } = useDocumentMoney(target.document);
  const drawers = useStoreDrawers();
  // A deposit is never charged, so nothing is lowered to give back more: only what is left of it.
  const beyondCredit = owner && target.document.kind !== DEPOSIT_DOCUMENT_KIND;
  const methods = useMemo(
    () =>
      money === null || accounts === null
        ? []
        : refundMethods(money, accounts, drawers, beyondCredit, drawer.ref),
    [money, accounts, drawers, beyondCredit, drawer.ref],
  );
  const [picked, setAccount] = useState<string | null>(null);
  const [typed, setDigits] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [confirming, setConfirming] = useState(false);
  const deposit = target.document.kind === DEPOSIT_DOCUMENT_KIND;

  // A method picked by hand stays picked: if a refund through it syncs in and uses it up, nothing
  // else is chosen in its place, so the money never goes back some way the counter did not pick.
  const method =
    picked === null ? (methods[0] ?? null) : (methods.find((m) => m.account === picked) ?? null);
  const credit = money === null ? 0 : Math.max(0, -money.balance);
  const methodMax = method?.limit ?? 0;
  const max =
    money === null || limit === null ? methodMax : withinRefundLimit(money, methodMax, limit);
  // Until typed, the overpayment (all of it that this method can give back). A deposit starts
  // empty: how much of it goes back is the customer's to say.
  const digits = typed ?? (credit > 0 && !deposit ? String(Math.min(credit, max)) : '');
  const amount = rupiah(digits);
  // Beyond the limit is asked for, when it can be; never beyond what the method can give back.
  const most = mayAsk ? methodMax : max;
  const problem: RefundProblem | null =
    method === null
      ? 'method'
      : amount === null || amount <= 0
        ? 'amount'
        : amount > most
          ? 'tooMuch'
          : reason.trim() === ''
            ? 'reason'
            : null;
  /** '' while no method is picked. */
  const account = method?.account ?? '';
  const trimmed = reference.trim();
  const asking = amount !== null && amount > max && problem !== 'tooMuch' && mayAsk;
  const input: RefundInput | null =
    problem !== null || method === null || amount === null
      ? null
      : {
          document: target.document,
          account,
          amount,
          reason: reason.trim(),
          reference: account === CASH_ACCOUNT || trimmed === '' ? null : trimmed,
        };
  const refundAsk: MoneyAsk | null =
    asking && input !== null && method !== null
      ? {
          kind: MONEY_APPROVAL_KIND.refund,
          input: { ...input, methodLabel: method.label },
          reason: input.reason,
        }
      : null;
  const who = target.customer ?? target.document.label;
  return {
    ready: money !== null && accounts !== null,
    deposit,
    owner,
    credit,
    paid: money?.paid ?? 0,
    methods,
    account,
    setAccount: (next) => {
      setAccount(next);
      setReference('');
      setDigits(null);
    },
    digits,
    setDigits,
    max: most,
    limit: room,
    overLimit: problem === 'tooMuch' && most < methodMax,
    asking,
    reason,
    setReason,
    reference,
    setReference,
    // What the typed amount would do; nothing while the amount itself is refused.
    lowersBill: amount === null || problem === 'tooMuch' ? 0 : Math.max(0, amount - credit),
    problem,
    dirty: typed !== null || picked !== null || reason.trim() !== '' || trimmed !== '',
    input: asking ? null : input,
    ask: refundAsk,
    runner,
    submit: () => {
      if (asking) save(null, refundAsk);
      else if (input !== null) setConfirming(true);
    },
    confirming:
      confirming && input !== null && method !== null
        ? {
            title: tm('money.refund.confirmTitle', { amount: formatMoney(input.amount) }),
            message: tm('money.refund.confirmMessage', {
              name: who,
              method: method.label,
            }),
          }
        : null,
    confirm: () => {
      setConfirming(false);
      save(input, null);
    },
    keep: () => setConfirming(false),
  };
}

export type ReduceProblem = 'amount' | 'tooMuch' | 'reason';

export interface ReduceChargeForm {
  readonly ready: boolean;
  /** What the customer still owes. */
  readonly owed: number;
  /**
   * The most the bill can come down: what was charged, less what was taken off before, and for a
   * limited role no further than its limit unless beyond it is asked for.
   */
  readonly max: number;
  /** A limited role's limit on what is taken off a document; null when not limited. */
  readonly limit: LimitRoom | null;
  /** The amount is above `max` because of `limit`, and nobody can be asked. */
  readonly overLimit: boolean;
  /** The amount is above `limit`, so saving asks an owner for it instead (`ask`). */
  readonly asking: boolean;
  readonly digits: string;
  readonly setDigits: (digits: string) => void;
  readonly reason: string;
  readonly setReason: (reason: string) => void;
  /** Owed after it (below zero: the store owes the customer). */
  readonly after: number;
  readonly problem: ReduceProblem | null;
  readonly dirty: boolean;
  /** What saving records, unless `asking`. */
  readonly input: ReduceChargeInput | null;
  /** What saving asks for when `asking`. */
  readonly ask: MoneyAsk | null;
  readonly runner: ActionRunner;
  /** Lowers the bill, or asks an owner to. */
  readonly submit: () => void;
}

/**
 * What "Kurangi tagihan" fills in: the debt, as far as this person may take off; or a suggested
 * amount (how far a new price falls below the bill), which may pass the debt, leaving money owed
 * back, but never the bill itself. Past this person's own limit the form asks an owner.
 */
export function reduceStartDigits(facts: {
  readonly owed: number;
  readonly max: number;
  readonly chargedMax: number;
  readonly suggested?: number | undefined;
}): string {
  const start =
    facts.suggested === undefined
      ? Math.min(facts.owed, facts.max)
      : Math.min(facts.suggested, facts.chargedMax);
  return start > 0 ? String(start) : '';
}

/**
 * An owner lowers a bill already charged; the whole debt is filled in, or `suggested`. With `done.onAsked` the step
 * can send an approval request (on a servisan).
 */
export function useReduceCharge(
  target: MoneyTarget,
  done: MoneyFormDone,
  /** What to fill in instead of the whole debt, e.g. how far a new price falls below the bill. */
  suggested?: number,
): ReduceChargeForm {
  const runtime = useMoneyRuntime();
  const askable = done.onAsked !== undefined;
  const { runner, save } = useSaveOrAsk<ReduceChargeInput>('reduceCharge', done);
  const room = runtime.roomOf(MONEY_PERMISSION.refund, target.document.id);
  const limit = room?.amount ?? null;
  const mayAsk = askable && mayAskBeyond(runtime, limit);
  const { money } = useDocumentMoney(target.document);
  const [typed, setDigits] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const owed = money === null ? 0 : money.balance;
  const chargedMax = money === null ? 0 : money.charged - money.reduced;
  // As the server counts it (rules.ts chargeReducedRule): all taken off the document, this too.
  const max =
    money === null || limit === null
      ? chargedMax
      : Math.max(0, Math.min(chargedMax, limit - money.reduced));
  const digits = typed ?? reduceStartDigits({ owed, max, chargedMax, suggested });
  const amount = rupiah(digits);
  const most = mayAsk ? chargedMax : max;
  const problem: ReduceProblem | null =
    amount === null || amount <= 0
      ? 'amount'
      : amount > most
        ? 'tooMuch'
        : reason.trim() === ''
          ? 'reason'
          : null;
  const asking = amount !== null && amount > max && problem !== 'tooMuch' && mayAsk;
  const input: ReduceChargeInput | null =
    problem !== null || amount === null
      ? null
      : { document: target.document, amount, reason: reason.trim() };
  const reduceAsk: MoneyAsk | null =
    asking && input !== null
      ? { kind: MONEY_APPROVAL_KIND.reduceCharge, input: { ...input }, reason: input.reason }
      : null;
  return {
    ready: money !== null,
    owed,
    max: most,
    limit: room,
    overLimit: problem === 'tooMuch' && most < chargedMax,
    asking,
    digits,
    setDigits,
    reason,
    setReason,
    // Never past what the bill can come down, so a typed overshoot does not read as money owed back.
    // What the typed amount would leave; the debt as it is while the amount itself is refused.
    after: problem === 'tooMuch' ? owed : owed - (amount ?? 0),
    problem,
    dirty: typed !== null || reason.trim() !== '',
    input: asking ? null : input,
    ask: reduceAsk,
    runner,
    submit: () => save(asking ? null : input, reduceAsk),
  };
}

/**
 * The most a limited role (a manager) may give back through a method, counted as the server does
 * (rules.ts refundPaidRule): within the overpayment it is the counter's refund, which no limit
 * holds; beyond it, every refund on the document and what the bill comes down by (commands.ts
 * refundHandler) must each stay within the limit.
 */
export function withinRefundLimit(
  money: DocumentMoney,
  methodMax: number,
  limit: number,
  now: number = Date.now(),
): number {
  // Before anything is charged, no refund is the counter's (a DP is not an overpayment yet).
  const credit = money.charged > 0 ? Math.max(0, -money.balance) : 0;
  const refunded = money.entries
    .filter(
      (entry) =>
        entry.kind === 'refund_paid' &&
        // A deposit is held for good, so its refunds count by the day.
        (entry.documentKind !== DEPOSIT_DOCUMENT_KIND ||
          storeDayOf(entry.createdAt) === storeDayOf(now)),
    )
    .reduce((sum, entry) => sum + entry.amount, 0);
  const limited = Math.min(limit - refunded, limit - money.reduced + credit);
  return Math.min(methodMax, Math.max(Math.min(credit, methodMax), limited));
}

/**
 * Under the amount: a limited role's limit, before the save would refuse it. Not while the amount's
 * own error already says how far it may go.
 */
export function refundLimitText(
  form: Pick<RefundForm, 'limit' | 'overLimit' | 'asking' | 'credit' | 'digits'>,
): string | null {
  if (form.limit === null || form.overLimit) return null;
  if (form.asking) return tm('money.ask.overLimit');
  // Giving back an overpayment is the counter's, which no limit holds: said only beyond it.
  if (form.credit > 0 && (rupiah(form.digits) ?? 0) <= form.credit) return null;
  return limitLine(form.limit, (amount) => tm('money.refund.limit', { amount }));
}

export function reduceLimitText(
  form: Pick<ReduceChargeForm, 'limit' | 'overLimit' | 'asking'>,
): string | null {
  if (form.limit === null || form.overLimit) return null;
  if (form.asking) return tm('money.ask.overLimit');
  return limitLine(form.limit, (amount) => tm('money.reduce.limit', { amount }));
}

/** The amount's error: above what the method (or the limit) allows. */
export function refundAmountError(
  form: Pick<RefundForm, 'problem' | 'max' | 'overLimit'>,
): string | undefined {
  if (form.problem !== 'tooMuch') return undefined;
  return tm(form.overLimit ? 'money.refund.overLimit' : 'money.refund.tooMuch', {
    amount: formatMoney(form.max),
  });
}

export function reduceAmountError(
  form: Pick<ReduceChargeForm, 'problem' | 'max' | 'overLimit'>,
): string | undefined {
  if (form.problem !== 'tooMuch') return undefined;
  return tm(form.overLimit ? 'money.reduce.overLimit' : 'money.reduce.tooMuch', {
    amount: formatMoney(form.max),
  });
}

/**
 * What still stands before saving, said under the button; nothing for an amount above the most,
 * which its field already says.
 */
export function refundHint(form: Pick<RefundForm, 'ready' | 'problem' | 'methods'>): string | null {
  // With nothing to give back, the step says so instead.
  if (!form.ready || form.methods.length === 0) return null;
  if (form.problem === null || form.problem === 'tooMuch') return null;
  return tm(`money.refund.hint.${form.problem}`);
}

export function reduceHint(form: Pick<ReduceChargeForm, 'ready' | 'problem'>): string | null {
  if (!form.ready || form.problem === null || form.problem === 'tooMuch') return null;
  return tm(`money.reduce.hint.${form.problem}`);
}
