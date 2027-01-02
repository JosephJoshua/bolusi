/**
 * "Biaya bank" on a QRIS or card machine's form: what the bank keeps of each payment, set once, so
 * the server records it every night. A QRIS picks one of the official fees or "Isi sendiri".
 */
import { SegmentedControl, Text, TextInput, color, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { DayField } from '../../screen-kit/screens/day-field.js';

import { feeChoiceLabel, type FeeForm } from '../fee-form.js';
import { tm } from '../i18n.js';

import { AmountField } from './KasSteps.js';

export function FeeSection({
  form,
  testID,
}: {
  readonly form: FeeForm;
  readonly testID: string;
}): React.JSX.Element | null {
  if (!form.shown) return null;
  return (
    <View style={styles.section} testID={testID}>
      <View style={styles.heading}>
        <Text style={styles.title}>{tm('money.fee.title')}</Text>
        <Text style={styles.muted}>{tm('money.fee.hint')}</Text>
      </View>
      <SegmentedControl
        options={form.choices.map((value) => ({ value, label: feeChoiceLabel(value) }))}
        value={form.choice}
        onChange={form.setChoice}
        testID={`${testID}.choice`}
      />
      {form.choice !== null ? null : (
        <Text style={styles.unset} testID={`${testID}.unset`}>
          {tm('money.fee.unsetHint')}
        </Text>
      )}
      {form.typed ? (
        <TextInput
          label={tm('money.fee.percent')}
          value={form.percent}
          onChangeText={form.setPercent}
          keyboardType="decimal-pad"
          selectTextOnFocus
          suffix="%"
          errorMessage={form.percentError}
          testID={`${testID}.percent`}
        />
      ) : null}
      {form.asksFreeUpTo ? (
        <AmountField
          label={tm('money.fee.freeUpTo')}
          digits={form.freeUpTo}
          onChange={form.setFreeUpTo}
          testID={`${testID}.freeUpTo`}
        />
      ) : null}
      {form.explained === null ? null : (
        <Text style={styles.text} testID={`${testID}.explained`}>
          {form.explained}
        </Text>
      )}
      {form.from === null ? null : (
        <DayField
          label={tm('money.fee.from')}
          value={form.from.value}
          onChange={form.from.set}
          now={form.from.now}
          min={form.from.min}
          max={form.from.now}
          testID={`${testID}.from`}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  heading: { gap: space.xs },
  title: { ...type.bodyBold, color: color.text },
  text: { ...type.body, color: color.text },
  unset: { ...type.bodySm, color: color.warning },
  muted: { ...type.bodySm, color: color.textMuted },
});
