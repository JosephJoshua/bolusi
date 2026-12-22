/**
 * BillDetail — one supplier bill, as its shared description says it (bills/bill-page.ts). It is
 * paid, corrected or voided from here, and a payment made by mistake is cancelled here.
 *
 * VoidBillStep — void a bill entered by mistake, with the reason. It stays in the history.
 */
import { formatMoney, t } from '@bolusi/i18n';
import {
  AppShell,
  Banner,
  Button,
  color,
  EmptyState,
  space,
  Text,
  TextInput,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { RecordView } from '../../screen-kit/screens/record-view.js';
import { useVoidBill } from '../actions.js';
import { MAX_PURCHASING_NOTE, PURCHASING_PERMISSION } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { billPage, type BillMove } from '../bills/bill-page.js';
import type { BillDetailRow } from '../bills/queries.js';
import { dayStart } from '../../money/kas.js';
import type { PaymentRow } from '../payments/queries.js';
import { usePurchasingQuery, usePurchasingRuntime } from '../runtime.js';

export interface BillDetailProps {
  readonly billId: string;
  readonly chrome: ScreenChrome;
  readonly onBack: () => void;
  readonly onEdit: (bill: BillDetailRow) => void;
  readonly onVoid: (bill: BillDetailRow) => void;
  readonly onPay: (bill: BillDetailRow) => void;
  readonly onVoidPayment: (bill: BillDetailRow, payment: PaymentRow) => void;
  readonly notice: PurchasingKey | null;
  readonly onClearNotice: () => void;
  readonly hideBack?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function BillDetail({
  billId,
  chrome,
  onBack,
  onEdit,
  onVoid,
  onPay,
  onVoidPayment,
  notice,
  onClearNotice,
  hideBack = false,
  testID = 'purchasing.bill',
}: BillDetailProps): React.JSX.Element {
  const runtime = usePurchasingRuntime();
  const pays = runtime.hasPermission(PURCHASING_PERMISSION.paySuppliers);
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = usePurchasingQuery(
    async (rt) => (await rt.query('getBill', { billId })).rows[0],
    `bill:${billId}:${String(reloadNonce)}`,
  );
  const bill = query.status === 'ready' ? query.data : undefined;
  const page =
    bill === undefined ? undefined : billPage(bill, { pays, today: dayStart(Date.now()) });
  const move = (row: BillDetailRow, to: BillMove): void => {
    switch (to.kind) {
      case 'pay':
        return onPay(row);
      case 'edit':
        return onEdit(row);
      case 'void':
        return onVoid(row);
      case 'voidPayment':
        return onVoidPayment(row, to.payment);
    }
  };

  return (
    <AppShell
      scrollable
      title={tp('purchasing.bill.tab')}
      titleVariant="detail"
      onBack={hideBack ? undefined : onBack}
      backLabel={t('core.action.back')}
      syncChip={chrome.syncChip}
      avatar={chrome.avatar}
      bottomAction={
        bill === undefined || page?.primary == null ? undefined : (
          <Button
            label={page.primary.label}
            onPress={() => move(bill, page.primary!.move)}
            testID={`${testID}.${page.primary.id}`}
          />
        )
      }
      pageBanner={
        page?.warning == null ? undefined : (
          <Banner variant="warning" message={page.warning} testID={`${testID}.check`} />
        )
      }
      banner={
        notice === null ? undefined : (
          <Banner
            variant="info"
            message={tp(notice)}
            onPress={onClearNotice}
            testID={`${testID}.notice`}
          />
        )
      }
      testID={testID}
    >
      <QueryView
        query={query}
        onBack={onBack}
        onRetry={() => setReloadNonce((n) => n + 1)}
        testID={testID}
      >
        {(row) =>
          row === undefined || page === undefined ? (
            <EmptyState title={t('core.errors.ENTITY_NOT_FOUND')} testID={`${testID}.missing`} />
          ) : (
            <RecordView page={page} onMove={(to) => move(row, to)} testID={testID} />
          )
        }
      </QueryView>
    </AppShell>
  );
}

export interface VoidBillStepProps {
  readonly chrome: ScreenChrome;
  readonly bill: BillDetailRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly testID?: string | undefined;
}

export function VoidBillStep({
  chrome,
  bill,
  onDone,
  onCancel,
  testID = 'purchasing.voidBill',
}: VoidBillStepProps): React.JSX.Element {
  const { runner, reason, setReason, save } = useVoidBill(bill, onDone);
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.bill.voidTitle')}
      onBack={onCancel}
      primaryLabel={tp('purchasing.bill.voidConfirm')}
      primaryVariant="destructive"
      onPrimary={save}
      primaryDisabled={reason.trim() === ''}
      primaryHint={tp('purchasing.bill.voidReasonFirst')}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      <Text style={styles.value}>
        {bill.billNumber} · {bill.supplierName}
      </Text>
      <Text style={styles.meta}>{formatMoney(bill.total)}</Text>
      <Text style={[styles.meta, styles.voidHint]}>{tp('purchasing.bill.voidHint')}</Text>
      <View style={styles.reason}>
        <TextInput
          label={tp('purchasing.bill.voidReason')}
          value={reason}
          onChangeText={setReason}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  value: { ...type.bodyBold, color: color.text },
  voidHint: { marginTop: space.md },
  reason: { marginTop: space.lg },
});
