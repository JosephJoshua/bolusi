// One Kiriman beside the list (transfers/transfer-page.ts says what it shows and offers), with the
// dialogs its moves open.
import { t } from '@bolusi/i18n';
import { ConfirmDialog } from '@bolusi/ui-web';
import { useState } from 'react';

import { RecordPane } from '../../screen-kit/desktop/record-view.js';
import type { DocumentPrinter } from '../../screen-kit/index.js';
import { ti, type InventoryKey } from '../i18n.js';
import { damageLines } from '../transfers/damage-view.js';
import type { TransferDamageRow, TransferDetailRow } from '../transfers/queries.js';
import type { TransferMove } from '../transfers/transfer-page.js';
import { useTransferPage } from '../transfers/use-transfer-page.js';
import { DamagePhotoViewer, DecideBrokenDialog } from './DecideBroken.js';
import { LinePriceDialog } from './ShippingPrices.js';
import { TrackingDialog } from './TrackingDialog.js';
import { ReceiveTransferDialog, SettleDialog, VoidArrivalDialog } from './transfer-dialogs.js';

export interface TransferPaneProps {
  readonly transferId: string;
  readonly onClose: () => void;
  /** What the list's last task did ("Barang dikirim."), shown until dismissed. */
  readonly notice: InventoryKey | null;
  readonly onClearNotice: () => void;
  readonly printer: DocumentPrinter | null;
}

/** The moves that open a dialog. */
type TransferTask = Exclude<TransferMove, { readonly kind: 'packingList' }>;

const TEST_ID = 'inventory.desk.transfer';

export function TransferPane({
  transferId,
  onClose,
  notice,
  onClearNotice,
  printer,
}: TransferPaneProps): React.JSX.Element {
  const { query, transfer, page, runner, reload, shown, say, printPackingList, cancel, withdraw } =
    useTransferPage({ transferId, notice, onClearNotice, printer });
  const [task, setTask] = useState<TransferTask | null>(null);
  const close = (): void => setTask(null);
  return (
    <RecordPane
      title={ti('inventory.transfer.section')}
      query={query}
      page={page}
      onRetry={reload}
      onMove={(move) => {
        if (move.kind === 'packingList') {
          if (transfer !== undefined) printPackingList(transfer);
          return;
        }
        say(null);
        setTask(move);
      }}
      onClose={onClose}
      closeLabel={ti('inventory.transfer.desk.close')}
      runner={runner}
      notice={shown}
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
          onWithdraw={(damage) => {
            close();
            withdraw(transfer, damage);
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
  onWithdraw,
  onDone,
}: {
  readonly task: TransferTask;
  readonly transfer: TransferDetailRow;
  readonly onClose: () => void;
  readonly onCancelTransfer: () => void;
  readonly onWithdraw: (damage: TransferDamageRow) => void;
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
      return <ReceiveTransferDialog transfer={transfer} onClose={onClose} onDone={onDone} />;
    case 'decide':
      return <DecideBrokenDialog transfer={transfer} onClose={onClose} onDone={onDone} />;
    case 'damagePhoto':
      return (
        <DamagePhotoViewer photo={task.photo} about={transfer.transferNumber} onClose={onClose} />
      );
    case 'withdrawDamage':
      return (
        <ConfirmDialog
          open
          title={ti('inventory.transfer.broken.withdrawTitle')}
          message={ti('inventory.transfer.broken.withdrawMessage', {
            lines: damageLines(task.damage),
          })}
          confirmLabel={ti('inventory.transfer.broken.withdraw')}
          cancelLabel={t('core.action.back')}
          closeLabel={t('core.action.close')}
          destructive
          onConfirm={() => onWithdraw(task.damage)}
          onCancel={onClose}
          testId={`${TEST_ID}.withdrawConfirm`}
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
          message={ti(
            transfer.place === 'rusak'
              ? 'inventory.transfer.rusak.cancel'
              : 'inventory.transfer.cancel.message',
          )}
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
