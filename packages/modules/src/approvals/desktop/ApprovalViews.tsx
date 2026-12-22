// The PC's approval pieces: the requests on a record (a servisan's pane), and the dialog that
// answers one (approve or reject, with a note) or takes it back. What a request is about reads in
// its own module's words, handed in as an `ApprovalDescription`.
import { formatDayTime, formatMoney, t } from '@bolusi/i18n';
import { Button, Chip, ConfirmDialog, Dialog, Section, TextField } from '@bolusi/ui-web';
import { CircleCheck, CircleX, Clock, Undo2, type LucideIcon } from 'lucide-react';

import { useApprovalDecision } from '../decide.js';
import { ActionError } from '../../screen-kit/desktop/index.js';
import {
  APPROVAL_STATUS_TONE,
  approvalActionable,
  approvalByLine,
  approvalStatusLabel,
  type ApprovalDescription,
} from '../copy.js';
import { approvalKindKey, ta } from '../i18n.js';
import type { ApprovalRow } from '../queries.js';
import type { ApprovalsPort } from '../runtime.js';

const STATUS_ICON: Readonly<Record<ApprovalRow['status'], LucideIcon>> = {
  waiting: Clock,
  approved: CircleCheck,
  rejected: CircleX,
  withdrawn: Undo2,
  closed: Undo2,
};

export function ApprovalStatusChip({
  status,
}: {
  readonly status: ApprovalRow['status'];
}): React.JSX.Element {
  return (
    <Chip
      label={approvalStatusLabel(status)}
      icon={STATUS_ICON[status]}
      tone={APPROVAL_STATUS_TONE[status]}
    />
  );
}

/** A record's requests, newest first, as one section; nothing when it has none. */
export function ApprovalSection({
  rows,
  describe,
  onOpen,
  testId,
}: {
  readonly rows: readonly ApprovalRow[];
  readonly describe: (row: ApprovalRow) => ApprovalDescription;
  readonly onOpen: (row: ApprovalRow) => void;
  readonly testId: string;
}): React.JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <Section title={ta('approvals.section.title')} testId={testId}>
      <ul className="flex flex-col">
        {rows.map((row) => {
          const description = describe(row);
          const heading = [ta(approvalKindKey(row.kind)), description.amount]
            .filter((part) => part !== null)
            .join(' · ');
          return (
            <li
              key={row.id}
              className="flex items-center gap-4 border-b border-border py-2 last:border-b-0"
              data-testid={`${testId}.${row.id}`}
            >
              <div className="min-w-0 flex-1">
                <p className="tabular text-body font-semibold text-text">{heading}</p>
                <p className="break-words text-small text-text-muted">{approvalByLine(row)}</p>
              </div>
              <ApprovalStatusChip status={row.status} />
              {approvalActionable(row) ? (
                <Button
                  label={ta(row.canDecide ? 'approvals.action.decide' : 'approvals.action.open')}
                  size="sm"
                  onClick={() => onOpen(row)}
                  data-testid={`${testId}.${row.id}.open`}
                />
              ) : null}
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/**
 * One request in a dialog. The approver answers it ("Setujui" records the decision itself, as
 * theirs); the asker can take it back while it waits.
 */
export function ApprovalDialog({
  port,
  request,
  description,
  askedAt,
  onDone,
  onClose,
  testId = 'approvals.desk.dialog',
}: {
  readonly port: ApprovalsPort;
  readonly request: ApprovalRow;
  readonly description: ApprovalDescription;
  /** When it was asked, as the list that opened it says it ("Hari ini 11.18"); else date and time. */
  readonly askedAt?: string | undefined;
  /** Closes the dialog, with what happened in words. */
  readonly onDone: (notice: string) => void;
  readonly onClose: () => void;
  readonly testId?: string | undefined;
}): React.JSX.Element {
  const {
    runner,
    note,
    setNote,
    confirmWithdraw,
    setConfirmWithdraw,
    decides,
    beyond,
    withdraws,
    withdrawCopy,
    act,
  } = useApprovalDecision(port, request, onDone);
  return (
    <>
      <Dialog
        open
        onRequestClose={onClose}
        // What is asked leads, as on the phone's step.
        title={ta(approvalKindKey(request.kind))}
        closeLabel={t('core.action.close')}
        banner={
          runner.errorCode === null ? undefined : (
            <ActionError errorCode={runner.errorCode} onDismiss={runner.clearError} />
          )
        }
        size="sm"
        testId={testId}
        footer={
          decides ? (
            <>
              {beyond === null ? (
                <p
                  id={`${testId}.question`}
                  className="min-w-0 flex-1 text-balance text-body font-semibold text-text"
                >
                  {ta('approvals.step.question')}
                </p>
              ) : (
                <p
                  id={`${testId}.question`}
                  className="min-w-0 flex-1 text-balance text-small text-text-muted"
                  data-testid={`${testId}.beyondLimit`}
                >
                  {ta('approvals.step.beyondLimit', { amount: formatMoney(beyond) })}
                </p>
              )}
              <Button
                label={ta('approvals.action.reject')}
                onClick={() => act('rejectRequest', 'approvals.done.rejected')}
                aria-describedby={`${testId}.question`}
                disabled={runner.busy}
                className="min-w-24"
                data-testid={`${testId}.reject`}
              />
              <Button
                label={ta('approvals.action.approve')}
                variant="primary"
                onClick={() => act('approveRequest', 'approvals.done.approved')}
                aria-describedby={`${testId}.question`}
                disabled={beyond !== null}
                busy={runner.busy}
                className="min-w-24"
                data-testid={`${testId}.approve`}
              />
            </>
          ) : (
            <>
              {withdraws ? (
                <Button
                  label={ta('approvals.action.withdraw')}
                  variant="dangerText"
                  className="-ml-2 mr-auto"
                  onClick={() => setConfirmWithdraw(true)}
                  disabled={runner.busy}
                  data-testid={`${testId}.withdraw`}
                />
              ) : null}
              <Button label={t('core.action.close')} onClick={onClose} />
            </>
          )
        }
      >
        {/* What it is and how much, with where it comes from under the amount; then why, and who
            asked when: the same order as the phone's step. */}
        <div className="rounded-sm bg-surface-alt p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 break-words text-small text-text-muted">{description.title}</p>
            <ApprovalStatusChip status={request.status} />
          </div>
          {description.amount === null ? null : (
            <p className="tabular text-title font-bold text-text" data-testid={`${testId}.amount`}>
              {description.amount}
            </p>
          )}
          {description.notes.map((line) => (
            <p key={line} className="mt-1 text-small text-text-muted">
              {line}
            </p>
          ))}
        </div>
        <div className="mt-4 flex flex-col gap-1">
          <p className="text-small text-text-muted">{ta('approvals.step.reason')}</p>
          <p className="break-words text-body text-text" data-testid={`${testId}.reason`}>
            {request.reason}
          </p>
          <p className="text-small text-text-muted">
            {ta('approvals.step.askedBy', {
              name: request.requestedByName ?? '–',
              time: askedAt ?? formatDayTime(request.requestedAt),
            })}
          </p>
        </div>
        {decides ? (
          <TextField
            className="mt-4"
            label={ta('approvals.step.note')}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            data-testid={`${testId}.note`}
          />
        ) : null}
      </Dialog>
      <ConfirmDialog
        open={confirmWithdraw}
        title={withdrawCopy.title}
        message={withdrawCopy.message}
        confirmLabel={withdrawCopy.confirm}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setConfirmWithdraw(false);
          act('withdrawRequest', 'approvals.done.withdrawn');
        }}
        onCancel={() => setConfirmWithdraw(false)}
        testId={`${testId}.withdrawConfirm`}
      />
    </>
  );
}
