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
import {
  downPaymentLine,
  useDepositTake,
  type DepositTaken,
  type DownPaymentFor,
} from '../customer-deposit.js';
import { tsales } from '../i18n.js';
import { KtpDialog, KtpLine } from './CustomerKtp.js';
import { ProofDialog } from './ProofDialog.js';

interface DepositDialogProps {
  readonly customer: { readonly id: string; readonly name: string };
  /** "Terima DP": the penawaran the money is left for. */
  readonly quote?: DownPaymentFor | undefined;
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

function TakeDialog({ customer, quote, onClose }: DepositDialogProps): React.JSX.Element {
  const [taken, setTaken] = useState<DepositTaken | null>(null);
  const form = useDepositTake(customer.id, setTaken, quote);
  // In place of the deposit being filled in, which is there again after it.
  const [readingKtp, setReadingKtp] = useState(false);
  if (taken !== null) {
    return (
      <ProofDialog
        kind={quote === undefined ? 'depositTaken' : 'downPayment'}
        quote={quote}
        done={taken}
        change={taken.change}
        customerId={customer.id}
        onClose={onClose}
      />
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
      title={tsales(quote === undefined ? 'sales.deposit.title' : 'sales.downPayment.take')}
      description={
        quote === undefined ? customer.name : `${customer.name} · ${downPaymentLine(quote)}`
      }
      runner={form.runner}
      dirty={form.dirty}
      discard={discard()}
      onClose={onClose}
      submitLabel={
        form.amount > 0
          ? tsales(quote === undefined ? 'sales.deposit.save' : 'sales.downPayment.save', {
              amount: formatMoney(form.amount),
            })
          : tsales(quote === undefined ? 'sales.deposit.saveEmpty' : 'sales.downPayment.take')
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
