/**
 * "Terima pembayaran" for one customer: one payment over everything they owe here, oldest first.
 * Opened from their page, and from the checkout when an overdue bon stands in the way of a new one.
 */
import { color, Text, type } from '@bolusi/ui';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import type { NamedBalance } from '../../money/kas.js';
import { MoneyRuntimeProvider, type MoneyRuntime } from '../../money/runtime.js';
import { ReceiveDebtStep } from '../../money/screens/KasSteps.js';
import type { MoneyDone } from '../../money/receive-debt.js';
import type { QueryState, ReceiptPrinter } from '../../screen-kit/index.js';
import { FlowScreen, type ScreenChrome } from '../../screen-kit/screens/views.js';
import { tsales } from '../i18n.js';
import { ProofStep } from './ProofStep.js';

export function CustomerPayStep({
  chrome,
  owed,
  money,
  customerId,
  printer,
  onDone,
  testID,
}: {
  readonly chrome: ScreenChrome;
  /** What they owe, named; loading until their name is known. */
  readonly owed: QueryState<readonly NamedBalance[]>;
  /** The Kas the payment goes through, where it is not the screen's own. */
  readonly money: MoneyRuntime | null;
  readonly customerId: string;
  /** Prints the proof of the payment; null where this device prints none. */
  readonly printer: ReceiptPrinter | null;
  readonly onDone: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const [paid, setPaid] = useState<MoneyDone | null>(null);
  const debts = owed.status === 'ready' ? owed.data : null;
  // Which debts the step opened on: what each still owes stays live in it (receive-debt.tsx).
  const [taken, setTaken] = useState<typeof debts>(null);
  useEffect(() => {
    if (taken === null && debts !== null) setTaken(debts);
  }, [taken, debts]);
  if (taken === null || taken.length === 0) {
    return (
      <FlowScreen
        chrome={chrome}
        title={tsales('sales.customerList.pay')}
        dirty={false}
        onBack={onDone}
        busy={taken === null}
        errorCode={null}
        onClearError={() => undefined}
        testID={testID}
      >
        {taken === null ? null : (
          <Text style={styles.muted}>{tsales('sales.customerList.nothingOwed')}</Text>
        )}
      </FlowScreen>
    );
  }
  const step =
    paid !== null ? (
      <ProofStep
        chrome={chrome}
        kind="debtPaid"
        done={paid}
        customerId={customerId}
        printer={printer}
        onDone={onDone}
        testID={`${testID}.proof`}
      />
    ) : (
      <ReceiveDebtStep
        chrome={chrome}
        balances={taken}
        onDone={onDone}
        onPaid={setPaid}
        onCancel={onDone}
        testID={testID}
      />
    );
  return money === null ? (
    step
  ) : (
    <MoneyRuntimeProvider runtime={money}>{step}</MoneyRuntimeProvider>
  );
}

const styles = StyleSheet.create({
  muted: { ...type.body, color: color.textMuted },
});
