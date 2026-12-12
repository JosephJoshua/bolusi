/**
 * "Titipan uang" on the PC's customer pane: taking money a customer leaves with the store, and
 * handing back what is left (sales/customer-deposit.tsx), on the Kas the customer pays into.
 */
import { formatMoney } from '@bolusi/i18n';
import { TextField } from '@bolusi/ui-web';

import { MAX_AMOUNT } from '../../money/constants.js';
import { ChangeCheckDialog, PaymentLines } from '../../money/desktop/PaymentLines.js';
import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { useCustomerMoneyRuntime } from '../customer-owed.js';
import { backHint, useDepositGiveBack, useDepositTake } from '../customer-deposit.js';
import { tsales } from '../i18n.js';

interface DepositDialogProps {
  readonly customer: { readonly id: string; readonly name: string };
  /** What is left of their deposit. */
  readonly left: number;
  readonly onClose: () => void;
  readonly onDone: () => void;
}

const testId = 'sales.desk.deposit';

const discard = (): DiscardCopy => ({
  title: tsales('sales.customerList.discard.title'),
  message: tsales('sales.customerList.discard.message'),
  confirm: tsales('sales.customerList.discard.confirm'),
  keep: tsales('sales.customerList.discard.keep'),
});

/** "Terima titipan" or "Kembalikan titipan", over the customer's Kas. */
export function DepositDialog({
  mode,
  ...props
}: DepositDialogProps & { readonly mode: 'take' | 'back' }): React.JSX.Element {
  const money = useCustomerMoneyRuntime();
  return (
    <MoneyRuntimeProvider runtime={money}>
      {mode === 'take' ? <TakeDialog {...props} /> : <BackDialog {...props} />}
    </MoneyRuntimeProvider>
  );
}

function TakeDialog({ customer, onClose, onDone }: DepositDialogProps): React.JSX.Element {
  const form = useDepositTake(customer.id, onDone);
  return (
    <TaskDialog
      title={tsales('sales.deposit.title')}
      description={customer.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={discard()}
      onClose={onClose}
      submitLabel={
        form.amount > 0
          ? tsales('sales.deposit.save', { amount: formatMoney(form.amount) })
          : tsales('sales.deposit.saveEmpty')
      }
      submitDisabled={form.input === null}
      hint={form.hint}
      onSubmit={form.submit}
      size="md"
      testId={testId}
    >
      <PaymentLines
        lines={form.lines}
        entry={form.entry}
        accounts={form.accounts}
        onChange={form.setLines}
        newKey={form.newKey}
        testId={`${testId}.pay`}
      />
      <ChangeCheckDialog check={form.changeCheck} testId={testId} />
    </TaskDialog>
  );
}

function BackDialog({ customer, left, onClose, onDone }: DepositDialogProps): React.JSX.Element {
  const form = useDepositGiveBack(customer.id, left, onDone);
  return (
    <TaskDialog
      title={tsales('sales.deposit.backTitle')}
      description={customer.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={discard()}
      onClose={onClose}
      submitLabel={
        form.amount > 0
          ? tsales('sales.deposit.backSave', { amount: formatMoney(form.amount) })
          : tsales('sales.deposit.backSaveEmpty')
      }
      submitDisabled={form.problem !== null}
      hint={backHint(form)}
      onSubmit={form.submit}
      testId={`${testId}.back`}
    >
      <div className="flex flex-col gap-4">
        <p className="flex flex-wrap justify-between gap-x-3 text-body">
          <span className="text-text-muted">{tsales('sales.deposit.label')}</span>
          <span className="tabular font-semibold text-text" data-testid={`${testId}.back.left`}>
            {formatMoney(form.left)}
          </span>
        </p>
        <div>
          <MoneyField
            label={tsales('sales.deposit.backAmount')}
            value={form.amount > 0 ? form.amount : null}
            onChange={(value) => form.setDigits(value === null ? '' : String(value))}
            max={MAX_AMOUNT}
            prefix={tsales('sales.amount.currency')}
            error={
              form.problem === 'tooMuch'
                ? tsales('sales.deposit.backTooMuch', { amount: formatMoney(form.left) })
                : undefined
            }
            autoFocus
            data-testid={`${testId}.back.amount`}
          />
          <p className="mt-1 text-small text-text-muted">{tsales('sales.deposit.backCash')}</p>
        </div>
        <TextField
          label={tsales('sales.deposit.backReason')}
          value={form.reason}
          onChange={(event) => form.setReason(event.target.value)}
          data-testid={`${testId}.back.reason`}
        />
      </div>
    </TaskDialog>
  );
}
