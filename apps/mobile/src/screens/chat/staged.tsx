/** What waits above the field to go with the message, and the cross in its corner that drops it. */
import { Icon, border, color, radius, size, space, touch } from '@bolusi/ui';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

/** A small disc in the corner, so what it stands on stays plain to see; the finger has more room. */
export function StagedRemove({
  label,
  onPress,
  testID,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.remove}
      testID={testID}
    >
      <View style={styles.disc}>
        <Icon name="close" size={size.iconChip} color={color.text} />
      </View>
    </Pressable>
  );
}

/** A video, a document or a record: one card whatever it holds. */
export function StagedCard({
  children,
  remove,
}: {
  readonly children: ReactNode;
  readonly remove: React.ComponentProps<typeof StagedRemove>;
}): React.JSX.Element {
  return (
    <View style={styles.card} testID="chat-staged">
      {children}
      <StagedRemove {...remove} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    marginTop: space.sm,
    paddingVertical: space.sm,
    paddingLeft: space.md,
    // The words end before the cross.
    paddingRight: space.xl + space.md,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
  },
  remove: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: touch.min,
    height: touch.min,
    alignItems: 'flex-end',
    padding: space.xs,
  },
  disc: {
    width: space.xl,
    height: space.xl,
    borderRadius: radius.full,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
