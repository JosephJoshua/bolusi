/**
 * A list's day on the phone: the day in the middle, an arrow either side, on one line at any font
 * size. Kas Riwayat and Riwayat penjualan page through store days with it.
 */
import { color, Icon, radius, size, space, Text, touch, type } from '@bolusi/ui';
import { Pressable, StyleSheet, View } from 'react-native';

export interface DayStepperProps {
  /** "Hari ini", or the day's date. */
  readonly label: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly onPrevious: () => void;
  /** Null on the last day there is (today). */
  readonly onNext: (() => void) | null;
  readonly testID: string;
}

export function DayStepper({
  label,
  previousLabel,
  nextLabel,
  onPrevious,
  onNext,
  testID,
}: DayStepperProps): React.JSX.Element {
  return (
    <View style={styles.days}>
      <DayArrow
        icon="previous"
        label={previousLabel}
        onPress={onPrevious}
        testID={`${testID}.previous`}
      />
      <Text style={styles.day} testID={`${testID}.day`}>
        {label}
      </Text>
      <DayArrow
        icon="next"
        label={nextLabel}
        onPress={onNext ?? (() => undefined)}
        disabled={onNext === null}
        testID={`${testID}.next`}
      />
    </View>
  );
}

/** One step of the day pager: an arrow, named for whoever reads the screen aloud. */
function DayArrow({
  icon,
  label,
  onPress,
  disabled = false,
  testID,
}: {
  readonly icon: 'previous' | 'next';
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean | undefined;
  readonly testID: string;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.arrow, pressed && !disabled ? styles.pressed : null]}
      testID={testID}
    >
      <Icon
        name={icon}
        size={size.iconInline}
        color={disabled ? color.textDisabled : color.primary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  days: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: space.sm,
  },
  day: { ...type.bodyBold, color: color.text, flex: 1, textAlign: 'center' },
  arrow: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: color.surfaceAlt },
});
