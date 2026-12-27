// A cancel or a return asked of an owner or Manajer and still waiting, or turned down: a banner
// over the dialog or the sale. A return's asker takes it back from under the words.
import { Clock } from 'lucide-react';
import { t } from '@bolusi/i18n';
import { Banner, Button, ConfirmDialog } from '@bolusi/ui-web';

import { ta } from '../../approvals/i18n.js';
import { ActionError } from '../../screen-kit/desktop/index.js';
import { tsales } from '../i18n.js';
import type { PaymentCancelAsks } from '../payment-cancel-ask.js';
import type { SaleCancel } from '../sale-cancel.js';
import type { SaleReturn } from '../sale-return.js';

function AskWaiting({
  message,
  onWithdraw,
  testId,
}: {
  readonly message: string;
  /** Takes back this person's waiting ask, under the words. */
  readonly onWithdraw: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <div data-testid={testId}>
      <Banner
        tone="warning"
        icon={Clock}
        message={message}
        footer={
          onWithdraw === undefined ? undefined : (
            <Button
              label={ta('approvals.action.withdraw')}
              variant="dangerText"
              size="sm"
              edge="start"
              onClick={onWithdraw}
              data-testid={`${testId}.withdraw`}
            />
          )
        }
      />
    </div>
  );
}

function AskStatus({
  status,
  note,
  copy,
  onWithdraw,
  testId,
}: {
  readonly status: string;
  readonly note: string | null;
  readonly copy: {
    readonly waiting: string;
    readonly answerFirst: string;
    readonly rejected: (note: string) => string;
    readonly rejectedNoNote: string;
  };
  /** Takes back this person's waiting ask, under the words. */
  readonly onWithdraw?: (() => void) | undefined;
  readonly testId: string;
}): React.JSX.Element | null {
  if (status === 'waiting') {
    return <AskWaiting message={copy.waiting} onWithdraw={onWithdraw} testId={testId} />;
  }
  if (status === 'answerFirst') {
    return (
      <div data-testid={testId}>
        <Banner tone="warning" icon={Clock} message={copy.answerFirst} />
      </div>
    );
  }
  if (status !== 'rejected') return null;
  return (
    <div data-testid={testId}>
      <Banner tone="warning" message={note === null ? copy.rejectedNoNote : copy.rejected(note)} />
    </div>
  );
}

export function CancelStatus({
  cancel,
  testId,
}: {
  readonly cancel: SaleCancel;
  readonly testId: string;
}): React.JSX.Element | null {
  return (
    <>
      <WithdrawConfirm withdraw={cancel.withdraw} testId={testId} />
      <AskStatus
        status={cancel.status}
        note={cancel.note}
        copy={{
          waiting: tsales('sales.cancel.waiting'),
          answerFirst: tsales('sales.cancel.answerFirst'),
          rejected: (note) => tsales('sales.cancel.rejected', { note }),
          rejectedNoNote: tsales('sales.cancel.rejectedNoNote'),
        }}
        onWithdraw={cancel.askWithdraw}
        testId={testId}
      />
    </>
  );
}

/** Taking back a waiting ask: its error and its confirm. */
function WithdrawConfirm({
  withdraw,
  testId,
}: {
  readonly withdraw: SaleCancel['withdraw'];
  readonly testId: string;
}): React.JSX.Element {
  return (
    <>
      <ActionError errorCode={withdraw.runner.errorCode} onDismiss={withdraw.runner.clearError} />
      <ConfirmDialog
        open={withdraw.confirming !== null}
        title={withdraw.copy.title}
        message={withdraw.copy.message}
        confirmLabel={withdraw.copy.confirm}
        cancelLabel={t('core.action.back')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={withdraw.confirm}
        onCancel={withdraw.cancel}
        testId={`${testId}.withdrawConfirm`}
      />
    </>
  );
}

export function ReturnStatus({
  sale,
  testId,
}: {
  readonly sale: SaleReturn;
  readonly testId: string;
}): React.JSX.Element | null {
  return (
    <>
      <WithdrawConfirm withdraw={sale.withdraw} testId={testId} />
      <AskStatus
        status={sale.status}
        note={sale.note}
        copy={{
          waiting: tsales('sales.return.waiting'),
          answerFirst: tsales('sales.return.answerFirst'),
          rejected: (note) => tsales('sales.return.rejected', { note }),
          rejectedNoNote: tsales('sales.return.rejectedNoNote'),
        }}
        onWithdraw={sale.askWithdraw}
        testId={testId}
      />
    </>
  );
}

/** Each cancel of one of the sale's payments still waiting for an answer. */
export function PaymentCancelStatus({
  asks,
  testId,
}: {
  readonly asks: PaymentCancelAsks;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <>
      <WithdrawConfirm withdraw={asks.withdraw} testId={testId} />
      {asks.waiting.map((ask, index) => (
        <AskWaiting
          key={ask.id}
          message={ask.message}
          onWithdraw={ask.onWithdraw}
          testId={`${testId}.${String(index)}`}
        />
      ))}
    </>
  );
}
