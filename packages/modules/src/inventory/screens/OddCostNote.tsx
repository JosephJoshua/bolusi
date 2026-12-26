/** OddCostNote — said under a typed buy price that stands far from the item's last one. */
import { Icon, Text, color, size, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

export function OddCostNote({
  text,
  testID,
}: {
  readonly text: string | null;
  readonly testID: string;
}): React.JSX.Element | null {
  if (text === null) return null;
  return (
    <View style={styles.note} testID={testID}>
      <Icon name="warning" size={size.iconChip} color={color.warning} />
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.xs },
  text: { ...type.bodySm, color: color.warning, flexShrink: 1 },
});
