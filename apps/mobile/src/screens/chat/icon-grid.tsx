/**
 * Things to press as equal cells, an icon over a short word: what can be added to a message, and
 * what is done most often with one. A list of the same rows would run past the bottom of a small
 * phone. The full words are read aloud.
 */
import { Icon, Text, color, radius, size, space, touch, type, type IconName } from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

export interface IconGridItem {
  readonly key: string;
  readonly icon: IconName;
  /** Short enough for its cell. */
  readonly label: string;
  /** Said by a screen reader where the short word leaves something out. */
  readonly spoken?: string | undefined;
  readonly onPress: () => void;
  readonly testID: string;
}

export function IconGrid({
  items,
  columns,
  testID,
}: {
  readonly items: readonly IconGridItem[];
  readonly columns: number;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <View style={styles.grid} testID={testID}>
      {items.map((item) => (
        <Pressable
          key={item.key}
          accessibilityRole="button"
          accessibilityLabel={item.spoken ?? item.label}
          onPress={item.onPress}
          style={({ pressed }) => [
            styles.cell,
            { width: `${100 / columns}%` },
            pressed ? styles.pressed : null,
          ]}
          testID={item.testID}
        >
          <View style={styles.disc}>
            <Icon name={item.icon} size={size.iconInline} color={color.primary} />
          </View>
          <Text style={styles.label}>{item.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  // Out to the sheet's edges by what a cell's word keeps from its neighbour.
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -space.sm, rowGap: space.sm },
  cell: { alignItems: 'center', gap: space.xs, paddingVertical: space.xs, borderRadius: radius.md },
  pressed: { backgroundColor: color.surfaceAlt },
  disc: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    backgroundColor: color.infoBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { ...type.caption, color: color.text, textAlign: 'center' },
});
