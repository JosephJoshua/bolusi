/** A warning line, as "Sering rusak" under a part being ordered (phone); nothing when `note` is null. */
import { Icon, Text, color, size, space, type } from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

export function FaultyNote({
  note,
  testID,
}: {
  readonly note: string | null;
  readonly testID: string;
}): React.JSX.Element | null {
  if (note === null) return null;
  return (
    <View style={styles.row} testID={testID}>
      <Icon name="warning" size={size.iconInline} color={color.warning} />
      <Text style={styles.text}>{note}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  text: { ...type.bodySm, color: color.warning, flexShrink: 1 },
});
