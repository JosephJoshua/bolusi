/**
 * "Titipan uang" on the PC's customer pane: taking money a customer leaves with the store, and
 * handing back what is left (sales/customer-deposit.tsx), on the Kas the customer pays into.
 */
import { formatMoney } from '@bolusi/i18n';
import { useMemo, useState } from 'react';

import { depositDocument } from '../../money/constants.js';
import { RefundDialog } from '../../money/desktop/KasDialogs.js';
import { ChangeCheckDialog, PaymentLines } from '../../money/desktop/PaymentLines.js';
import type { MoneyDone } from '../../money/receive-debt.js';
import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { TaskDialog, type DiscardCopy } from '../../screen-kit/desktop/index.js';
import { useCustomerMoneyRuntime } from '../customer-owed.js';
import { useDepositTake } from '../customer-deposit.js';
import { tsales } from '../i18n.js';
import { KtpDialog, KtpLine } from './CustomerKtp.js';
import { ProofDialog } from './ProofDialog.js';

interface DepositDialogProps {
  readonly customer: { readonly id: string; readonly name: string };
  /** What is left of their deposit. */
  readonly left: number;
  readonly onClose: () => void;
}

const testId = 'sales.desk.deposit';

const discard = (): DiscardCopy => ({
  title: tsales('sales.customerList.discard.title'),
  message: tsales('sales.customerList.discard.message'),
  confirm: tsales('sales.customerList.discard.confirm'),
  keep: tsales('sales.customerList.discard.keep'),
});

/** "Terima titipan", or "Kembalikan titipan" through the Kas refund, over the customer's Kas. */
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

function TakeDialog({ customer, onClose }: DepositDialogProps): React.JSX.Element {
  const [taken, setTaken] = useState<MoneyDone | null>(null);
  const form = useDepositTake(customer.id, setTaken);
  // In place of the deposit being filled in, which is there again after it.
  const [readingKtp, setReadingKtp] = useState(false);
  if (taken !== null) {
    return (
      <ProofDialog kind="depositTaken" done={taken} customerId={customer.id} onClose={onClose} />
    );
  }
  if (readingKtp) {
    return (
      <KtpDialog
        customer={customer}
        onClose={() => setReadingKtp(false)}
        onDone={() => setReadingKtp(false)}
      />
    );
  }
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
      {form.methodNote === null ? null : (
        <p className="text-small text-text-muted" data-testid={`${testId}.methodNote`}>
          {form.methodNote}
        </p>
      )}
      <KtpLine
        customerId={customer.id}
        onRead={() => setReadingKtp(true)}
        testId={`${testId}.ktp`}
      />
      <ChangeCheckDialog check={form.changeCheck} testId={testId} />
    </TaskDialog>
  );
}

function BackDialog({ customer, onClose }: DepositDialogProps): React.JSX.Element {
  const [given, setGiven] = useState<MoneyDone | null>(null);
  const target = useMemo(
    () => ({ document: depositDocument(customer.id), customer: customer.name }),
    [customer.id, customer.name],
  );
  if (given !== null) {
    return (
      <ProofDialog kind="depositBack" done={given} customerId={customer.id} onClose={onClose} />
    );
  }
  return (
    <RefundDialog
      target={target}
      onDone={(_amount, entryIds) =>
        setGiven({ documents: [target.document], entryIds, qr: [], at: Date.now() })
      }
      onAsked={onClose}
      onClose={onClose}
    />
  );
}
