/**
 * "Titipan uang" from a customer's page: taking money they leave with the store, and handing back
 * what is left (sales/customer-deposit.tsx). Both run on the Kas the page's customer pays into.
 */
import { formatMoney } from '@bolusi/i18n';
import { color, space, Text, type } from '@bolusi/ui';
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { depositDocument } from '../../money/constants.js';
import { RefundStep } from '../../money/screens/KasSteps.js';
import { ChangeCheckSheet, PaymentLines } from '../../money/screens/PaymentLines.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useCustomerMoneyRuntime } from '../customer-owed.js';
import { useDepositTake } from '../customer-deposit.js';
import { useCustomer } from '../customer-page.js';
import { tsales } from '../i18n.js';
import { KtpLine, KtpStep } from './CustomerKtp.js';

interface DepositStepProps {
  readonly chrome: ScreenChrome;
  readonly customerId: string;
  readonly onDone: () => void;
  readonly testID: string;
}

/** "Terima titipan": the amount, then how it came in. */
export function DepositTakeStep(props: DepositStepProps): React.JSX.Element {
  const money = useCustomerMoneyRuntime();
  return (
    <MoneyRuntimeProvider runtime={money}>
      <TakeStep {...props} />
    </MoneyRuntimeProvider>
  );
}

function TakeStep({ chrome, customerId, onDone, testID }: DepositStepProps): React.JSX.Element {
  const { say } = useDoneNote();
  const customer = useCustomer(customerId);
  const name = customer.status === 'ready' ? (customer.data?.name ?? null) : null;
  const form = useDepositTake(customerId, (amount) => {
    say(tsales('sales.deposit.taken', { amount: formatMoney(amount) }));
    onDone();
  });
  // Over the deposit being filled in, which is there again after it.
  const [readingKtp, setReadingKtp] = useState(false);
  if (readingKtp) {
    return (
      <KtpStep
        chrome={chrome}
        customerId={customerId}
        onDone={() => setReadingKtp(false)}
        testID={`${testID}.ktpStep`}
      />
    );
  }
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.deposit.title')}
      dirty={form.dirty}
      onBack={onDone}
      overlay={<ChangeCheckSheet check={form.changeCheck} testID={testID} />}
      primaryLabel={
        form.amount > 0
          ? tsales('sales.deposit.save', { amount: formatMoney(form.amount) })
          : tsales('sales.deposit.saveEmpty')
      }
      onPrimary={form.submit}
      primaryDisabled={form.input === null}
      primaryHint={form.hint ?? undefined}
      busy={form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {name === null ? null : <Text style={styles.heading}>{name}</Text>}
      <View style={styles.gap}>
        <PaymentLines
          lines={form.lines}
          entry={form.entry}
          accounts={form.accounts}
          onChange={form.setLines}
          newKey={form.newKey}
          testID={`${testID}.pay`}
        />
        {form.methodNote === null ? null : (
          <Text style={styles.note} testID={`${testID}.methodNote`}>
            {form.methodNote}
          </Text>
        )}
      </View>
      <View style={styles.gap}>
        <KtpLine
          customerId={customerId}
          onRead={() => setReadingKtp(true)}
          testID={`${testID}.ktp`}
        />
      </View>
    </FlowScreen>
  );
}

/**
 * "Kembalikan titipan": what is left, or part of it, back through a way it came in, with why; the
 * Kas refund step, which says it before the money goes out (money/refund.tsx).
 */
export function DepositBackStep(props: DepositStepProps): React.JSX.Element {
  const money = useCustomerMoneyRuntime();
  return (
    <MoneyRuntimeProvider runtime={money}>
      <BackStep {...props} />
    </MoneyRuntimeProvider>
  );
}

function BackStep({ chrome, customerId, onDone, testID }: DepositStepProps): React.JSX.Element {
  const { say } = useDoneNote();
  const customer = useCustomer(customerId);
  const name = customer.status === 'ready' ? (customer.data?.name ?? null) : null;
  const target = useMemo(
    () => ({ document: depositDocument(customerId), customer: name }),
    [customerId, name],
  );
  return (
    <RefundStep
      chrome={chrome}
      target={target}
      onDone={(amount) => {
        say(tsales('sales.deposit.givenBack', { amount: formatMoney(amount) }));
        onDone();
      }}
      onAsked={onDone}
      onCancel={onDone}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  heading: { ...type.title, color: color.text },
  gap: { marginTop: space.lg },
  note: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
});
