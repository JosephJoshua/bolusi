/**
 * MethodPicker — how a payment came in, the same wherever a phone takes money (a DP, a handover, a
 * sale, a debt): each method by its picture, then which one of several.
 */
import { SegmentedControl, Text, color, space, type, type IconName } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { MethodChoices, PaymentMethodKind } from '../payment-entry.js';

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
  testID,
}: {
  readonly choices: MethodChoices;
  readonly onPick: (account: string) => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.steps}>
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
        <View>
          <Text style={styles.label}>{which.label}</Text>
          <SegmentedControl
            options={which.options.map((one) => ({ value: one.account, label: one.label }))}
            value={which.chosen}
            onChange={onPick}
            testID={`${testID}.which`}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  steps: { gap: space.md },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
});
