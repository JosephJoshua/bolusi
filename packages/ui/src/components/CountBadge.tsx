/**
 * How many a view or section holds ("Persetujuan" 3), as a small pill beside its label: the one way
 * a count shows, like the PC's tab counts. Never written into the label as "(3)".
 */
import { Text } from '../text.js';
import { Platform, StyleSheet, View } from 'react-native';

import { color, numeric, radius, space, type } from '../tokens.js';
import { useViewport } from '../viewport.js';

export interface CountBadgeProps {
  readonly count: number;
  /** On a selected (primary) pill: the badge inverts so it still reads. */
  readonly selected?: boolean | undefined;
  /** What waits unseen (unread messages): the count on the brand colour, to be noticed. */
  readonly unseen?: boolean | undefined;
  /** Unseen in a muted place: still a filled badge, in grey, so it reads as waiting but silent. */
  readonly silent?: boolean | undefined;
  /** Inside a line of text. A phone stands it on the text's baseline, so it drops to centre on it. */
  readonly inline?: boolean | undefined;
  /** As far as its digits grow with the system font: the scale its label stops at. */
  readonly maxScale?: number | undefined;
  readonly testID?: string | undefined;
}

/** A line's height, as a share of the font size: one digit's badge is a circle, never an oval. */
const LINE = 1.35;
/** How far its own digits stand above its bottom edge, as a share of the font size. */
const DROP = 0.27;
/** A browser stands the digits themselves on the baseline, so there it rises to the title's middle. */
const RISE = 0.15;

export function CountBadge({
  count,
  selected = false,
  unseen = false,
  silent = false,
  inline = false,
  maxScale,
  testID,
}: CountBadgeProps): React.JSX.Element {
  const viewport = useViewport();
  const textScale = Math.min(viewport.textScale, maxScale ?? Infinity);
  return (
    <View
      testID={testID}
      style={[
        styles.badge,
        inline
          ? {
              transform: [
                {
                  translateY: Math.round(
                    (Platform.OS === 'web' ? -RISE : DROP) * type.caption.fontSize * textScale,
                  ),
                },
              ],
            }
          : null,
        { minWidth: Math.ceil(LINE * type.caption.fontSize * textScale) },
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
        maxFontSizeMultiplier={maxScale}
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
    paddingHorizontal: space.xs,
    borderRadius: radius.full,
    alignItems: 'center',
  },
  // One line, no lineHeight, as a pill's label (Android 15+ drops words with one).
  text: { fontSize: type.caption.fontSize, fontWeight: '600' },
});
