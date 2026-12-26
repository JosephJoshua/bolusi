/** "Untuk berapa lama?" on a phone: the months a store cost pays for (cost-months-form.tsx). */
import { SegmentedControl, Text, color, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { CostMonthsChoice } from '../cost-months-form.js';
import { tm } from '../i18n.js';

export function CostMonthsField({
  months,
  testID,
}: {
  /** Null where there is nothing to pick or read. */
  readonly months: CostMonthsChoice | null;
  readonly testID: string;
}): React.JSX.Element | null {
  if (months === null) return null;
  return (
    <View style={styles.gap}>
      <Text style={styles.label}>{tm('money.costMonths.label')}</Text>
      {months.lengths.length === 0 ? null : (
        <SegmentedControl
          options={months.lengths}
          value={months.length}
          onChange={months.setLength}
          size="compact"
          testID={`${testID}.months`}
        />
      )}
      {months.starts.length === 0 ? null : (
        <View style={styles.gap}>
          <Text style={styles.label}>{tm('money.costMonths.start')}</Text>
          <SegmentedControl
            options={months.starts}
            value={months.start}
            onChange={months.setStart}
            layout="scroll"
            size="compact"
            testID={`${testID}.monthsFrom`}
          />
        </View>
      )}
      {months.note === null ? null : (
        <Text style={styles.note} testID={`${testID}.monthsNote`}>
          {months.note}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  gap: { marginTop: space.lg },
  label: { ...type.caption, color: color.textMuted, marginBottom: space.sm },
  note: { ...type.bodySm, color: color.textMuted, marginTop: space.sm },
});
