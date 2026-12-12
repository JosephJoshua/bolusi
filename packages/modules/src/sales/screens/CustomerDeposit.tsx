/**
 * "Titipan uang" from a customer's page: taking money they leave with the store, and handing back
 * what is left (sales/customer-deposit.tsx). Both run on the Kas the page's customer pays into.
 */
import { formatMoney } from '@bolusi/i18n';
import { color, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { MoneyRuntimeProvider } from '../../money/runtime.js';
import { tm } from '../../money/i18n.js';
import { digitsText } from '../../money/payment-entry.js';
import { RefundStep } from '../../money/screens/KasSteps.js';
import { ChangeCheckSheet, PaymentLines } from '../../money/screens/PaymentLines.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useCustomerMoneyRuntime } from '../customer-owed.js';
import { depositTarget, useDepositTake } from '../customer-deposit.js';
import { useCustomer } from '../customer-page.js';
import { tsales } from '../i18n.js';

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
  const form = useDepositTake(customerId, () => {
    say(tsales('sales.deposit.taken'));
    onDone();
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.deposit.title')}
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
      <Text style={styles.muted}>{tsales('sales.deposit.explain')}</Text>
      <View style={styles.gap}>
        <TextInput
          label={tsales('sales.deposit.amount')}
          prefix={tm('money.pay.currency')}
          value={digitsText(form.digits)}
          onChangeText={form.setDigits}
          keyboardType="number-pad"
          selectTextOnFocus
          testID={`${testID}.amount`}
        />
      </View>
      {form.amount > 0 ? (
        <View style={styles.gap}>
          <PaymentLines
            lines={form.lines}
            entry={form.entry}
            accounts={form.accounts}
            onChange={form.setLines}
            newKey={form.newKey}
            testID={`${testID}.pay`}
          />
        </View>
      ) : null}
    </FlowScreen>
  );
}

/** "Kembalikan titipan": what is left goes back, as any refund does. */
export function DepositBackStep({
  chrome,
  customerId,
  onDone,
  testID,
}: DepositStepProps): React.JSX.Element {
  const money = useCustomerMoneyRuntime();
  const { say } = useDoneNote();
  const customer = useCustomer(customerId);
  const row = customer.status === 'ready' ? customer.data : null;
  if (row === null) {
    return (
      <FlowScreen
        chrome={chrome}
        title={tsales('sales.deposit.giveBack')}
        onBack={onDone}
        busy
        errorCode={null}
        onClearError={() => undefined}
        testID={testID}
      >
        {null}
      </FlowScreen>
    );
  }
  return (
    <MoneyRuntimeProvider runtime={money}>
      <RefundStep
        chrome={chrome}
        target={depositTarget(row)}
        onDone={() => {
          say(tsales('sales.deposit.givenBack'));
          onDone();
        }}
        onCancel={onDone}
        testID={testID}
      />
    </MoneyRuntimeProvider>
  );
}

const styles = StyleSheet.create({
  heading: { ...type.title, color: color.text },
  muted: { ...type.body, color: color.textMuted, marginTop: space.xs },
  gap: { marginTop: space.lg },
});
