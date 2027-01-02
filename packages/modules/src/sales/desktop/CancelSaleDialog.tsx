// "Batalkan penjualan" on the PC, from a sale in Riwayat penjualan: why, then the sale taken back
// at once (an owner, or a Manajer within their limit) or asked of one of them. The rules live in
// `useSaleCancel`; this only draws them.
import { t } from '@bolusi/i18n';
import { Button, Dialog, TextField } from '@bolusi/ui-web';

import { ActionError } from '../../screen-kit/desktop/index.js';
import { useToastScope } from '../../screen-kit/index.js';
import { tsales } from '../i18n.js';
import type { SaleCancel } from '../sale-cancel.js';
import { CancelStatus } from './CancelStatus.js';
import { BackByList } from './ReturnSaleDialog.js';

export function CancelSaleDialog({
  cancel,
  onClose,
  testId,
}: {
  readonly cancel: SaleCancel;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const own = cancel.status === 'own';
  const waiting = cancel.status === 'waiting';
  // Another's ask is this person's to answer first: no step to press meanwhile.
  const held = waiting || cancel.status === 'answerFirst';
  // A dialog over the sale is a step of its own: the sale's note goes when it opens.
  useToastScope(`dialog:${testId}`, { over: true });
  return (
    <Dialog
      open
      onRequestClose={onClose}
      title={tsales('sales.cancel.title')}
      closeLabel={t('core.action.close')}
      size="sm"
      banner={
        <ActionError errorCode={cancel.runner.errorCode} onDismiss={cancel.runner.clearError} />
      }
      note={held || cancel.reason.trim() !== '' ? null : tsales('sales.cancel.reasonHint')}
      footer={
        <>
          <Button
            // Only looking at a request someone else decides: closing, not leaving a task.
            label={waiting ? t('core.action.close') : t('core.action.back')}
            variant="secondary"
            onClick={onClose}
            data-testid={`${testId}.close`}
          />
          {/* The dialog is the confirm: one red press, as with a servisan's cancel. While an
              owner or Manajer is asked, nothing more is pressed here. */}
          {held ? null : (
            <Button
              label={own ? tsales('sales.cancel.action') : tsales('sales.cancel.ask')}
              variant={own ? 'danger' : 'primary'}
              disabled={cancel.reason.trim() === ''}
              busy={cancel.runner.busy}
              onClick={() => cancel.run(onClose)}
              data-testid={`${testId}.primary`}
            />
          )}
        </>
      }
      testId={testId}
    >
      <div className="flex flex-col gap-3">
        <CancelStatus cancel={cancel} testId={`${testId}.status`} />
        {cancel.what === null ? null : (
          <p
            className="whitespace-pre-line text-body font-semibold text-text"
            data-testid={`${testId}.what`}
          >
            {cancel.what}
          </p>
        )}
        <p className="text-body text-text-muted">{cancel.hint}</p>
        <BackByList lines={cancel.backBy} lead testId={`${testId}.backBy`} />
        <TextField
          label={tsales('sales.cancel.reason')}
          value={cancel.reason}
          onChange={(event) => cancel.setReason(event.target.value)}
          disabled={waiting}
          autoFocus
          data-testid={`${testId}.reason`}
        />
      </div>
    </Dialog>
  );
}
