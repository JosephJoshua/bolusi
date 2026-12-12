/**
 * "Titipan uang" on the PC's customer pane: taking money a customer leaves with the store, and
 * handing back what is left (sales/customer-deposit.tsx), on the Kas the customer pays into.
 */
import { formatMoney } from '@bolusi/i18n';

import { MAX_AMOUNT } from '../../money/constants.js';
import { RefundDialog } from '../../money/desktop/KasDialogs.js';
import { ChangeCheckDialog, PaymentLines } from '../../money/desktop/PaymentLines.js';
import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { TaskDialog } from '../../screen-kit/desktop/index.js';
import { MoneyField } from '../../screen-kit/desktop/money-field.js';
import { useCustomerMoneyRuntime } from '../customer-owed.js';
import { depositTarget, useDepositTake } from '../customer-deposit.js';
import { tsales } from '../i18n.js';

interface DepositDialogProps {
  readonly customer: { readonly id: string; readonly name: string };
  readonly onClose: () => void;
  readonly onDone: () => void;
}

/** "Terima titipan" or "Kembalikan titipan", over the customer's Kas. */
export function DepositDialog({
  mode,
  ...props
}: DepositDialogProps & { readonly mode: 'take' | 'back' }): React.JSX.Element {
  const money = useCustomerMoneyRuntime();
  return (
    <MoneyRuntimeProvider runtime={money}>
      {mode === 'take' ? (
        <TakeDialog {...props} />
      ) : (
        <RefundDialog
          target={depositTarget(props.customer)}
          onDone={props.onDone}
          onClose={props.onClose}
        />
      )}
    </MoneyRuntimeProvider>
  );
}

function TakeDialog({ customer, onClose, onDone }: DepositDialogProps): React.JSX.Element {
  const form = useDepositTake(customer.id, onDone);
  const testId = 'sales.desk.deposit';
  return (
    <TaskDialog
      title={tsales('sales.deposit.title')}
      description={customer.name}
      runner={form.runner}
      dirty={form.dirty}
      discard={{
        title: tsales('sales.customerList.discard.title'),
        message: tsales('sales.customerList.discard.message'),
        confirm: tsales('sales.customerList.discard.confirm'),
        keep: tsales('sales.customerList.discard.keep'),
      }}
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
      <div className="flex flex-col gap-4">
        <p className="text-body text-text-muted">{tsales('sales.deposit.explain')}</p>
        <MoneyField
          label={tsales('sales.deposit.amount')}
          value={form.amount > 0 ? form.amount : null}
          onChange={(value) => form.setDigits(value === null ? '' : String(value))}
          max={MAX_AMOUNT}
          prefix={tsales('sales.amount.currency')}
          autoFocus
          data-testid={`${testId}.amount`}
        />
        {form.amount > 0 ? (
          <PaymentLines
            lines={form.lines}
            entry={form.entry}
            accounts={form.accounts}
            onChange={form.setLines}
            newKey={form.newKey}
            testId={`${testId}.pay`}
          />
        ) : null}
      </div>
      <ChangeCheckDialog check={form.changeCheck} testId={testId} />
    </TaskDialog>
  );
}
