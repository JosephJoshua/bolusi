/**
 * "Potongan bank" on a QRIS or card machine's form: what the bank keeps of each payment, set once, so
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
  xendit,
  testID,
}: {
  readonly form: FeeForm;
  /** Connected to Xendit, which says what it kept of each payment itself. */
  readonly xendit: boolean;
  readonly testID: string;
}): React.JSX.Element | null {
  if (!form.shown) return null;
  if (xendit) {
    // Xendit reports what it keeps, so no percentage is asked for.
    return (
      <View style={[styles.section, styles.heading]} testID={testID}>
        <Text style={styles.title}>{tm('money.fee.title')}</Text>
        <Text style={styles.muted}>{tm('money.fee.xendit')}</Text>
      </View>
    );
  }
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
      {form.choice !== null ? (
        <DayField
          label={tm('money.fee.from')}
          value={form.from.value}
          onChange={form.from.set}
          now={form.from.now}
          min={form.from.min}
          max={form.from.now}
          testID={`${testID}.from`}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md },
  heading: { gap: space.xs },
  title: { ...type.bodyBold, color: color.text },
  text: { ...type.body, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
});
