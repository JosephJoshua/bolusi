// Deciding or withdrawing an approval request, the same on the phone and the PC. A decider beyond
// their own limit cannot approve (`beyond`); the asker can take a waiting request back. Each app
// only draws the request.
import { useState } from 'react';

import { useActionRunner, useDoneNote } from '../screen-kit/index.js';

import { approvalBeyondLimit, approvalWithdrawable } from './copy.js';
import { ta, type ApprovalsKey } from './i18n.js';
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
        if (result !== undefined) onDone(ta(notice));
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
    /** What taking it back means, said in its confirm. */
    withdrawMessage: ta(
      request.status === 'approved'
        ? 'approvals.withdraw.messageApproved'
        : 'approvals.withdraw.message',
    ),
    act,
  };
}

/** What a list row needs to take its request back. */
export interface WithdrawableRequest {
  readonly id: string;
  readonly status: ApprovalRow['status'];
}

/**
 * Taking one of the caller's requests back from a list (Kas, a person's pay): the row asks,
 * `confirming` is the one asked about, and `confirm` withdraws it after the same confirm the
 * request's own step shows. Done is said in a toast.
 */
export function useWithdrawRequest(port: Pick<ApprovalsPort, 'run'>) {
  const runner = useActionRunner();
  const done = useDoneNote();
  const [confirming, setConfirming] = useState<WithdrawableRequest | null>(null);
  const confirm = (): void => {
    const request = confirming;
    if (request === null) return;
    setConfirming(null);
    void runner
      .run(() => port.run('withdrawRequest', { requestId: request.id }))
      .then((result) => {
        if (result !== undefined) done.say(ta('approvals.done.withdrawn'), undefined, [request.id]);
      });
  };
  return {
    runner,
    confirming,
    copy: {
      title: ta('approvals.withdraw.title'),
      message: ta(
        confirming?.status === 'approved'
          ? 'approvals.withdraw.messageApproved'
          : 'approvals.withdraw.message',
      ),
      confirm: ta('approvals.action.withdraw'),
    },
    ask: setConfirming,
    cancel: () => setConfirming(null),
    confirm,
  };
}
