/**
 * OrderDetail — one order, as its shared description says it (order-page.ts). A draft is finished
 * and placed from here; a placed order is received and sent to the supplier on WhatsApp; either can
 * be cancelled. What arrived stays in stock whatever happens next.
 *
 * VoidReceiptStep — void a delivery recorded by mistake, with the reason. It stays in the history.
 */
import { t } from '@bolusi/i18n';
import { Banner, color, ConfirmSheet, space, Text, TextInput, type } from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { RecordScreen } from '../../screen-kit/screens/record-view.js';
import { FlowScreen, MoreSheet, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useVoidReceipt } from '../actions.js';
import { MAX_PURCHASING_NOTE } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { receiptChoiceLabel, receiptItemsLine } from '../order-form.js';
import { orderCancelText, type OrderMove } from '../order-page.js';
import type { OrderDetailRow, ReceiptCostRow, ReceiptRow } from '../queries.js';
import { useOrderPage } from '../use-order-page.js';
import { sendToSupplier } from './send-message.js';

export interface OrderDetailProps {
  readonly orderId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onEdit: (order: OrderDetailRow) => void;
  readonly onReceive: (order: OrderDetailRow) => void;
  /** Record the supplier's bill for this order (owners only see it). */
  readonly onNewBill: (order: OrderDetailRow) => void;
  readonly onOpenBill: (billId: string) => void;
  /** Fill in or fix a delivered part's buy price (for those who may see buy prices). */
  readonly onPrice: (line: ReceiptCostRow) => void;
  /** Send back to the supplier what came in over the order. */
  readonly onReturnOver: (order: OrderDetailRow) => void;
  /** Void the newest delivery that still stands, recorded by mistake (owners). */
  readonly onVoidReceipt: (order: OrderDetailRow, receipt: ReceiptRow) => void;
  /** What the last step did ("Pesanan dipesan."), shown until dismissed. */
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
  /** Placed just now from the order form: sending it to the supplier is the next step. */
  readonly justPlaced?: boolean | undefined;
  /** Beside the list on a wide screen: the list is in view, so there is no back arrow. */
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function OrderDetail({
  orderId,
  chrome,
  onBack,
  onEdit,
  onReceive,
  onNewBill,
  onOpenBill,
  onPrice,
  onReturnOver,
  onVoidReceipt,
  notice,
  onClearNotice,
  justPlaced = false,
  hideBack = false,
  testID = 'purchasing.order',
}: OrderDetailProps): React.JSX.Element {
  const { query, order, page, runner, retry, shown, say, place, send, cancel } = useOrderPage({
    orderId,
    justPlaced,
    oneButton: true,
    sendToSupplier,
    notice,
    onClearNotice,
  });
  const [confirmCancel, setConfirmCancel] = useState(false);
  // Which delivery to void, when more than one stands.
  const [voidChoice, setVoidChoice] = useState<readonly ReceiptRow[] | null>(null);

  const move = (row: OrderDetailRow, to: OrderMove): void => {
    switch (to.kind) {
      case 'place':
        return place(row);
      case 'send':
        return send(row);
      case 'edit':
        return onEdit(row);
      case 'receive':
        return onReceive(row);
      case 'cancel':
        return setConfirmCancel(true);
      case 'newBill':
        return onNewBill(row);
      case 'openBill':
        return onOpenBill(to.billId);
      case 'price':
        return onPrice(to.line);
      case 'returnOver':
        return onReturnOver(row);
      case 'voidReceipt':
        return to.receipts.length === 1
          ? onVoidReceipt(row, to.receipts[0]!)
          : setVoidChoice(to.receipts);
    }
  };

  const closing = order === undefined ? null : orderCancelText(order);
  return (
    <RecordScreen
      title={tp('purchasing.order.title')}
      chrome={chrome}
      query={query}
      page={page}
      onRetry={retry}
      onMove={(to) => move(order!, to)}
      onBack={onBack}
      hideBack={hideBack}
      runner={runner}
      notice={shown === null ? null : tp(shown)}
      onClearNotice={() => say(null)}
      overlay={
        order === undefined || closing === null ? undefined : voidChoice !== null ? (
          <MoreSheet
            title={tp('purchasing.receiptVoid.pick')}
            moves={voidChoice.map((receipt) => ({
              key: receipt.id,
              label: receiptChoiceLabel(receipt),
              icon: 'unpacked',
              detail: receiptItemsLine(receipt),
              onPress: () => onVoidReceipt(order, receipt),
            }))}
            onClose={() => setVoidChoice(null)}
            testID={`${testID}.voidChoice`}
          />
        ) : confirmCancel ? (
          <ConfirmSheet
            title={closing.title}
            message={closing.message}
            confirmLabel={closing.confirm}
            tone="destructive"
            onConfirm={() => {
              setConfirmCancel(false);
              cancel(order);
            }}
            cancelLabel={t('core.action.back')}
            onCancel={() => setConfirmCancel(false)}
            testID={`${testID}.cancelConfirm`}
          />
        ) : undefined
      }
      testID={testID}
    />
  );
}

export interface VoidReceiptStepProps {
  readonly chrome: ScreenChrome;
  readonly order: OrderDetailRow;
  readonly receipt: ReceiptRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

/** Batalkan penerimaan: a delivery recorded by mistake, with why. It stays in the history. */
export function VoidReceiptStep({
  chrome,
  order,
  receipt,
  onDone,
  onCancel,
  testID = 'purchasing.voidReceipt',
}: VoidReceiptStepProps): React.JSX.Element {
  const form = useVoidReceipt(order, receipt, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.receiptVoid.title')}
      dirty={form.reason.trim() !== ''}
      onBack={onCancel}
      // A delivery that cannot be voided says why and what to do: there is nothing to press.
      {...(form.blocked
        ? {}
        : {
            primaryLabel: tp('purchasing.receiptVoid.confirm'),
            primaryVariant: 'destructive' as const,
            onPrimary: form.save,
            primaryDisabled: !form.ready,
            primaryHint: tp('purchasing.bill.voidReasonFirst'),
          })}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {/* When it came leads, whole on its line; the order and what came sit muted under it. */}
      <Text style={styles.stepValue} testID={`${testID}.reference`}>
        {form.when}
      </Text>
      <Text style={styles.meta}>{order.orderNumber}</Text>
      <Text style={styles.meta}>{form.summary}</Text>
      {form.blocked ? (
        <View style={styles.stepReason}>
          <Banner variant="warning" message={form.consequence} testID={`${testID}.blocked`} />
        </View>
      ) : (
        <>
          <Text style={[styles.meta, styles.stepHint]}>{form.consequence}</Text>
          <View style={styles.stepReason}>
            <TextInput
              label={tp('purchasing.bill.voidReason')}
              value={form.reason}
              onChangeText={form.setReason}
              multiline
              maxLength={MAX_PURCHASING_NOTE}
              testID={`${testID}.reason`}
            />
          </View>
        </>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  stepValue: { ...type.bodyBold, color: color.text },
  stepHint: { marginTop: space.md },
  stepReason: { marginTop: space.lg },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
});
