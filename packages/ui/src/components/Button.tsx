/**
 * Button (design-system §3.1). Three variants × four mandatory states.
 *
 * There is deliberately NO `style` / `color` override prop. §1.1 fixes semantic meaning ("never
 * repurpose"), and an escape hatch is how a palette-closed system stops being closed: one screen
 * passes `color.danger` for emphasis and the meaning of red is gone app-wide. A new look = a new
 * variant = a design-system change first.
 */
import { Text } from '../text.js';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
} from 'react-native';

import { useCoachTarget } from '../coach.js';
import { usePressScale } from '../motion.js';
import { useFreshAction } from '../fresh-action.js';
import { border, color, radius, size as sizes, space, touch, type } from '../tokens.js';
import { Icon, type IconName } from './Icon.js';

export type ButtonVariant = 'primary' | 'secondary' | 'destructive';

export interface ButtonProps {
  /** Already-localized (§3 preamble: components never resolve labels). */
  readonly label: string;
  readonly onPress: () => void;
  /** The picture of the action, before its words: the one its row in a menu carries. */
  readonly icon?: IconName | undefined;
  readonly variant?: ButtonVariant | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * LOCAL work only. §4.2 is absolute: a button must never spin waiting for the network. If you
   * are reaching for `busy` because a request is in flight, the design is wrong — commands append
   * locally and return instantly (§4.1).
   */
  readonly busy?: boolean | undefined;
  /**
   * `compact` is for a secondary action among content (a row of status actions on a detail screen):
   * drawn 36 dp tall with its hit area padded to the 48 dp floor. The bottom action stays `regular`.
   */
  readonly size?: 'regular' | 'compact' | undefined;
  /**
   * Grow to the height of the row it sits in, so a pair whose other label wraps to two lines keeps
   * both buttons the same height.
   */
  readonly fill?: boolean | undefined;
  /** The name a screen reader says when the label alone does not say which row it acts on. */
  readonly accessibilityLabel?: string | undefined;
  readonly testID?: string | undefined;
}

const FILL = {
  primary: { default: color.primary, pressed: color.primaryPressed },
  secondary: { default: color.surface, pressed: color.surfaceAlt },
  destructive: { default: color.danger, pressed: color.dangerPressed },
} as const;

const LABEL_COLOR = {
  primary: color.onPrimary,
  secondary: color.primary,
  destructive: color.onDanger,
} as const;

const styles = StyleSheet.create({
  hidden: { opacity: 0 },
  spinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  base: {
    // minHeight, not height: a label that wraps to its second line grows the button instead of
    // touching its edges (a long store name at 1.3x font).
    minHeight: touch.primary,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  secondaryOutline: {
    borderWidth: border.hairline,
    borderColor: color.border,
  },
  compact: {
    minHeight: sizes.control,
    paddingVertical: 0,
    borderRadius: radius.full,
    paddingHorizontal: space.lg,
  },
  label: {
    ...type.bodyBold,
    textAlign: 'center',
    flexShrink: 1,
  },
  icon: { marginRight: space.sm },
  compactLabel: { ...type.bodySm, fontWeight: '600', textAlign: 'center' },
});

const COMPACT_SLOP = (touch.min - sizes.control) / 2;

const wrapStyles = StyleSheet.create({
  compactWrap: { paddingVertical: COMPACT_SLOP, marginVertical: -COMPACT_SLOP },
  fill: { flexGrow: 1 },
});

export function Button({
  label,
  onPress,
  icon,
  variant = 'primary',
  disabled = false,
  busy = false,
  size = 'regular',
  fill = false,
  accessibilityLabel,
  testID,
}: ButtonProps): React.JSX.Element {
  // In the bottom bar, the second tap of a double tap must not answer for the screen it lands on.
  const { fresh, tapped } = useFreshAction(`${testID ?? ''}|${label}`);
  const inert = disabled || busy || fresh;
  const compact = size === 'compact';
  const press = usePressScale(!inert);
  const coached = useCoachTarget(testID, { ready: !inert });

  return (
    // The scale lives on a wrapper because Pressable's style function cannot carry an animated value.
    // A compact button's wrapper reaches out over its hit slop (and gives the room back as margin):
    // Android drops touches outside a parent's bounds, which would cut the 48 dp target to 36.
    <Animated.View
      style={[compact ? wrapStyles.compactWrap : null, fill ? wrapStyles.fill : null, press.style]}
    >
      <Pressable
        ref={coached}
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? label}
        accessibilityState={{ disabled: inert, busy }}
        // Gate the handler here rather than leaning on Pressable's own `disabled` behaviour: an
        // unwired `onPress` is a fact a test can witness, and it is what stops a double-tap from
        // firing a second command in the frame before `busy` re-renders (§3.1).
        onPress={
          inert
            ? undefined
            : (event: GestureResponderEvent | undefined) => {
                tapped(event);
                onPress();
              }
        }
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        disabled={inert}
        // No Android ripple: Android draws it square past the rounded corners whatever the clipping,
        // which read as a box behind pill buttons. The pressed fill and the press scale say "pressed".
        hitSlop={compact ? { top: COMPACT_SLOP, bottom: COMPACT_SLOP } : undefined}
        style={({ pressed }) => [
          styles.base,
          compact ? styles.compact : null,
          fill ? wrapStyles.fill : null,
          variant === 'secondary' ? styles.secondaryOutline : null,
          // `disabled` wins over `busy` for fill: a disabled button is inert-looking, a busy one
          // keeps its identity while it works.
          {
            backgroundColor: disabled
              ? color.surfaceAlt
              : FILL[variant][pressed ? 'pressed' : 'default'],
          },
        ]}
      >
        {/* Width-stable by construction (§3.1): the label keeps its place while busy, hidden, and the
            spinner sits over it, so a button never shrinks to the spinner under the thumb. */}
        {icon === undefined ? null : (
          <View style={[styles.icon, busy && styles.hidden]}>
            <Icon
              name={icon}
              size={compact ? sizes.iconChip : sizes.iconInline}
              color={disabled ? color.textDisabled : LABEL_COLOR[variant]}
            />
          </View>
        )}
        <Text
          testID={testID === undefined ? undefined : `${testID}.label`}
          style={[
            compact ? styles.compactLabel : styles.label,
            { color: disabled ? color.textDisabled : LABEL_COLOR[variant] },
            busy && styles.hidden,
          ]}
        >
          {label}
        </Text>
        {busy ? (
          <View style={styles.spinner} pointerEvents="none">
            <ActivityIndicator
              testID={testID === undefined ? undefined : `${testID}.spinner`}
              color={disabled ? color.textDisabled : LABEL_COLOR[variant]}
            />
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}
