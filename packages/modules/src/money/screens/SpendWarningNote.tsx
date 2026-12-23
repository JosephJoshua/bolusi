// What spending this would do to the money expected (spend-check.ts), under what is spent.
import { color, numeric, space, Text, type } from '@bolusi/ui';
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
      <Text style={styles.lead}>{warning.lead}</Text>
      {warning.details.map((line) => (
        <Text key={line} style={styles.detail}>
          {line}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { gap: space.xs },
  lead: { ...type.bodySm, fontWeight: '600', color: color.warning, ...numeric },
  detail: { ...type.bodySm, color: color.textMuted, ...numeric },
});
