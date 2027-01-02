// Deciding or withdrawing an approval request, the same on the phone and the PC. A decider beyond
// their own limit cannot approve, nor anyone while its record does not allow it (`held`); the asker can take a waiting request back. Each app
// only draws the request.
import { formatMoney, translateFailure } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, useDoneNote } from '../screen-kit/index.js';

import { approvalBeyondLimit, approvalWithdrawable, overLimitLine } from './copy.js';
import { approvalKindKey, ta, type ApprovalsKey } from './i18n.js';
import type { ApprovalRow } from './queries.js';
import type { ApprovalsPort } from './runtime.js';

export type ApprovalAction = 'approveRequest' | 'rejectRequest' | 'withdrawRequest';

/** `onDone` gets what happened, in words. */
export function useApprovalDecision(
  port: ApprovalsPort,
  request: ApprovalRow,
  onDone: (notice: string) => void,
) {
  const runner = useActionRunner();
  const [note, setNote] = useState('');
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const decides = request.canDecide && request.status === 'waiting';
  const beyond = decides ? approvalBeyondLimit(request, port.roomOf) : null;
  const act = (command: ApprovalAction, notice: ApprovalsKey): void => {
    void runner
      .run(() =>
        command === 'withdrawRequest'
          ? port.run(command, { requestId: request.id })
          : port.run(command, { requestId: request.id, note: note.trim() === '' ? null : note }),
      )
      .then((result) => {
        if (result !== undefined)
          onDone(
            command === 'withdrawRequest' ? withdrawCopy(request.kind, request).done : ta(notice),
          );
      });
  };
  return {
    runner,
    note,
    setNote,
    confirmWithdraw,
    setConfirmWithdraw,
    decides,
    /** Why this decider cannot approve it now, in words; null when they can. Rejecting always can. */
    held:
      beyond !== null
        ? overLimitLine(beyond, (amount) => ta('approvals.step.beyondLimit', { amount }))
        : decides && request.held !== null
          ? translateFailure(request.held)
          : null,
    /** The asker can take it back while it waits, or an approved permit not used yet. */
    withdraws: approvalWithdrawable(request),
    /** The confirm before taking it back: the request by its amount, and what that means. */
    withdrawCopy: withdrawCopy(request.kind, request),
    act,
  };
}

/** What a list row needs to take its request back. */
export interface WithdrawableRequest {
  readonly id: string;
  readonly status: ApprovalRow['status'];
  readonly amount: number;
  /** Its approval kind, where a list holds more than one. Not `kind`: a row's own `kind` means its own. */
  readonly approvalKind?: string;
}

/**
 * What taking a request back says, the same wherever it is taken back: the confirm names the
 * request by its amount ("Batalkan permintaan Rp 800.000?") and says what withdrawing it means, and
 * the toast after names it again.
 */
export function withdrawCopy(
  kind: string,
  request: Pick<WithdrawableRequest, 'status' | 'amount'>,
): { title: string; message: string; confirm: string; done: string } {
  const what = approvalKindKey(kind);
  const kasbon = what === 'approvals.kind.payAdvance';
  const amount = { amount: formatMoney(request.amount) };
  if (what === 'approvals.kind.moneyVoidPayment') {
    // Taking back an ask to cancel: said as what stays, not as one more cancel.
    return {
      title: ta('approvals.withdraw.titlePayment'),
      message: ta('approvals.withdraw.messagePayment', amount),
      confirm: ta('approvals.action.withdraw'),
      done: ta('approvals.done.withdrawnPayment', amount),
    };
  }
  // What was asked for stays as it is: said in its own words, so the two cancels are never mixed up.
  if (what === 'approvals.kind.salesReturn') {
    return {
      title: ta('approvals.withdraw.titleReturn'),
      message: ta('approvals.withdraw.messageReturn'),
      confirm: ta('approvals.action.withdraw'),
      done: ta('approvals.done.withdrawnReturn'),
    };
  }
  if (what === 'approvals.kind.salesCancel') {
    return {
      title: ta('approvals.withdraw.title'),
      message: ta('approvals.withdraw.messageSaleCancel'),
      confirm: ta('approvals.action.withdraw'),
      done: ta('approvals.done.withdrawn'),
    };
  }
  const named = request.amount > 0;
  const approvedMessage: ApprovalsKey =
    what === 'approvals.kind.moneyCashOut'
      ? 'approvals.withdraw.messageCashOutApproved'
      : kasbon
        ? 'approvals.withdraw.messageKasbonApproved'
        : 'approvals.withdraw.messageApproved';
  return {
    title: !named
      ? ta('approvals.withdraw.title')
      : ta(kasbon ? 'approvals.withdraw.titleKasbon' : 'approvals.withdraw.titleAmount', amount),
    message: ta(
      what === 'approvals.kind.payClockCorrection'
        ? 'approvals.withdraw.messageClock'
        : what === 'approvals.kind.payLeave'
          ? 'approvals.withdraw.messageLeave'
          : request.status === 'approved'
            ? approvedMessage
            : 'approvals.withdraw.message',
    ),
    confirm: ta('approvals.action.withdraw'),
    done: !named
      ? ta('approvals.done.withdrawn')
      : ta(kasbon ? 'approvals.done.withdrawnKasbon' : 'approvals.done.withdrawnAmount', amount),
  };
}

/**
 * Taking one of the caller's requests of one kind back from a list (cash-outs in Kas, kasbon in a
 * person's pay): the row asks, `confirming` is the one asked about, and `confirm` withdraws it
 * after the same confirm the request's own step shows. Done is said in a toast.
 */
export function useWithdrawRequest(port: Pick<ApprovalsPort, 'run'>, kind: string) {
  const runner = useActionRunner();
  const done = useDoneNote();
  const [confirming, setConfirming] = useState<WithdrawableRequest | null>(null);
  const copy = withdrawCopy(
    confirming?.approvalKind ?? kind,
    confirming ?? { status: 'waiting', amount: 0 },
  );
  const confirm = (): void => {
    const request = confirming;
    if (request === null) return;
    const said = copy.done;
    setConfirming(null);
    void runner
      .run(() => port.run('withdrawRequest', { requestId: request.id }))
      .then((result) => {
        if (result !== undefined) done.say(said, undefined, [request.id]);
      });
  };
  return {
    runner,
    confirming,
    copy,
    ask: setConfirming,
    cancel: () => setConfirming(null),
    confirm,
  };
}

/**
 * Answering requests straight from a list's rows, one runner for the whole list: `answerable`
 * says whether a row may be answered there (a waiting request this decider may approve now, within
 * their limit; any other opens in full to say why), and `answer` approves or rejects it
 * without a note. The decision goes through the same command, so a shared device still asks for
 * the approval PIN. `onDone` gets what happened, in words.
 */
export function useApprovalAnswers(port: ApprovalsPort, onDone: (notice: string) => void) {
  const runner = useActionRunner();
  const [answering, setAnswering] = useState<string | null>(null);
  const answerable = (request: ApprovalRow): boolean =>
    request.canDecide &&
    request.status === 'waiting' &&
    request.held === null &&
    approvalBeyondLimit(request, port.roomOf) === null;
  const answer = (request: ApprovalRow, approve: boolean): void => {
    setAnswering(request.id);
    void runner
      .run(() =>
        port.run(approve ? 'approveRequest' : 'rejectRequest', {
          requestId: request.id,
          note: null,
        }),
      )
      .then((result) => {
        setAnswering(null);
        if (result !== undefined)
          onDone(ta(approve ? 'approvals.done.approved' : 'approvals.done.rejected'));
      });
  };
  return { runner, answering, answerable, answer };
}
