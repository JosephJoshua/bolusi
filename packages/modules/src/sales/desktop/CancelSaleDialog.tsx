// "Batalkan penjualan" on the PC, from a sale in Riwayat penjualan: why, then the sale taken back
// (an owner, or a Manajer within their limit, after a confirm) or asked of one of them. The rules
// live in `useSaleCancel`; this only draws them.
import { t } from '@bolusi/i18n';
import { Button, ConfirmDialog, Dialog, TextField } from '@bolusi/ui-web';
import { useState } from 'react';

import { ActionError } from '../../screen-kit/desktop/index.js';
import { tsales } from '../i18n.js';
import type { SaleCancel } from '../sale-cancel.js';

export function CancelSaleDialog({
  cancel,
  saleNumber,
  onClose,
  testId,
}: {
  readonly cancel: SaleCancel;
  readonly saleNumber: string;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const own = cancel.status === 'own';
  const waiting = cancel.status === 'waiting';
  const line =
    cancel.status === 'waiting'
      ? tsales('sales.cancel.waiting')
      : cancel.status === 'rejected'
        ? cancel.note === null
          ? tsales('sales.cancel.rejectedNoNote')
          : tsales('sales.cancel.rejected', { note: cancel.note })
        : own
          ? null
          : tsales('sales.cancel.askHint');
  return (
    <>
      <Dialog
        open
        onRequestClose={onClose}
        title={tsales('sales.cancel.title')}
        closeLabel={t('core.action.close')}
        size="sm"
        banner={
          <ActionError errorCode={cancel.runner.errorCode} onDismiss={cancel.runner.clearError} />
        }
        footer={
          <>
            <Button
              label={t('core.action.close')}
              variant="secondary"
              onClick={onClose}
              data-testid={`${testId}.close`}
            />
            <Button
              label={own ? tsales('sales.cancel.action') : tsales('sales.cancel.ask')}
              variant={own ? 'danger' : 'primary'}
              disabled={cancel.reason.trim() === '' || waiting}
              busy={cancel.runner.busy}
              onClick={own ? () => setConfirming(true) : cancel.run}
              data-testid={`${testId}.primary`}
            />
          </>
        }
        testId={testId}
      >
        <div className="flex flex-col gap-3">
          <p className="text-body text-text-muted">{tsales('sales.cancel.hint')}</p>
          <TextField
            label={tsales('sales.cancel.reason')}
            value={cancel.reason}
            onChange={(event) => cancel.setReason(event.target.value)}
            disabled={waiting}
            autoFocus
            data-testid={`${testId}.reason`}
          />
          {line === null ? null : (
            <p
              className={
                cancel.status === 'rejected'
                  ? 'text-small font-semibold text-warning'
                  : 'text-small text-text-muted'
              }
              data-testid={`${testId}.status`}
            >
              {line}
            </p>
          )}
        </div>
      </Dialog>
      <ConfirmDialog
        open={confirming}
        title={tsales('sales.cancel.confirm', { number: saleNumber })}
        message={tsales('sales.cancel.confirmBody')}
        confirmLabel={tsales('sales.cancel.action')}
        cancelLabel={tsales('sales.discard.saleKeep')}
        closeLabel={t('core.action.close')}
        destructive
        onConfirm={() => {
          setConfirming(false);
          cancel.run();
        }}
        onCancel={() => setConfirming(false)}
        testId={`${testId}.confirm`}
      />
    </>
  );
}
