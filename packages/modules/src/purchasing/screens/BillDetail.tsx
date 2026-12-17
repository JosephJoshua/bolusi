/**
 * BillDetail — one supplier bill: whose nota it is, when it is due, each part at its price and
 * how it compares with its order, the total with the ongkir, and what is paid and left. It is
 * paid, corrected or voided from here, and a payment made by mistake is cancelled here.
 *
 * VoidBillStep — void a bill entered by mistake, with the reason. It stays in the history.
 */
import { formatDayInText, formatDayTimeInText, formatMoney, t } from '@bolusi/i18n';
import {
  AmountRow,
  AppShell,
  Banner,
  Button,
  Card,
  Chip,
  color,
  EmptyState,
  numeric,
  space,
  Text,
  TextButton,
  TextInput,
  type,
  RowDivider,
  Rows,
} from '@bolusi/ui';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  FlowScreen,
  QueryView,
  Section,
  type ScreenChrome,
} from '../../screen-kit/screens/views.js';
import { useVoidBill } from '../actions.js';
import { MAX_PURCHASING_NOTE, PURCHASING_PERMISSION } from '../constants.js';
import { tp, type PurchasingKey } from '../i18n.js';
import { billCheckKey, billLineHint, billLineText, dueText, notaText } from '../bills/bill-form.js';
import type { BillDetailRow } from '../bills/queries.js';
import { dayStart } from '../../money/kas.js';
import { billChip, paymentLine, wholeParts } from '../payments/pay-form.js';
import { paymentCancellable, type PaymentRow } from '../payments/queries.js';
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
        bill !== undefined && bill.status === 'open' && bill.balance > 0 && pays ? (
          <Button
            label={tp('purchasing.pay.action')}
            onPress={() => onPay(bill)}
            testID={`${testID}.pay`}
          />
        ) : undefined
      }
      pageBanner={
        bill === undefined ||
        bill.status !== 'open' ||
        billCheckKey(bill.lines) === null ? undefined : (
          <Banner
            variant="warning"
            message={tp(billCheckKey(bill.lines)!)}
            testID={`${testID}.check`}
          />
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
          row === undefined ? (
            <EmptyState title={t('core.errors.ENTITY_NOT_FOUND')} testID={`${testID}.missing`} />
          ) : (
            renderBill(row)
          )
        }
      </QueryView>
    </AppShell>
  );

  function renderBill(row: BillDetailRow): React.JSX.Element {
    const open = row.status === 'open';
    const settled = open && row.balance === 0;
    const parts = row.total - row.charges + row.discount;
    const adds = row.charges !== 0 || row.discount !== 0;
    const hints = row.lines.map(billLineHint);
    const chip = billChip(row, dayStart(Date.now()));
    return (
      <View testID={`${testID}.content`}>
        <Card testID={`${testID}.summary`}>
          <Text style={styles.supplier}>{row.supplierName}</Text>
          <View style={styles.chipLine}>
            <Chip
              label={tp(chip.key)}
              icon={chip.icon}
              tone={chip.tone}
              testID={`${testID}.${!open ? 'void' : settled ? 'settled' : 'status'}`}
            />
          </View>
          {/* What is still owed leads: the number the person opened the bill for. */}
          {/* A paid bill shows what it came to in the same place. */}
          {open ? (
            <Text style={styles.balance} testID={`${testID}.headBalance`}>
              {row.balance > 0
                ? tp('purchasing.bill.balanceDue', { amount: formatMoney(row.balance) })
                : tp('purchasing.bill.totalLine', { amount: formatMoney(row.total) })}
            </Text>
          ) : null}
          <Text style={styles.meta}>{wholeParts([row.billNumber, notaText(row)])}</Text>
          {/* The chip says when it is late; this says the day. */}
          {open ? (
            <Text style={styles.meta} testID={`${testID}.due`}>
              {dueText(row)}
            </Text>
          ) : null}
          {row.orderNumber === null ? null : (
            <Text style={styles.meta}>
              {tp('purchasing.bill.order', { number: row.orderNumber })}
            </Text>
          )}
          {row.note === null ? null : (
            <Text style={styles.note}>{tp('purchasing.bill.noteLine', { note: row.note })}</Text>
          )}
          {!open ? (
            <View style={styles.voided} testID={`${testID}.voided`}>
              {row.voidReason === null ? null : <Text style={styles.note}>{row.voidReason}</Text>}
              {row.voidedAt === null ? null : (
                <Text style={styles.meta}>
                  {row.voidedByName === null
                    ? tp('purchasing.bill.voided', { date: formatDayTimeInText(row.voidedAt) })
                    : tp('purchasing.bill.voidedBy', {
                        name: row.voidedByName,
                        date: formatDayTimeInText(row.voidedAt),
                      })}
                </Text>
              )}
            </View>
          ) : null}
        </Card>

        <Section
          title={tp('purchasing.bill.lines')}
          action={
            // A nota from before Bolusi is cancelled and entered again, never edited.
            open && !settled && !row.opening ? (
              <TextButton
                label={tp('purchasing.action.edit')}
                onPress={() => onEdit(row)}
                testID={`${testID}.edit`}
              />
            ) : undefined
          }
          testID={`${testID}.lines`}
        >
          <Rows>
            {row.lines.map((line, i) => (
              <View key={line.itemId} style={styles.line} testID={`${testID}.line.${line.itemId}`}>
                {/* The name takes the full width; the price and the line's amount share the line under it. */}
                <Text style={styles.lineName}>{line.name}</Text>
                <View style={styles.lineMoney}>
                  <Text style={styles.linePrice}>{billLineText(line)}</Text>
                  <Text style={styles.lineAmount}>{formatMoney(line.amount)}</Text>
                </View>
                {hints[i] === null ? null : (
                  <Text style={styles.lineHint} testID={`${testID}.line.${line.itemId}.hint`}>
                    {hints[i]}
                  </Text>
                )}
              </View>
            ))}
          </Rows>
          <View style={styles.totals}>
            {/* Parts' sum only when there is more than one part to add up. */}
            {!adds || row.lines.length < 2 ? null : (
              <AmountRow
                label={tp('purchasing.bill.subtotal')}
                value={parts}
                tone="muted"
                testID={`${testID}.parts`}
              />
            )}
            {row.charges === 0 ? null : (
              <AmountRow
                label={tp(
                  row.opening ? 'purchasing.bill.openingAmount' : 'purchasing.bill.charges',
                )}
                value={row.charges}
                tone="muted"
                testID={`${testID}.charges`}
              />
            )}
            {row.discount === 0 ? null : (
              <AmountRow
                label={tp('purchasing.bill.discount')}
                value={-row.discount}
                tone="muted"
                testID={`${testID}.discount`}
              />
            )}
            {adds ? <RowDivider /> : null}
            <AmountRow
              label={tp('purchasing.bill.total')}
              value={row.total}
              strong
              tone={open ? 'text' : 'struck'}
              testID={`${testID}.total`}
            />
            {open && row.paid > 0
              ? [
                  <AmountRow
                    key="paid"
                    label={tp('purchasing.bill.paid')}
                    value={row.paid}
                    tone="muted"
                    testID={`${testID}.paid`}
                  />,
                  <AmountRow
                    key="balance"
                    label={tp('purchasing.bill.balance')}
                    value={row.balance}
                    strong
                    testID={`${testID}.balance`}
                  />,
                ]
              : null}
          </View>
        </Section>

        {row.payments.length === 0 && row.fromCredit === 0 ? null : (
          <Section title={tp('purchasing.pay.payments')} testID={`${testID}.payments`}>
            <Rows>
              {row.payments.map((payment) => {
                const cancelled = payment.voidedAt !== null;
                return (
                  <View
                    key={payment.id}
                    style={styles.paymentRow}
                    testID={`${testID}.payment.${payment.id}`}
                  >
                    <View style={styles.lineText}>
                      <Text style={styles.lineName}>{paymentLine(payment)}</Text>
                      {cancelled ? (
                        <Text style={styles.linePrice}>
                          {tp('purchasing.pay.voided', { reason: payment.voidReason ?? '' })}
                        </Text>
                      ) : pays && open && paymentCancellable(payment) ? (
                        <View style={styles.paymentAction}>
                          <TextButton
                            label={tp('purchasing.pay.void')}
                            accessibilityLabel={tp('purchasing.pay.voidLabel', {
                              amount: formatMoney(payment.amount),
                              date: formatDayInText(payment.createdAt),
                            })}
                            tone="danger"
                            onPress={() => onVoidPayment(row, payment)}
                            testID={`${testID}.payment.${payment.id}.void`}
                          />
                        </View>
                      ) : null}
                    </View>
                    <Text style={[styles.lineAmount, cancelled ? styles.struck : null]}>
                      {formatMoney(payment.amount)}
                    </Text>
                  </View>
                );
              })}
              {row.fromCredit === 0 ? null : (
                <View style={styles.paymentRow} testID={`${testID}.fromCredit`}>
                  <Text style={[styles.lineName, styles.lineText]}>
                    {tp('purchasing.bill.fromCredit')}
                  </Text>
                  <Text style={styles.lineAmount}>{formatMoney(row.fromCredit)}</Text>
                </View>
              )}
            </Rows>
          </Section>
        )}
        {!open && row.payments.some((payment) => payment.voidedAt === null) ? (
          <Text style={styles.meta} testID={`${testID}.paidToCredit`}>
            {tp('purchasing.bill.paidToCredit')}
          </Text>
        ) : null}
        {open && row.supplierCredit > 0 ? (
          <Text style={styles.meta} testID={`${testID}.credit`}>
            {tp('purchasing.bill.credit', { amount: formatMoney(row.supplierCredit) })}
          </Text>
        ) : null}

        <Text style={styles.recorded}>
          {row.createdByName === null
            ? tp('purchasing.bill.recordedAt', { date: formatDayInText(row.createdAt) })
            : tp('purchasing.bill.recorded', {
                name: row.createdByName,
                date: formatDayInText(row.createdAt),
              })}
        </Text>

        {settled && !row.opening ? (
          // A paid bill is finished: correcting it waits down here, apart from the record.
          <View style={styles.voidAction}>
            <TextButton
              label={tp('purchasing.bill.editTitle')}
              onPress={() => onEdit(row)}
              testID={`${testID}.edit`}
            />
          </View>
        ) : null}
        {open ? (
          <View style={settled ? styles.secondAction : styles.voidAction}>
            <TextButton
              label={tp('purchasing.bill.voidAction')}
              tone="danger"
              onPress={() => onVoid(row)}
              testID={`${testID}.voidBill`}
            />
          </View>
        ) : null}
      </View>
    );
  }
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
  supplier: { ...type.heading, color: color.text },
  chipLine: { flexDirection: 'row', marginTop: space.sm },
  balance: { ...type.title, color: color.text, ...numeric, marginTop: space.md },
  voided: { marginTop: space.sm },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  value: { ...type.bodyBold, color: color.text },
  note: { ...type.body, color: color.text, marginTop: space.sm },
  line: { gap: space.xs, paddingVertical: space.sm },
  paymentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.md,
    paddingVertical: space.sm,
  },
  lineText: { flex: 1, gap: space.xs },
  lineName: { ...type.body, color: color.text },
  lineMoney: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    columnGap: space.md,
  },
  linePrice: { ...type.bodySm, color: color.textMuted, ...numeric },
  lineHint: { ...type.bodySm, color: color.warning },
  lineAmount: { ...type.body, color: color.text, ...numeric },
  struck: { color: color.textMuted, textDecorationLine: 'line-through' },
  paymentAction: { alignItems: 'flex-start', marginLeft: -space.sm },
  // Space, not a line, sets the sum apart from the items; one line sits above Total.
  totals: { marginTop: space.xl },
  recorded: { ...type.caption, color: color.textMuted, marginTop: space.lg },
  // Apart and centred at the end, as every record's final moves.
  voidAction: { marginTop: space['2xl'], alignItems: 'center' },
  secondAction: { marginTop: space.sm, alignItems: 'center' },
  voidHint: { marginTop: space.md },
  reason: { marginTop: space.lg },
});
