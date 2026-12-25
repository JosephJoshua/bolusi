// Supplier payments on the counter PC: a bill's payments in its pane, and the dialogs that pay a
// bill or cancel a payment made by mistake. The form's state and checks are the phone's
// (`pay.tsx`).
import { formatMoney, keepCodeWhole, t } from '@bolusi/i18n';
import { Banner, ChoiceList, ConfirmDialog, TextArea, TextField } from '@bolusi/ui-web';
import { QueryPanel, TaskDialog } from '../../screen-kit/desktop/index.js';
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
import type { SupplierRow } from '../queries.js';
import { useSupplierRefund } from '../refund.js';
import { paymentLine, severalDrawers, sourceLabel, voidPaymentHint } from '../payments/pay-form.js';
import { type PaymentRow } from '../payments/queries.js';
import { entryDiscardCopy } from '../../screen-kit/discard-copy.js';
import { PriceField } from './bills.js';

/** Bayar: what is left on the bill to start with, and where the money comes from. */
export function PayDialog({
  bill,
  onClose,
  onDone,
}: {
  readonly bill: BillDetailRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  return (
    <PaymentDialog
      form={usePayForm(bill, onDone)}
      title={tp('purchasing.pay.title')}
      description={`${keepCodeWhole(bill.billNumber)} · ${bill.supplierName}`}
      owedHint={tp('purchasing.pay.balanceHint', { amount: formatMoney(bill.balance) })}
      aboveText={tp('purchasing.pay.aboveBalance')}
      onClose={onClose}
      testId="purchasing.desk.pay"
    />
  );
}

/** Bayar titip jual: what is left to pay for the supplier's pieces that are gone. */
export function ConsignmentPayDialog({
  supplier,
  owed,
  onClose,
  onDone,
}: {
  readonly supplier: Pick<SupplierRow, 'id' | 'name'>;
  readonly owed: number;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  return (
    <PaymentDialog
      form={useConsignmentPayForm({ supplierId: supplier.id, owed }, onDone)}
      title={tp('purchasing.consignment.payTitle')}
      description={supplier.name}
      owedHint={tp('purchasing.consignment.owedLine', { amount: formatMoney(owed) })}
      aboveText={tp('purchasing.consignment.aboveOwed')}
      onClose={onClose}
      testId="purchasing.desk.consignmentPay"
    />
  );
}

/** Bayar ke Gudang: what is still owed it to start with, and where the money comes from. */
export function GudangPayDialog({
  gudang,
  account,
  onClose,
  onDone,
}: {
  readonly gudang: GudangChoice;
  readonly account: GudangAccountRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  return (
    <PaymentDialog
      form={useGudangPayForm(account, onDone)}
      title={tp('purchasing.gudang.pay')}
      description={gudang.name}
      owedHint={gudangStandingText(account)}
      aboveText={tp('purchasing.gudang.aboveOwed')}
      onClose={onClose}
      testId="purchasing.desk.gudangPay"
    />
  );
}

function PaymentDialog({
  form,
  title,
  description,
  owedHint,
  aboveText,
  onClose,
  testId,
}: {
  readonly form: PayForm;
  readonly title: string;
  readonly description: string;
  readonly owedHint: string;
  readonly aboveText: string;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  const { draft, setDraft } = form;
  if (form.asksAbove !== null) {
    return (
      <ConfirmDialog
        open
        title={tp('purchasing.pay.aboveTitle')}
        message={form.asksAbove.message}
        confirmLabel={tp('purchasing.pay.save', { amount: formatMoney(form.amount ?? 0) })}
        cancelLabel={tp('purchasing.pay.aboveKeep')}
        closeLabel={t('core.action.close')}
        onConfirm={form.save}
        onCancel={form.asksAbove.keep}
        testId={`${testId}.askAbove`}
      />
    );
  }
  return (
    <TaskDialog
      title={title}
      description={description}
      runner={form.runner}
      dirty={form.dirty}
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={
        form.amount === null
          ? tp('purchasing.pay.action')
          : tp('purchasing.pay.save', { amount: formatMoney(form.amount) })
      }
      onSubmit={form.save}
      submitDisabled={form.gap !== null}
      hint={form.gap}
      size="sm"
      testId={testId}
    >
      <div>
        <PriceField
          label={tp('purchasing.pay.amount')}
          value={draft.amount}
          onChange={(text) => setDraft({ ...draft, amount: text })}
          max={MAX_PAYMENT}
          hint={owedHint}
          testId={`${testId}.amount`}
        />
        {form.above ? (
          <p className="mt-1 text-small text-warning" data-testid={`${testId}.above`}>
            {aboveText}
          </p>
        ) : null}
      </div>
      <div>
        <p className="mb-2 text-small font-semibold text-text">{tp('purchasing.pay.source')}</p>
        <QueryPanel query={form.sources} onRetry={form.retrySources}>
          {(rows) => (
            <ChoiceList
              label={tp('purchasing.pay.source')}
              options={rows.map((source) => ({
                value: source.source,
                label: sourceLabel(source, severalDrawers(rows)),
              }))}
              value={draft.source}
              onChange={(source) => setDraft({ ...draft, source })}
              testId={`${testId}.source`}
            />
          )}
        </QueryPanel>
        {form.short === null ? null : (
          <div className="mt-2" data-testid={`${testId}.short`}>
            <Banner tone="warning" message={form.short} />
          </div>
        )}
      </div>
      {form.bank ? (
        <TextField
          label={tp('purchasing.pay.reference')}
          value={draft.reference}
          onChange={(event) => setDraft({ ...draft, reference: event.target.value })}
          maxLength={MAX_PAYMENT_REFERENCE}
          data-testid={`${testId}.reference`}
        />
      ) : null}
    </TaskDialog>
  );
}

/** Batalkan pembayaran: one recorded by mistake, with why. It stays in the history. */
export function VoidPaymentDialog({
  payee,
  bill,
  payment,
  onClose,
  onDone,
}: {
  /** Whom it paid. */
  readonly payee: string;
  /** The bill it paid, or null for Titip jual, which has none. */
  readonly bill: Pick<BillDetailRow, 'billNumber' | 'status'> | null;
  readonly payment: PaymentRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  return (
    <VoidDialog
      form={useVoidPayment(payment, onDone)}
      description={`${formatMoney(payment.amount)} · ${paymentLine(payment)} · ${bill === null ? payee : keepCodeWhole(bill.billNumber)}`}
      hint={voidPaymentHint(payment, bill?.status === 'void')}
      onClose={onClose}
      testId="purchasing.desk.voidPayment"
    />
  );
}

/** Batalkan pembayaran ke Gudang: one recorded by mistake, with why. */
export function VoidGudangPaymentDialog({
  gudang,
  payment,
  onClose,
  onDone,
}: {
  readonly gudang: GudangChoice;
  readonly payment: GudangPaymentRow;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  return (
    <VoidDialog
      form={useVoidPayment(payment, onDone, 'voidGudangPayment')}
      description={`${formatMoney(payment.amount)} · ${gudangPaymentLine(payment)} · ${gudang.name}`}
      hint={gudangVoidHint(payment)}
      onClose={onClose}
      testId="purchasing.desk.voidGudangPayment"
    />
  );
}

function VoidDialog({
  form,
  description,
  hint,
  onClose,
  testId,
}: {
  readonly form: VoidPaymentForm;
  readonly description: string;
  readonly hint: string;
  readonly onClose: () => void;
  readonly testId: string;
}): React.JSX.Element {
  return (
    <TaskDialog
      title={tp('purchasing.pay.voidTitle')}
      description={description}
      runner={form.runner}
      dirty={form.ready}
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={tp('purchasing.pay.voidConfirm')}
      destructive
      onSubmit={form.save}
      submitDisabled={!form.ready}
      hint={form.ready ? null : tp('purchasing.bill.voidReasonFirst')}
      size="sm"
      testId={testId}
    >
      <p className="text-body text-text-muted">{hint}</p>
      <TextArea
        label={tp('purchasing.bill.voidReason')}
        value={form.reason}
        onChange={(event) => form.setReason(event.target.value)}
        maxLength={MAX_PURCHASING_NOTE}
        rows={2}
        data-testid={`${testId}.reason`}
      />
    </TaskDialog>
  );
}

/** Terima uang dari supplier: the store's credit with them, back in a drawer or a bank account. */
export function SupplierRefundDialog({
  supplier,
  credit,
  onClose,
  onDone,
}: {
  readonly supplier: SupplierRow;
  readonly credit: number;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): React.JSX.Element {
  const form = useSupplierRefund(supplier.id, credit, onDone);
  const { draft, setDraft } = form;
  const testId = 'purchasing.desk.refund';
  return (
    <TaskDialog
      title={tp('purchasing.refund.title')}
      description={supplier.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={entryDiscardCopy()}
      onClose={onClose}
      submitLabel={
        form.amount === null
          ? tp('purchasing.refund.action')
          : tp('purchasing.refund.save', { amount: formatMoney(form.amount) })
      }
      onSubmit={form.save}
      submitDisabled={form.gap !== null}
      hint={form.gap}
      size="sm"
      testId={testId}
    >
      <PriceField
        label={tp('purchasing.refund.amount')}
        value={draft.amount}
        onChange={(text) => setDraft({ ...draft, amount: text })}
        max={MAX_PAYMENT}
        hint={tp('purchasing.refund.credit', { amount: formatMoney(credit) })}
        testId={`${testId}.amount`}
      />
      <div>
        <p className="mb-2 text-small font-semibold text-text">{tp('purchasing.refund.into')}</p>
        <QueryPanel query={form.sources} onRetry={form.retrySources}>
          {(rows) => (
            <ChoiceList
              label={tp('purchasing.refund.into')}
              options={rows.map((source) => ({
                value: source.source,
                label: sourceLabel(source, severalDrawers(rows)),
              }))}
              value={draft.account}
              onChange={(account) => setDraft({ ...draft, account })}
              testId={`${testId}.account`}
            />
          )}
        </QueryPanel>
      </div>
      {form.bank ? (
        <TextField
          label={tp('purchasing.pay.reference')}
          value={draft.reference}
          onChange={(event) => setDraft({ ...draft, reference: event.target.value })}
          maxLength={MAX_PAYMENT_REFERENCE}
          data-testid={`${testId}.reference`}
        />
      ) : null}
      <p className="text-body text-text-muted">{tp('purchasing.refund.hint')}</p>
    </TaskDialog>
  );
}
