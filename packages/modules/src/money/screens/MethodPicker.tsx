/**
 * MethodPicker — how a payment came in, the same wherever a phone takes money (a DP, a handover, a
 * sale, a debt): each method by its picture, then which one of several.
 */
import { SegmentedControl, Text, color, space, type, type IconName } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { MethodChoices, PaymentMethodKind } from '../payment-entry.js';

import { AccountChoice } from './AccountChoice.js';

const METHOD_ICON: Readonly<Record<PaymentMethodKind, IconName>> = {
  cash: 'money',
  qris: 'qr',
  edc: 'paymentMethods',
  transfer: 'bank',
  deposit: 'savings',
};

export function MethodPicker({
  choices: { methods, chosen, which },
  onPick,
  question,
  testID,
}: {
  readonly choices: MethodChoices;
  readonly onPick: (account: string) => void;
  /** What the pictures answer, where no title over them says it. */
  readonly question?: string | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.steps}>
      {question === undefined ? null : <Text style={styles.question}>{question}</Text>}
      <SegmentedControl
        options={methods.map(({ account, kind, label }) => ({
          value: account,
          icon: METHOD_ICON[kind],
          label,
        }))}
        value={chosen}
        onChange={onPick}
        testID={`${testID}.method`}
      />
      {which === null ? null : (
        <AccountChoice
          // A list of its own for each way to pay, so a search never carries over.
          key={chosen}
          label={which.label}
          options={which.options.map((one) => ({ id: one.account, title: one.label }))}
          value={which.chosen}
          onChange={onPick}
          testID={`${testID}.which`}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { gap: space.md },
  question: { ...type.bodyBold, color: color.text, marginBottom: -space.xs },
});
