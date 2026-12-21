/**
 * How many a view or section holds ("Persetujuan" 3), as a small pill beside its label: the one way
 * a count shows, like the PC's tab counts. Never written into the label as "(3)".
 */
import { Text } from '../text.js';
import { StyleSheet, View } from 'react-native';

import { color, numeric, radius, size, space, type } from '../tokens.js';

export interface CountBadgeProps {
  readonly count: number;
  /** On a selected (primary) pill: the badge inverts so it still reads. */
  readonly selected?: boolean | undefined;
  /** What waits unseen (unread messages): the count on the brand colour, to be noticed. */
  readonly unseen?: boolean | undefined;
  /** Unseen in a muted place: still a filled badge, in grey, so it reads as waiting but silent. */
  readonly silent?: boolean | undefined;
  readonly testID?: string | undefined;
}

export function CountBadge({
  count,
  selected = false,
  unseen = false,
  silent = false,
  testID,
}: CountBadgeProps): React.JSX.Element {
  return (
    <View
      testID={testID}
      style={[
        styles.badge,
        {
          backgroundColor: unseen
            ? color.primary
            : silent
              ? color.textMuted
              : selected
                ? color.onPrimary
                : color.surfaceAlt,
        },
      ]}
    >
      <Text
        style={[
          styles.text,
          numeric,
          {
            color: unseen || silent ? color.onPrimary : selected ? color.primary : color.textMuted,
          },
        ]}
      >
        {String(count)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    minWidth: size.iconChip,
    paddingHorizontal: space.xs,
    borderRadius: radius.full,
    alignItems: 'center',
  },
  // One line, no lineHeight, as a pill's label (Android 15+ drops words with one).
  text: { fontSize: type.caption.fontSize, fontWeight: '600' },
});
