/**
 * A list's day on the phone: the day in the middle, an arrow either side, on one line at any font
 * size. Kas Riwayat and Riwayat penjualan page through store days with it. With `calendar`, a tap
 * on the day opens a month to go straight to another one.
 */
import { formatDay, t } from '@bolusi/i18n';
import { color, Icon, MonthCalendar, radius, size, space, Text, touch, type } from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

export interface DayStepperProps {
  /** "Hari ini", or the day's date. */
  readonly label: string;
  readonly previousLabel: string;
  readonly nextLabel: string;
  readonly onPrevious: () => void;
  /** Null on the last day there is (today). */
  readonly onNext: (() => void) | null;
  /** The day shown and today, the last one to pick. */
  readonly calendar?:
    | { readonly day: number; readonly today: number; readonly onPick: (day: number) => void }
    | undefined;
  readonly testID: string;
}

export function DayStepper({
  label,
  previousLabel,
  nextLabel,
  onPrevious,
  onNext,
  calendar,
  testID,
}: DayStepperProps): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const stepper = (
    <View style={styles.days}>
      <DayArrow
        icon="previous"
        label={previousLabel}
        onPress={onPrevious}
        testID={`${testID}.previous`}
      />
      {calendar === undefined ? (
        <Text style={styles.day} testID={`${testID}.day`}>
          {label}
        </Text>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${t('core.datePicker.choose')}`}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((was) => !was)}
          style={({ pressed }) => [styles.pick, pressed ? styles.pressed : null]}
          testID={`${testID}.pick`}
        >
          <Icon name="calendar" size={size.iconInline} color={color.primary} />
          <Text style={styles.picked} testID={`${testID}.day`}>
            {label}
          </Text>
        </Pressable>
      )}
      <DayArrow
        icon="next"
        label={nextLabel}
        onPress={onNext ?? (() => undefined)}
        disabled={onNext === null}
        testID={`${testID}.next`}
      />
    </View>
  );
  if (calendar === undefined || !open) return stepper;
  return (
    <View style={styles.open}>
      {stepper}
      <MonthCalendar
        key={calendar.day}
        value={calendar.day}
        max={calendar.today}
        now={calendar.today}
        say={(at) => formatDay(at, calendar.today)}
        labels={{
          choose: t('core.datePicker.choose'),
          previous: t('core.datePicker.previous'),
          next: t('core.datePicker.next'),
        }}
        onChoose={(day) => {
          setOpen(false);
          calendar.onPick(day);
        }}
        testID={`${testID}.month`}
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
    // The arrows, not their press area, stand on the content's edges.
    marginHorizontal: -(touch.min - size.iconInline) / 2,
  },
  day: { ...type.bodyBold, color: color.text, flex: 1, textAlign: 'center' },
  pick: {
    flex: 1,
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    borderRadius: radius.sm,
  },
  picked: { ...type.bodyBold, color: color.text, flexShrink: 1 },
  open: { marginBottom: space.md },
  arrow: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { backgroundColor: color.surfaceAlt },
});
