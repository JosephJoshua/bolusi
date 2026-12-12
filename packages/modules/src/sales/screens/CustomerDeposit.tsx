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
import { ChangeCheckSheet, PaymentLines } from '../../money/screens/PaymentLines.js';
import { useDoneNote } from '../../screen-kit/index.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { useCustomerMoneyRuntime } from '../customer-owed.js';
import { backHint, useDepositGiveBack, useDepositTake } from '../customer-deposit.js';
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
    </FlowScreen>
  );
}

/** "Kembalikan titipan": what is left, or part of it, back in cash with why. */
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
  const row = customer.status === 'ready' ? customer.data : null;
  const form = useDepositGiveBack(customerId, row?.deposit ?? 0, () => {
    say(tsales('sales.deposit.givenBack'));
    onDone();
  });
  return (
    <FlowScreen
      chrome={chrome}
      title={tsales('sales.deposit.backTitle')}
      onBack={onDone}
      primaryLabel={
        form.amount > 0
          ? tsales('sales.deposit.backSave', { amount: formatMoney(form.amount) })
          : tsales('sales.deposit.backSaveEmpty')
      }
      onPrimary={form.submit}
      primaryDisabled={form.problem !== null}
      primaryHint={backHint(form) ?? undefined}
      busy={row === null || form.runner.busy}
      errorCode={form.runner.errorCode}
      onClearError={form.runner.clearError}
      testID={testID}
    >
      {row === null ? null : (
        <>
          <Text style={styles.heading}>{row.name}</Text>
          <View style={styles.left}>
            <Text style={styles.leftLabel}>{tsales('sales.deposit.label')}</Text>
            <Text style={styles.leftValue} testID={`${testID}.left`}>
              {formatMoney(form.left)}
            </Text>
          </View>
          <View style={styles.gap}>
            <TextInput
              label={tsales('sales.deposit.backAmount')}
              prefix={tm('money.pay.currency')}
              value={digitsText(form.digits)}
              onChangeText={form.setDigits}
              keyboardType="number-pad"
              selectTextOnFocus
              errorMessage={
                form.problem === 'tooMuch'
                  ? tsales('sales.deposit.backTooMuch', { amount: formatMoney(form.left) })
                  : undefined
              }
              testID={`${testID}.amount`}
            />
            <Text style={styles.muted}>{tsales('sales.deposit.backCash')}</Text>
          </View>
          <View style={styles.gap}>
            <TextInput
              label={tsales('sales.deposit.backReason')}
              value={form.reason}
              onChangeText={form.setReason}
              testID={`${testID}.reason`}
            />
          </View>
        </>
      )}
    </FlowScreen>
  );
}

const styles = StyleSheet.create({
  heading: { ...type.title, color: color.text },
  left: {
    marginTop: space.md,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    columnGap: space.md,
  },
  leftLabel: { ...type.body, color: color.textMuted },
  leftValue: { ...type.bodyBold, color: color.text },
  muted: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  gap: { marginTop: space.lg },
});
