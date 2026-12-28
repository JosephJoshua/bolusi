/**
 * PayStep — pay a supplier for one bill: how much (what is left, to start with) and where it comes
 * from, the drawer, one of the store's bank accounts or the owner's own money.
 *
 * GudangPayStep — the same for what the store owes a Gudang (Bayar ke Gudang).
 *
 * VoidPaymentStep, VoidGudangPaymentStep — cancel a payment recorded by mistake, with the reason.
 * It stays in the history.
 */
import { formatDay, formatMoney, joinFactsWhole, keepCodeWhole } from '@bolusi/i18n';
import {
  Banner,
  color,
  ConfirmSheet,
  space,
  Text,
  TextInput,
  SegmentedControl,
  type,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { DiscardGuard } from '../../screen-kit/index.js';
import { AskedPart } from '../../screen-kit/screens/asked-part.js';
import { useDiscardConfirm } from '../../screen-kit/screens/discard.js';
import { FlowScreen, QueryView, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { acceptsRupiahText, groupedRupiah, rupiahFieldText } from '../../shared/rupiah.js';
import { MAX_PAYMENT, MAX_PAYMENT_REFERENCE, MAX_PURCHASING_NOTE } from '../constants.js';
import { tp } from '../i18n.js';
import type { BillDetailRow } from '../bills/queries.js';
import {
  useConsignmentPayForm,
  useGudangPayForm,
  usePayForm,
  useVoidPayment,
  type PayForm,
  type VoidPaymentForm,
} from '../pay.js';
import { gudangPaymentLine, gudangStandingText, gudangVoidHint } from '../gudang/account.js';
import type { GudangAccountRow, GudangPaymentRow } from '../gudang/queries.js';
import type { GudangChoice } from '../runtime.js';
import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { severalDrawers, sourceLabel, voidPaymentHint } from '../payments/pay-form.js';
import type { PaymentRow } from '../payments/queries.js';

export interface PayStepProps {
  readonly chrome: ScreenChrome;
  readonly bill: BillDetailRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

/** Leaving a half-filled payment asks first, as the other purchasing steps do. */
function useLeave(
  dirty: boolean,
  onRegisterDiscardGuard: ((guard: DiscardGuard | null) => void) | undefined,
  testID: string,
) {
  return useDiscardConfirm({
    dirty,
    copy: entryDiscardCopy(),
    onRegisterDiscardGuard,
    testID,
  });
}

export function PayStep({ bill, onDone, ...props }: PayStepProps): React.JSX.Element {
  return (
    <PaymentFormStep
      {...props}
      form={usePayForm(bill, onDone)}
      title={tp('purchasing.pay.title')}
      payee={bill.supplierName}
      reference={keepCodeWhole(bill.billNumber)}
      owed={tp('purchasing.bill.balanceDue', { amount: formatMoney(bill.balance) })}
      aboveText={tp('purchasing.pay.aboveBalance')}
    />
  );
}

export interface GudangPayStepProps extends Omit<PayStepProps, 'bill'> {
  readonly gudang: GudangChoice;
  readonly account: GudangAccountRow;
}

export interface ConsignmentPayStepProps extends Omit<PayStepProps, 'bill'> {
  readonly supplier: { readonly id: string; readonly name: string };
  /** What is left to pay for Titip jual. */
  readonly owed: number;
}

/** Bayar titip jual: what is left to pay for the supplier's pieces that are gone. */
export function ConsignmentPayStep({
  supplier,
  owed,
  onDone,
  testID = 'purchasing.consignmentPay',
  ...props
}: ConsignmentPayStepProps): React.JSX.Element {
  return (
    <PaymentFormStep
      {...props}
      testID={testID}
      form={useConsignmentPayForm({ supplierId: supplier.id, owed }, onDone)}
      title={tp('purchasing.consignment.payTitle')}
      payee={supplier.name}
      reference={null}
      owed={tp('purchasing.consignment.owedLine', { amount: formatMoney(owed) })}
      aboveText={tp('purchasing.consignment.aboveOwed')}
    />
  );
}

/** Bayar ke Gudang: what is still owed to start with, from the drawer, a bank or the owner. */
export function GudangPayStep({
  gudang,
  account,
  onDone,
  testID = 'purchasing.gudangPay',
  ...props
}: GudangPayStepProps): React.JSX.Element {
  return (
    <PaymentFormStep
      {...props}
      testID={testID}
      form={useGudangPayForm(account, onDone)}
      title={tp('purchasing.gudang.pay')}
      payee={gudang.name}
      reference={null}
      owed={gudangStandingText(account)}
      aboveText={tp('purchasing.gudang.aboveOwed')}
    />
  );
}

function PaymentFormStep({
  chrome,
  form,
  title,
  payee,
  reference,
  owed,
  aboveText,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'purchasing.pay',
}: Omit<PayStepProps, 'bill' | 'onDone'> & {
  readonly form: PayForm;
  readonly title: string;
  readonly payee: string;
  /** The bill's number, or null when the payment is for no one bill. */
  readonly reference: string | null;
  readonly owed: string;
  /** Said when the amount is more than is owed. */
  readonly aboveText: string;
}): React.JSX.Element {
  const { draft, setDraft, runner } = form;
  const discard = useLeave(form.dirty, onRegisterDiscardGuard, testID);
  return (
    <FlowScreen
      chrome={chrome}
      title={title}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={
        form.asksAbove === null ? (
          discard.overlay
        ) : (
          <ConfirmSheet
            title={tp('purchasing.pay.aboveTitle')}
            message={form.asksAbove.message}
            confirmLabel={tp('purchasing.pay.save', { amount: formatMoney(form.amount ?? 0) })}
            tone="primary"
            onConfirm={form.save}
            cancelLabel={tp('purchasing.pay.aboveKeep')}
            onCancel={form.asksAbove.keep}
            testID={`${testID}.askAbove`}
          />
        )
      }
      primaryLabel={
        form.amount === null
          ? tp('purchasing.pay.action')
          : tp('purchasing.pay.save', { amount: formatMoney(form.amount) })
      }
      onPrimary={form.save}
      primaryDisabled={form.gap !== null}
      primaryHint={form.gap ?? undefined}
      busy={runner.busy}
      errorCode={runner.errorCode}
      onClearError={runner.clearError}
      testID={testID}
    >
      {/* Who is paid leads; the bill's number and what is left on it sit under the name. */}
      <Text style={styles.value}>{payee}</Text>
      <Text style={styles.meta}>
        {/* "Sisa Rp 540.000" moves to the next line whole; the dot holds to the number before it. */}
        {reference === null ? null : `${reference}\u00a0· `}
        <Text style={styles.owed} testID={`${testID}.balance`}>
          {joinFactsWhole([owed])}
        </Text>
      </Text>

      <View style={styles.field}>
        <AskedPart asked={form.amount === null}>
          <TextInput
            label={tp('purchasing.pay.amount')}
            value={rupiahFieldText(draft.amount, MAX_PAYMENT)}
            onChangeText={(text) => {
              if (acceptsRupiahText(text, MAX_PAYMENT)) {
                setDraft({ ...draft, amount: groupedRupiah(text) });
              }
            }}
            keyboardType="number-pad"
            selectTextOnFocus
            testID={`${testID}.amount`}
          />
        </AskedPart>
        {form.above ? (
          <Text style={styles.warning} testID={`${testID}.above`}>
            {aboveText}
          </Text>
        ) : null}
      </View>

      <AskedPart asked={form.amount !== null && form.short !== null}>
        <Text style={styles.label}>{tp('purchasing.pay.source')}</Text>
        <QueryView
          query={form.sources}
          onBack={onCancel}
          onRetry={form.retrySources}
          testID={`${testID}.sources`}
        >
          {(sources) => (
            <SegmentedControl
              options={sources.map((source) => ({
                value: source.source,
                label: sourceLabel(source, severalDrawers(sources)),
              }))}
              value={draft.source}
              onChange={(source) => setDraft({ ...draft, source })}
              testID={`${testID}.source`}
            />
          )}
        </QueryView>
      </AskedPart>
      {form.short === null ? null : (
        <View style={styles.short}>
          <Banner variant="warning" message={form.short} testID={`${testID}.short`} />
        </View>
      )}

      {form.bank ? (
        <View style={styles.field}>
          <TextInput
            label={tp('purchasing.pay.reference')}
            value={draft.reference}
            onChangeText={(reference) => setDraft({ ...draft, reference })}
            maxLength={MAX_PAYMENT_REFERENCE}
            testID={`${testID}.reference`}
          />
        </View>
      ) : null}
    </FlowScreen>
  );
}

export interface VoidPaymentStepProps {
  readonly chrome: ScreenChrome;
  /** Whom it paid. */
  readonly payee: string;
  /** The bill it paid, or null for Titip jual, which has none. */
  readonly bill: Pick<BillDetailRow, 'billNumber' | 'status'> | null;
  readonly payment: PaymentRow;
  readonly onDone: () => void;
  readonly onCancel: () => void;
  readonly onRegisterDiscardGuard?: ((guard: DiscardGuard | null) => void) | undefined;
  readonly testID?: string | undefined;
}

export function VoidPaymentStep({
  payee,
  bill,
  payment,
  onDone,
  ...props
}: VoidPaymentStepProps): React.JSX.Element {
  return (
    <VoidFormStep
      {...props}
      form={useVoidPayment(payment, onDone)}
      headline={`${formatMoney(payment.amount)} · ${payee}`}
      meta={[
        formatDay(payment.createdAt),
        sourceLabel(
          { kind: payment.sourceKind, name: payment.accountName },
          payment.severalDrawers,
        ),
        ...(bill === null ? [] : [keepCodeWhole(bill.billNumber)]),
      ].join(' · ')}
      hint={voidPaymentHint(payment, bill?.status === 'void')}
    />
  );
}

export interface VoidGudangPaymentStepProps extends Omit<
  VoidPaymentStepProps,
  'payee' | 'bill' | 'payment'
> {
  readonly gudang: GudangChoice;
  readonly payment: GudangPaymentRow;
}

/** Cancel a payment to a Gudang recorded by mistake, with the reason. */
export function VoidGudangPaymentStep({
  gudang,
  payment,
  onDone,
  testID = 'purchasing.voidGudangPayment',
  ...props
}: VoidGudangPaymentStepProps): React.JSX.Element {
  return (
    <VoidFormStep
      {...props}
      testID={testID}
      form={useVoidPayment(payment, onDone, 'voidGudangPayment')}
      headline={`${formatMoney(payment.amount)} · ${gudang.name}`}
      meta={gudangPaymentLine(payment)}
      hint={gudangVoidHint(payment)}
    />
  );
}

function VoidFormStep({
  chrome,
  form,
  headline,
  meta,
  hint,
  onCancel,
  onRegisterDiscardGuard,
  testID = 'purchasing.voidPayment',
}: Omit<VoidPaymentStepProps, 'payee' | 'bill' | 'payment' | 'onDone'> & {
  readonly form: VoidPaymentForm;
  readonly headline: string;
  readonly meta: string;
  readonly hint: string;
}): React.JSX.Element {
  const discard = useLeave(form.ready, onRegisterDiscardGuard, testID);
  return (
    <FlowScreen
      chrome={chrome}
      title={tp('purchasing.pay.voidTitle')}
      dirty="asks"
      onBack={() => discard.requestLeave(onCancel)}
      overlay={discard.overlay}
      primaryLabel={tp('purchasing.pay.voidConfirm')}
      primaryVariant="destructive"
      onPrimary={form.save}
      primaryDisabled={!form.ready}
      primaryHint={tp('purchasing.bill.voidReasonFirst')}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      <Text style={styles.value}>{headline}</Text>
      <Text style={styles.meta}>{meta}</Text>
      <Text style={[styles.meta, styles.hint]}>{hint}</Text>
      <View style={styles.field}>
        <TextInput
          label={tp('purchasing.bill.voidReason')}
          value={form.reason}
          onChangeText={form.setReason}
          multiline
          maxLength={MAX_PURCHASING_NOTE}
          testID={`${testID}.reason`}
        />
      </View>
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  value: { ...type.bodyBold, color: color.text },
  meta: { ...type.bodySm, color: color.textMuted, marginTop: space.xs },
  owed: { ...type.bodySm, fontWeight: '600', color: color.text },
  // As a field's own label reads (TextInput), so the two questions on this step look alike.
  label: { ...type.caption, color: color.textMuted, marginTop: space.lg, marginBottom: space.xs },
  warning: { ...type.bodySm, color: color.warning, marginTop: space.xs },
  hint: { marginTop: space.md },
  short: { marginTop: space.md },
  field: { marginTop: space.lg },
});
