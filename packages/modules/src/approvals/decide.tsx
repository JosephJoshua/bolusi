// Deciding or withdrawing an approval request, the same on the phone and the PC. A decider beyond
// their own limit cannot approve (`beyond`); the asker can take a waiting request back. Each app
// only draws the request.
import { formatMoney } from '@bolusi/i18n';
import { useState } from 'react';

import { useActionRunner, useDoneNote } from '../screen-kit/index.js';

import { approvalBeyondLimit, approvalWithdrawable } from './copy.js';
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
    /** Why this decider cannot approve it, beyond their own limit; null when they can. */
    beyond: decides ? approvalBeyondLimit(request, port.limitOf) : null,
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
}

/**
 * What taking a request back says, the same wherever it is taken back: the confirm names the
 * request by its amount ("Tarik permintaan Rp 800.000?") and says what withdrawing it means, and
 * the toast after names it again.
 */
export function withdrawCopy(
  kind: string,
  request: Pick<WithdrawableRequest, 'status' | 'amount'>,
): { title: string; message: string; confirm: string; done: string } {
  const what = approvalKindKey(kind);
  const kasbon = what === 'approvals.kind.payAdvance';
  const amount = { amount: formatMoney(request.amount) };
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
    message: ta(request.status === 'approved' ? approvedMessage : 'approvals.withdraw.message'),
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
  const copy = withdrawCopy(kind, confirming ?? { status: 'waiting', amount: 0 });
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
