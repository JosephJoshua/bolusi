// One order beside the orders list, as its shared description says it (order-page.ts), and the
// dialogs its moves open. A draft is finished and placed from here; a placed order is received and
// sent to the supplier; either can be cancelled. Live like the phone's: a sync redraws it.
import { t } from '@bolusi/i18n';
import { ConfirmDialog } from '@bolusi/ui-web';
import { useState } from 'react';

import { useInventoryRuntime } from '../../inventory/runtime.js';
import { RecordPane } from '../../screen-kit/desktop/record-view.js';
import type { BillDraft } from '../bills/bill-form.js';
import { billDraftForOrder } from '../bills/open-bill.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { orderCancelText, type OrderMove } from '../order-page.js';
import { overReturnFor } from '../over-orders.js';
import type { OrderDetailRow, ReceiptCostRow, ReceiptRow } from '../queries.js';
import type { ReturnDraft } from '../returns/return-form.js';
import { usePurchasingRuntime } from '../runtime.js';
import { useOrderPage } from '../use-order-page.js';
import { BillDialog } from './bills.js';
import { PriceDialog } from './costs.js';
import { OrderDialog, ReceiveDialog, VoidReceiptDialog } from './dialogs.js';
import { ReturnDialog } from './returns.js';
import { sendToSupplier } from './send-message.js';

export interface OrderPaneProps {
  readonly orderId: string;
  readonly onClose: () => void;
  /** One of the order's bills, opened in the Tagihan list. */
  readonly onOpenBill: (billId: string) => void;
  /** What the list's last task did ("Pesanan dipesan."), shown until dismissed. */
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
  /** Opens on Terima barang: the order was just read from a nota, whose goods are here. */
  readonly receiving?: boolean | undefined;
  /** It was placed a moment ago, so telling the supplier leads. */
  readonly justPlaced?: boolean | undefined;
}

type Task =
  | { readonly kind: 'none' | 'edit' | 'receive' | 'cancel' }
  | { readonly kind: 'bill'; readonly start: BillDraft }
  | { readonly kind: 'price'; readonly line: ReceiptCostRow }
  | { readonly kind: 'voidReceipt'; readonly receipts: readonly ReceiptRow[] }
  | { readonly kind: 'return'; readonly draft: ReturnDraft };

export function OrderPane({
  orderId,
  onClose,
  onOpenBill,
  notice,
  onClearNotice,
  receiving = false,
  justPlaced = false,
}: OrderPaneProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const inventory = useInventoryRuntime();
  const { query, order, page, runner, retry, shown, say, place, send, cancel } = useOrderPage({
    orderId,
    justPlaced,
    oneButton: false,
    sendToSupplier,
    notice,
    onClearNotice,
  });
  const [task, setTask] = useState<Task>({ kind: receiving ? 'receive' : 'none' });
  const testId = 'purchasing.desk.order';

  const move = (row: OrderDetailRow, to: OrderMove): void => {
    // Sending says nothing new, so what the pane says stays and the button does not jump.
    if (to.kind === 'send') return send(row);
    if (to.kind === 'openBill') return onOpenBill(to.billId);
    say(null);
    switch (to.kind) {
      case 'place':
        return place(row);
      case 'newBill':
        return void billDraftForOrder(runtime, row).then((start) =>
          setTask({ kind: 'bill', start }),
        );
      // What came in over the order, on a return to the supplier for the owner to say why.
      case 'returnOver':
        return void overReturnFor(inventory, row).then((draft) =>
          setTask({ kind: 'return', draft }),
        );
      default:
        return setTask(to);
    }
  };

  return (
    <RecordPane
      title={tp('purchasing.list.title')}
      query={query}
      page={page}
      onRetry={retry}
      onMove={(to) => move(order!, to)}
      onClose={onClose}
      closeLabel={tp('purchasing.desk.close')}
      runner={runner}
      notice={
        shown === null
          ? null
          : {
              text: tp(shown),
              tone: shown === 'purchasing.desk.copyFailed' ? 'danger' : 'success',
            }
      }
      onClearNotice={() => say(null)}
      testId={testId}
    >
      {order === undefined ? null : renderTask(order)}
    </RecordPane>
  );

  function renderTask(row: OrderDetailRow): React.JSX.Element | null {
    const close = (): void => setTask({ kind: 'none' });
    /** The dialog closes, and the pane says what it did. */
    const finish = (key: PurchasingKey): void => {
      close();
      say(key);
    };
    switch (task.kind) {
      case 'price':
        return (
          <PriceDialog
            line={task.line}
            onClose={close}
            onDone={() => finish('purchasing.done.priced')}
          />
        );
      case 'voidReceipt':
        return (
          <VoidReceiptDialog
            order={row}
            receipts={task.receipts}
            onClose={close}
            onDone={() => finish('purchasing.done.receiptVoided')}
          />
        );
      case 'return':
        return (
          <ReturnDialog
            initial={task.draft}
            onClose={close}
            onDone={() => finish('purchasing.return.done.sent')}
          />
        );
      case 'none':
        return null;
      case 'edit':
        return (
          <OrderDialog
            order={row}
            onClose={close}
            onDone={(_, placed) =>
              finish(placed ? 'purchasing.done.placed' : 'purchasing.done.drafted')
            }
          />
        );
      case 'bill':
        return (
          <BillDialog
            start={task.start}
            onClose={close}
            onDone={() => finish('purchasing.done.billRecorded')}
            onOpenBill={onOpenBill}
          />
        );
      case 'receive':
        return (
          <ReceiveDialog
            order={row}
            onClose={close}
            onDone={() => finish('purchasing.done.received')}
          />
        );
      case 'cancel': {
        const text = orderCancelText(row);
        return (
          <ConfirmDialog
            open
            title={text.title}
            message={text.message}
            confirmLabel={text.confirm}
            cancelLabel={t('core.action.back')}
            closeLabel={t('core.action.close')}
            destructive
            onConfirm={() => {
              close();
              cancel(row);
            }}
            onCancel={close}
            testId={`${testId}.cancelConfirm`}
          />
        );
      }
    }
  }
}
