// Recording a down payment after intake, or (owners) changing one already recorded, the same on
// the phone and the PC: what the typed amount means, which method it went through, what is still
// missing, and whether a fix goes to an owner instead. Each app only draws the form.
import { limitLine } from '../approvals/copy.js';
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { ta } from '../approvals/i18n.js';
import { CASH_ACCOUNT } from '../money/constants.js';
import { tm } from '../money/i18n.js';
import { accountLabel } from '../money/kas.js';
import {
  chosenMethod,
  depositExceeded,
  methodMissing,
  NO_METHOD,
  type PaymentDeposit,
  referenceMissing,
  DEPOSIT_METHOD,
} from '../money/payment-entry.js';
import { useOpenFirst } from '../money/open-first.js';
import { useActionRunner } from '../screen-kit/index.js';

import { REPAIR_APPROVAL_KIND, REPAIR_PERMISSION } from './constants.js';
import { useDownPaymentAsk } from './down-payment-ask.js';
import { paidThroughEach } from './down-payment-fix.js';
import { downPaymentEntry, type DownPaymentMode } from './flows.js';
import { tn } from './i18n.js';
import { DOWN_PAYMENT_GAP_KEY, downPaymentChangeLine, downPaymentTitleKey } from './labels.js';
import {
  useCustomerDeposit,
  useDownPaymentsTaken,
  usePaidFromDeposit,
  usePaymentAccounts,
  useRepairCashDrawer,
  useRepairDrawerHere,
  useRepairRuntime,
  type PaymentMethodChoice,
} from './runtime.js';

export interface DownPaymentFacts {
  readonly ticketId: string;
  /** Whose servisan it is: their deposit ("Titipan") may pay it. */
  readonly customerId: string | null;
  readonly mode: DownPaymentMode;
  /** The down payment recorded now; null when none is. */
  readonly current: number | null;
  /** What the customer owes, which a down payment never goes above. */
  readonly total: number;
}

/** `typed` is the amount as typed, null while it is not one yet. */
export function useDownPaymentForm(
  facts: DownPaymentFacts,
  form: { readonly typed: number | null; readonly reason: string },
  done: { readonly onDone: () => void; readonly onAsked: () => void },
) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { ticketId, mode, current, total } = facts;
  const { typed, reason } = form;
  const correcting = mode === 'correct';
  // More is taken on top of what was recorded; less comes off what was recorded.
  const lowering = correcting && typed !== null && typed < (current ?? 0);
  const raising = !correcting || (typed !== null && typed > (current ?? 0));
  const taken = useDownPaymentsTaken(ticketId, correcting);
  const each = paidThroughEach(taken);
  // Paid by several methods: whoever lowers it says which payment was wrong.
  const several = lowering && typed !== 0 && each.length > 1;
  const [wrong, setWrong] = useState<string | null>(null);
  const cash = useRepairCashDrawer();
  const drawer = useRepairDrawerHere();
  const drawers = cash.drawers;
  // Money coming in has no method until one is picked; money lowered came by the one recorded.
  const [picked, pickMethod] = useState<PaymentMethodChoice | null>(null);
  const [first] = taken;
  const original = each.length === 1 ? (first?.account ?? null) : null;
  const method: PaymentMethodChoice =
    picked ??
    (lowering && original !== null
      ? {
          account: drawers.some((row) => row.ref === original) ? CASH_ACCOUNT : original,
          reference: first?.reference ?? '',
        }
      : { account: NO_METHOD, reference: '' });
  // Until the store's methods load, a method picked earlier would read as cash.
  const loadedAccounts = usePaymentAccounts();
  const accounts = loadedAccounts ?? [];
  const left = useCustomerDeposit(facts.customerId)?.left ?? 0;
  const paidFromDeposit = usePaidFromDeposit(ticketId);
  const fromDeposit =
    raising && correcting ? (typed ?? 0) - (current ?? 0) : several ? 0 : (typed ?? 0);
  const deposit: PaymentDeposit | null =
    facts.customerId === null
      ? null
      : { customerId: facts.customerId, left: raising ? left : left + paidFromDeposit };

  const wrongPaid = each.find((one) => (one.account ?? CASH_ACCOUNT) === wrong);
  const { amount, aboveTotal, gap } = downPaymentEntry({
    mode,
    typed,
    reason,
    current,
    total,
    methodMissing: !several && methodMissing(method.account, accounts, deposit),
    depositExceeded: depositExceeded(method.account, fromDeposit, accounts, deposit),
    referenceMissing:
      !several && referenceMissing(method.account, method.reference, accounts, deposit),
    wrongPayment: !several
      ? null
      : wrongPaid === undefined
        ? 'unsaid'
        : wrongPaid.amount < (current ?? 0) - typed
          ? 'short'
          : null,
  });
  // Wrong as typed, not merely unfinished, so it is said under the amount straight away.
  const amountError = aboveTotal
    ? tn('repair.problem.downPaymentAboveTotal')
    : gap === 'deposit' && deposit !== null
      ? tm('money.pay.problem.deposit', { amount: formatMoney(deposit.left) })
      : undefined;
  const complete = gap === null && loadedAccounts !== null;
  const chosen = chosenMethod(method.account, method.reference, accounts, cash.ref, deposit);
  // Cash lowered comes off the drawer it went into, wherever it is fixed.
  const sameWay =
    lowering &&
    original !== null &&
    (chosen.account === original ||
      (method.account === CASH_ACCOUNT && drawers.some((row) => row.ref === original)));
  const through = several
    ? { account: wrong ?? NO_METHOD, reference: null }
    : { ...chosen, ...(sameWay ? { account: original } : {}) };
  const named = (account: string): string => accountLabel(account, accounts, drawers);
  const fix =
    correcting && complete && amount !== null
      ? { ticketId, amount, reason, ...(amount === 0 ? {} : through) }
      : null;
  // Whether it goes to an owner shows as soon as the new amount is typed, before the reason.
  const typedFix =
    correcting && amount !== null && amount !== current && !aboveTotal && loadedAccounts !== null
      ? amount === 0
        ? { ticketId, amount }
        : through.account === NO_METHOD || gap === 'wrongPaymentShort'
          ? null
          : { ticketId, amount, ...through }
      : null;
  const ask = useDownPaymentAsk(typedFix, current ?? 0);
  const asking = correcting && ask.asking;

  const submit = (): void => {
    if (!complete || amount === null) return;
    // A fix only puts the record right: no cash changes hands.
    const byCash = !correcting && through.account === drawer.ref;
    const save = (): void => {
      void runner
        .run<unknown>(() =>
          fix === null
            ? runtime.run('recordDownPayment', { ticketId, amount, ...through })
            : asking
              ? runtime.approvals.run('requestApproval', {
                  kind: REPAIR_APPROVAL_KIND.downPayment,
                  input: fix,
                  reason,
                })
              : runtime.run('correctDownPayment', fix),
        )
        .then((result) => {
          if (result === undefined) return;
          if (byCash) drawer.open();
          (asking ? done.onAsked : done.onDone)();
        });
    };
    openFirst(byCash, save);
  };
  const openFirst = useOpenFirst(submit);

  return {
    runner,
    method,
    setMethod: pickMethod,
    accounts,
    deposit,
    correcting,
    amountError,
    /** What is still missing, null once it can be saved. */
    gap,
    complete,
    asking,
    /** The method is asked for unless a fix takes the down payment away. */
    asksMethod: !correcting || (!several && (raising || lowering) && amount !== 0),
    /** Which payment was wrong, asked instead of a method when several were used; else null. */
    wrongPayment: !several
      ? null
      : {
          label: tn('repair.downPayment.wrongPayment'),
          options: each.map(({ account, amount: paidBy }) => ({
            value: account ?? CASH_ACCOUNT,
            label: `${named(account ?? CASH_ACCOUNT)} ${formatMoney(paidBy)}`,
          })),
          value: wrong,
          onChange: setWrong,
        },
    title: tn(
      downPaymentTitleKey(mode, runtime.hasPermission(REPAIR_PERMISSION.correctDownPayment)),
    ),
    submitLabel: asking ? ta('approvals.action.ask') : tn('repair.downPayment.save'),
    gapHint:
      gap === 'wrongPaymentShort' && wrongPaid !== undefined
        ? tn('repair.problem.downPaymentWrongShort', {
            method: named(wrongPaid.account ?? CASH_ACCOUNT),
            amount: formatMoney(wrongPaid.amount),
          })
        : gap !== null
          ? tn(DOWN_PAYMENT_GAP_KEY[gap])
          : null,
    /** What saving leaves recorded: the new sum, or what a fix changes and through which method. */
    changeLine:
      mode === 'add'
        ? amount === null || amount <= 0 || aboveTotal
          ? null
          : tn('repair.downPayment.becomes', { amount: formatMoney((current ?? 0) + amount) })
        : !correcting ||
            gap === 'method' ||
            gap === 'wrongPayment' ||
            gap === 'wrongPaymentShort' ||
            (amount !== 0 && through.account === NO_METHOD)
          ? null
          : downPaymentChangeLine({
              paid: current ?? 0,
              amount,
              method: named(through.account),
              deposit: through.account === DEPOSIT_METHOD,
              moved: !several && !sameWay,
            }),
    limitLine:
      !correcting || ask.limit === null
        ? null
        : limitLine(ask.limit, (amount) => tn('repair.hint.downPaymentLimit', { amount })),
    withEarlierLine:
      ask.withEarlier === null
        ? null
        : tn('repair.hint.downPaymentWithEarlier', { amount: formatMoney(ask.withEarlier) }),
    askedBecause: asking ? tn(ask.because) : null,
    submit,
  };
}
