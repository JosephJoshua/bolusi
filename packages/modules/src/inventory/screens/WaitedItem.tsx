/** "Ditunggu pelanggan" on an item's page: who waits for it (waited-item.tsx). */
import { color, Rows, space, Text, type } from '@bolusi/ui';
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
      <Rows>
        {waited.lines.map((line) => (
          <View key={line.key} style={styles.row}>
            <Text style={styles.label}>{line.label}</Text>
            <RecordName
              record={line.record}
              name={line.value}
              style={styles.value}
              testID={`${testID}.${line.key}`}
            />
          </View>
        ))}
      </Rows>
      {waited.onTheWay === null ? null : <Text style={styles.muted}>{waited.onTheWay}</Text>}
    </Section>
  );
}

const styles = StyleSheet.create({
  // As Stok di toko lain: what waits on the left, which on the right, a hairline between.
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  label: { ...type.bodySm, color: color.text, flex: 1 },
  value: { ...type.name, color: color.text },
  muted: { ...type.bodySm, color: color.textMuted },
});
