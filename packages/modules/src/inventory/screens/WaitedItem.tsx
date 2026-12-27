/** "Ditunggu pelanggan" on an item's page: who waits for it (waited-item.tsx). */
import { border, color, space, Text, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { RecordName } from '../../screen-kit/screens/record-name.js';
import { Section } from '../../screen-kit/screens/views.js';
import { ti } from '../i18n.js';
import { useWaitedItem } from '../waited-item.js';

export function WaitedItemSection({
  itemId,
  testID,
}: {
  readonly itemId: string;
  readonly testID: string;
}): React.JSX.Element | null {
  const waited = useWaitedItem(itemId);
  if (waited === null) return null;
  return (
    <Section title={ti('inventory.waited.title')} testID={testID}>
      <View>
        {waited.lines.map((line, index) => (
          <View key={line.key} style={index === 0 ? styles.row : [styles.row, styles.divided]}>
            <Text style={styles.label}>{line.label}</Text>
            <RecordName
              record={line.record}
              name={line.value}
              style={styles.value}
              testID={`${testID}.${line.key}`}
            />
          </View>
        ))}
        {waited.onTheWay === null ? null : <Text style={styles.muted}>{waited.onTheWay}</Text>}
      </View>
    </Section>
  );
}

const styles = StyleSheet.create({
  // As Stok di toko lain: what waits on the left, which on the right, a hairline between.
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  divided: { borderTopWidth: border.hairline, borderTopColor: color.border },
  label: { ...type.body, color: color.text, flex: 1 },
  value: { ...type.body, fontWeight: '600', color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
});
