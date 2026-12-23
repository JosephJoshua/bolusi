// What spending this would do to the money expected (spend-check.ts), under what is spent.
import { color, Icon, numeric, size, space, Text, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import type { SpendWarning } from '../spend-check.js';

export function SpendWarningNote({
  warning,
  testID,
}: {
  readonly warning: SpendWarning;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.note} accessibilityLiveRegion="polite" testID={testID}>
      <View style={styles.icon}>
        <Icon name="warning" size={size.iconChip} color={color.warning} />
      </View>
      <View style={styles.lines}>
        <Text style={styles.lead}>{warning.lead}</Text>
        {warning.details.map((line) => (
          <Text key={line} style={styles.detail}>
            {line}
          </Text>
        ))}
        {warning.most === null ? null : <Text style={styles.most}>{warning.most}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', gap: space.sm },
  // Level with the first line of text.
  icon: { paddingTop: space.xs },
  lines: { flex: 1, gap: space.xs },
  most: { ...type.bodySm, fontWeight: '600', color: color.text, ...numeric },
  lead: { ...type.bodySm, fontWeight: '600', color: color.warning, ...numeric },
  detail: { ...type.bodySm, color: color.textMuted, ...numeric },
});
