// One Kiriman beside the list (transfers/transfer-page.ts says what it shows and offers), with the
// dialogs its moves open.
import { t } from '@bolusi/i18n';
import { ConfirmDialog } from '@bolusi/ui-web';
import { useState } from 'react';

import { RecordPane } from '../../screen-kit/desktop/record-view.js';
import { ti, type InventoryKey } from '../i18n.js';
import type { TransferDetailRow } from '../transfers/queries.js';
import type { TransferMove } from '../transfers/transfer-page.js';
import { useTransferPage } from '../transfers/use-transfer-page.js';
import { LinePriceDialog } from './ShippingPrices.js';
import { TrackingDialog } from './TrackingDialog.js';
import { ReceiveTransferDialog, SettleDialog, VoidArrivalDialog } from './transfer-dialogs.js';

export interface TransferPaneProps {
  readonly transferId: string;
  readonly onClose: () => void;
  /** What the list's last task did ("Barang dikirim."), shown until dismissed. */
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
}

const TEST_ID = 'inventory.desk.transfer';

export function TransferPane({
  transferId,
  onClose,
  notice,
  onClearNotice,
}: TransferPaneProps): React.JSX.Element {
  const { query, transfer, page, runner, reload, shown, say, cancel } = useTransferPage({
    transferId,
    notice,
    onClearNotice,
  });
  const [task, setTask] = useState<TransferMove | null>(null);
  const close = (): void => setTask(null);
  return (
    <RecordPane
      title={ti('inventory.transfer.section')}
      query={query}
      page={page}
      onRetry={reload}
      onMove={(move) => {
        say(null);
        setTask(move);
      }}
      onClose={onClose}
      closeLabel={ti('inventory.transfer.desk.close')}
      runner={runner}
      notice={shown === null ? null : { text: ti(shown), tone: 'success' }}
      onClearNotice={() => say(null)}
      testId={TEST_ID}
    >
      {transfer === undefined || task === null ? null : (
        <TaskDialogFor
          task={task}
          transfer={transfer}
          onClose={close}
          onCancelTransfer={() => {
            close();
            cancel(transfer);
          }}
          onDone={(key) => {
            close();
            // What was noted on it is read anew; the parts and its history are live.
            if (task.kind === 'track' || task.kind === 'price') reload();
            say(key);
          }}
        />
      )}
    </RecordPane>
  );
}

function TaskDialogFor({
  task,
  transfer,
  onClose,
  onCancelTransfer,
  onDone,
}: {
  readonly task: TransferMove;
  readonly transfer: TransferDetailRow;
  readonly onClose: () => void;
  readonly onCancelTransfer: () => void;
  readonly onDone: (said: InventoryKey) => void;
}): React.JSX.Element {
  switch (task.kind) {
    case 'track':
      return (
        <TrackingDialog
          transfer={transfer}
          onClose={onClose}
          onDone={() => onDone('inventory.tracking.saved')}
        />
      );
    case 'price':
      return (
        <LinePriceDialog
          transferId={transfer.id}
          row={task.price}
          onClose={onClose}
          onDone={() => onDone('inventory.shippingPrice.saved')}
        />
      );
    case 'receive':
      return (
        <ReceiveTransferDialog
          transfer={transfer}
          onClose={onClose}
          onDone={() => onDone('inventory.transfer.done.received')}
        />
      );
    case 'voidArrival':
      return (
        <VoidArrivalDialog
          transfer={transfer}
          arrival={task.arrival}
          onClose={onClose}
          onDone={() => onDone('inventory.transfer.done.arrivalVoided')}
        />
      );
    case 'settle':
      return (
        <SettleDialog
          transfer={transfer}
          onClose={onClose}
          onDone={() => onDone('inventory.transfer.done.settled')}
        />
      );
    case 'cancel':
      return (
        <ConfirmDialog
          open
          title={ti('inventory.transfer.cancel.title')}
          message={ti('inventory.transfer.cancel.message')}
          confirmLabel={ti('inventory.transfer.action.cancel')}
          cancelLabel={t('core.action.back')}
          closeLabel={t('core.action.close')}
          destructive
          onConfirm={onCancelTransfer}
          onCancel={onClose}
          testId={`${TEST_ID}.cancelConfirm`}
        />
      );
  }
}
