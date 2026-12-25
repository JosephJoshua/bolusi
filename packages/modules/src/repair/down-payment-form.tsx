// Recording a down payment after intake, or (owners) changing one already recorded, the same on
// the phone and the PC: what the typed amount means, which method it went through, what is still
// missing, and whether a fix goes to an owner instead. Each app only draws the form.
import { formatMoney } from '@bolusi/i18n';
import { QRIS_MIN_AMOUNT } from '@bolusi/schemas';
import { useEffect, useRef, useState } from 'react';

import { ta } from '../approvals/i18n.js';
import { tm } from '../money/i18n.js';
import { accountLabel } from '../money/kas.js';
import {
  chosenMethod,
  depositExceeded,
  methodMissing,
  offeredAccount,
  paidByQr,
  type PaymentDeposit,
  type PaymentLine,
  referenceMissing,
  DEPOSIT_METHOD,
} from '../money/payment-entry.js';
import { methodsByHand, useQrisCheckout } from '../money/qris-hooks.js';
import { canSimulateQris } from '../money/qris.js';
import { useActionRunner } from '../screen-kit/index.js';

import { REPAIR_APPROVAL_KIND, REPAIR_PERMISSION } from './constants.js';
import { useDownPaymentAsk } from './down-payment-ask.js';
import { downPaymentEntry } from './flows.js';
import { tn } from './i18n.js';
import { DOWN_PAYMENT_GAP_KEY, downPaymentChangeLine, downPaymentTitleKey } from './labels.js';
import {
  useCustomerDeposit,
  useDownPaymentMethod,
  usePaidFromDeposit,
  usePaymentAccounts,
  useRepairCashDrawer,
  useRepairDrawerHere,
  useRepairRuntime,
  useTicketQris,
} from './runtime.js';

export interface DownPaymentFacts {
  readonly ticketId: string;
  /** Its number, which a QR payment names it by; null while the servisan loads. */
  readonly ticketNumber: string | null;
  /** Whose servisan it is: their deposit ("Titipan") may pay it. */
  readonly customerId: string | null;
  readonly mode: 'record' | 'correct';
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
  const [method, pickMethod, original] = useDownPaymentMethod(ticketId, mode);
  // Until the store's methods load, a method picked earlier would read as cash.
  const loadedAccounts = usePaymentAccounts();
  const allAccounts = loadedAccounts ?? [];
  const left = useCustomerDeposit(facts.customerId)?.left ?? 0;
  const paidFromDeposit = usePaidFromDeposit(ticketId);
  // More is taken on top of what was recorded; less puts what was recorded back first.
  const raising = mode === 'record' || (typed !== null && typed > (current ?? 0));
  const fromDeposit = raising
    ? (typed ?? 0) - (mode === 'record' ? 0 : (current ?? 0))
    : (typed ?? 0);
  const deposit: PaymentDeposit | null =
    facts.customerId === null
      ? null
      : { customerId: facts.customerId, left: raising ? left : left + paidFromDeposit };
  const correcting = mode === 'correct';

  // On a method through Xendit a new DP is paid like a bill: the customer scans its QR and the
  // server records it. A fix takes no money, so it shows no QR and cannot add through that method.
  const [shownQr, setShownQr] = useState<Pick<PaymentLine, 'qr' | 'manual'>>({});
  const ticketQris = useTicketQris(ticketId, facts.ticketNumber);
  const line: PaymentLine = {
    key: 'dp',
    account: method.account,
    amount: typed === null ? '' : String(typed),
    tendered: '',
    reference: method.reference,
    ...shownQr,
  };
  const qris = useQrisCheckout({
    ...ticketQris,
    lines: correcting ? [] : [line],
    setLines: ([next]) => {
      if (next === undefined) return;
      setShownQr({ qr: next.qr, manual: next.manual });
      if (next.reference !== method.reference) {
        pickMethod({ account: next.account, reference: next.reference });
      }
    },
  });
  const viaXendit = (id: string): boolean => qris.qrAccounts.has(`account:${id}`);
  const byHand = methodsByHand(
    allAccounts,
    new Set(
      allAccounts
        .map(({ id }) => id)
        // Lowering it records what is left through the method it came in by, Xendit's too.
        .filter((id) => viaXendit(id) && (raising || `account:${id}` !== original)),
    ),
  );
  const accounts = correcting ? byHand.accounts : allAccounts;
  const byQr = !correcting && paidByQr(line, qris.qrAccounts);
  const setMethod: typeof pickMethod = (next) => {
    // Its QR, if one is open, stays open until it is cancelled (`QrisNotes`).
    if (next.account !== method.account) setShownQr({});
    pickMethod(next);
  };
  // One way at a time, and never a second DP beside one the customer just paid.
  const blocked = qris.unresolved.length > 0 || (!byQr && qris.blocking > 0) || qris.pending > 0;
  const paid = !correcting && qris.received > 0;
  const finished = paid && qris.open === null;
  const onDone = useRef(done.onDone);
  onDone.current = done.onDone;
  useEffect(() => {
    if (finished) onDone.current();
  }, [finished]);
  const { amount, aboveTotal, gap } = downPaymentEntry({
    mode,
    typed,
    reason,
    current,
    total,
    methodMissing: methodMissing(method.account, accounts, deposit),
    depositExceeded: depositExceeded(method.account, fromDeposit, accounts, deposit),
    referenceMissing: referenceMissing(method.account, method.reference, accounts, deposit),
  });
  // Wrong as typed, not merely unfinished, so it is said under the amount straight away.
  const amountError = aboveTotal
    ? tn('repair.problem.downPaymentAboveTotal')
    : gap === 'deposit' && deposit !== null
      ? tm('money.pay.problem.deposit', { amount: formatMoney(deposit.left) })
      : undefined;
  const complete = gap === null && loadedAccounts !== null && !blocked;
  const cash = useRepairCashDrawer();
  const drawer = useRepairDrawerHere();
  const drawers = cash.drawers;
  const through = chosenMethod(method.account, method.reference, accounts, cash.ref, deposit);
  const fix =
    correcting && complete && amount !== null ? { ticketId, amount, reason, ...through } : null;
  // Whether it goes to an owner shows as soon as the new amount is typed, before the reason.
  const typedFix =
    correcting && amount !== null && amount !== current && !aboveTotal && loadedAccounts !== null
      ? { ticketId, amount, ...through }
      : null;
  const ask = useDownPaymentAsk(typedFix, current ?? 0);
  const asking = correcting && ask.asking;

  const submit = (): void => {
    if (!complete || amount === null) return;
    if (byQr) {
      qris.show(line.key);
      return;
    }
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
        // A fix only puts the record right: no cash changes hands.
        if (!correcting && through.account === drawer.ref) drawer.open();
        (asking ? done.onAsked : done.onDone)();
      });
  };

  return {
    runner,
    method,
    setMethod,
    accounts,
    deposit,
    correcting,
    amountError,
    /** What is still missing, null once it can be saved. */
    gap,
    complete,
    asking,
    /** The method is asked for unless a fix takes the down payment away. */
    asksMethod: !correcting || (amount ?? 0) !== 0,
    title: tn(
      downPaymentTitleKey(mode, runtime.hasPermission(REPAIR_PERMISSION.correctDownPayment)),
    ),
    /** The picked method is paid by showing a QR. */
    byQr,
    /** Under the method: why it is not a QR, or why the one through Xendit is missing. */
    methodNote:
      correcting && byHand.leftOut !== null
        ? tm('money.qris.notForFix', { name: byHand.leftOut })
        : !correcting &&
            !byQr &&
            shownQr.manual !== true &&
            typed !== null &&
            qris.qrAccounts.has(method.account)
          ? tm('money.qris.minimum', { amount: formatMoney(QRIS_MIN_AMOUNT) })
          : null,
    /** Back to the QR, for one taken by hand; null where there is nothing to go back to. */
    useQr:
      !correcting && shownQr.manual === true && qris.qrAccounts.has(method.account)
        ? () => qris.useQr(line.key)
        : null,
    /** The QR, for the step or dialog over the form. */
    qris,
    qrisPort: ticketQris.port,
    canSimulate: canSimulateQris(runtime.hasPermission),
    /** The DP came in by QR: the form is done, not out of date. */
    paid,
    submitLabel: byQr
      ? tm('money.qris.show')
      : asking
        ? ta('approvals.action.ask')
        : tn('repair.downPayment.save'),
    gapHint:
      gap !== null
        ? tn(DOWN_PAYMENT_GAP_KEY[gap])
        : blocked && qris.blocking > 0
          ? tm('money.qris.blockedHint')
          : null,
    /** What a fix changes, through which method, once one is picked. */
    changeLine:
      !correcting || methodMissing(method.account, accounts, deposit)
        ? null
        : downPaymentChangeLine(
            current,
            amount,
            accountLabel(offeredAccount(method.account, accounts, deposit), accounts, drawers),
            through.account === DEPOSIT_METHOD,
          ),
    limitLine:
      !correcting || ask.limit === null
        ? null
        : tn('repair.hint.downPaymentLimit', { amount: formatMoney(ask.limit) }),
    withEarlierLine:
      ask.withEarlier === null
        ? null
        : tn('repair.hint.downPaymentWithEarlier', { amount: formatMoney(ask.withEarlier) }),
    askedBecause: asking ? tn(ask.because) : null,
    submit,
  };
}
