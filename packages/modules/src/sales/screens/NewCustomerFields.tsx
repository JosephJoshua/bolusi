/** A new customer's name and number, asked the same at the till and in Pelanggan. */
import { color, space, Text, TextInput, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { tsales } from '../i18n.js';
import type { NewCustomerForm } from '../sale.js';
import { SameNumber } from './SameNumber.js';

export function NewCustomerFields({
  form,
  holderAction,
  testID,
}: {
  readonly form: NewCustomerForm;
  /** What taking the customer who already has the number does, by their name. */
  readonly holderAction: (name: string) => string;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.fields}>
      <TextInput
        label={tsales('sales.customers.name')}
        value={form.name}
        onChangeText={form.setName}
        maxLength={200}
        autoCapitalize="words"
        autoFocus
        testID={`${testID}.name`}
      />
      <View style={styles.phoneField}>
        <TextInput
          label={tsales('sales.customers.phone')}
          value={form.phone}
          onChangeText={form.setPhone}
          keyboardType="phone-pad"
          maxLength={40}
          errorMessage={form.phoneWrong ? tsales('sales.customers.phoneInvalid') : undefined}
          testID={`${testID}.phone`}
        />
        <Text style={styles.hint}>{tsales('sales.customers.phoneHint')}</Text>
      </View>
      {form.holder === null ? null : (
        <SameNumber
          name={form.holder.name}
          action={holderAction(form.holder.name)}
          onAct={form.pickHolder}
          testID={`${testID}.sameNumber`}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { gap: space.lg },
  phoneField: { gap: space.xs },
  hint: { ...type.bodySm, color: color.textMuted },
});
