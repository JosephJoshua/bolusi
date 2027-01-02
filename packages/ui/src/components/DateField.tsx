/**
 * DateField: a date chosen on a calendar, never typed. The field shows the day as people say it
 * ("Kemarin", "14 Des"); a tap opens the month under it, in the page's own flow (no sheet over the
 * screen, §3.10), and a tap on a day chooses it and closes the month again. Days outside `min`–`max`
 * show but cannot be chosen, and the arrows stop at the months that have none.
 *
 * The month, its weeks and the bounds are the PC's too (calendar.ts), on the store's clock. The words
 * come in as props; screens use the modules' `DayField`, which fills them.
 *
 * LARGE FONT: seven equal columns share the width; a day number is at most two digits, so it fits a
 * column at any text scale the app supports. A row is as tall as its text needs, never less than a
 * touch target.
 */
import {
  calendarWeeks,
  monthAllowed,
  monthName,
  monthOf,
  monthTitle,
  shiftMonth,
  weekdayNames,
  type CalendarMonth,
} from '@bolusi/i18n';
import { useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { useEntrance } from '../motion.js';
import { useRevealOnMount } from '../shell/keyboard.js';
import { Text } from '../text.js';
import { border, color, radius, size, space, touch, type } from '../tokens.js';
import { Icon } from './Icon.js';

export interface DateFieldLabels {
  /** Shown while no day is chosen: "Pilih tanggal". */
  readonly choose: string;
  readonly previous: string;
  readonly next: string;
  /** Present ⇒ a year row over the month's, for a day that may be years back. */
  readonly years?: { readonly previous: string; readonly next: string } | undefined;
}

export interface DateFieldProps {
  /** Already-localized. Always shown above the field. */
  readonly label: string;
  /** The chosen day's start on the store's clock, or null while none is chosen. */
  readonly value: number | null;
  readonly onChange: (day: number) => void;
  /** The earliest and latest days that may be chosen (any instant in them). */
  readonly min?: number | null | undefined;
  readonly max?: number | null | undefined;
  /** Days between them that cannot be chosen either. */
  readonly closed?: ((day: number) => boolean) | undefined;
  /** "Now", for today's ring: the screen's clock. */
  readonly now: number;
  /** How a day reads on its own ("Kemarin", "14 Des"). */
  readonly say: (at: number) => string;
  /** Already-localized. */
  readonly labels: DateFieldLabels;
  /** Already-localized. Present ⇒ danger outline and the message under the field. */
  readonly errorMessage?: string | undefined;
  readonly disabled?: boolean | undefined;
  /** Shows the month at once, for a field that appears because the person asked for another day. */
  readonly startOpen?: boolean | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  field: {
    minHeight: touch.primary,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.fieldBorder,
    backgroundColor: color.surface,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  fieldOpen: { borderColor: color.primary },
  fieldError: { borderColor: color.danger },
  value: { ...type.body, color: color.text, flex: 1 },
  placeholder: { ...type.body, color: color.textMuted, flex: 1 },
  month: {
    marginTop: space.sm,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
    padding: space.sm,
  },
  head: { flexDirection: 'row', alignItems: 'center' },
  arrow: {
    minWidth: touch.min,
    minHeight: touch.min,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  title: { ...type.bodyBold, color: color.text, flex: 1, textAlign: 'center' },
  week: { flexDirection: 'row' },
  weekday: {
    ...type.caption,
    color: color.textMuted,
    flex: 1,
    textAlign: 'center',
    paddingVertical: space.xs,
  },
  cell: { flex: 1, padding: 2 },
  day: {
    minHeight: touch.min,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayToday: { borderWidth: 2, borderColor: color.primary },
  daySelected: { backgroundColor: color.primary },
  dayPressed: { backgroundColor: color.surfaceAlt },
  dayText: { ...type.body, color: color.text, textAlign: 'center' },
  dayTextSelected: { ...type.bodyBold, color: color.onPrimary },
  dayTextDisabled: { color: color.textDisabled },
  errorRow: { flexDirection: 'row', alignItems: 'center', marginTop: space.xs },
  errorText: { ...type.bodySm, color: color.danger, marginLeft: space.xs, flex: 1 },
});

export function DateField({
  label,
  value,
  onChange,
  min,
  max,
  closed,
  now,
  say,
  labels,
  errorMessage,
  disabled = false,
  startOpen = false,
  testID = 'ui.dateField',
}: DateFieldProps): React.JSX.Element {
  const [open, setOpen] = useState(startOpen);
  const shown = value === null ? null : say(value);
  return (
    <View testID={testID}>
      <Text style={styles.label}>{label}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${shown ?? labels.choose}`}
        accessibilityState={{ expanded: open, disabled }}
        disabled={disabled}
        onPress={() => setOpen((was) => !was)}
        style={[
          styles.field,
          open ? styles.fieldOpen : null,
          errorMessage === undefined ? null : styles.fieldError,
        ]}
        testID={`${testID}.field`}
      >
        <Icon name="calendar" size={22} color={disabled ? color.textDisabled : color.textMuted} />
        <Text style={shown === null ? styles.placeholder : styles.value} testID={`${testID}.value`}>
          {shown ?? labels.choose}
        </Text>
        <Icon name={open ? 'collapse' : 'expand'} size={22} color={color.textMuted} />
      </Pressable>
      {open ? (
        <MonthCalendar
          value={value}
          min={min}
          max={max}
          closed={closed}
          now={now}
          say={say}
          labels={labels}
          onChoose={(day) => {
            onChange(day);
            setOpen(false);
          }}
          testID={`${testID}.month`}
        />
      ) : null}
      {errorMessage === undefined ? null : (
        <View style={styles.errorRow}>
          <Icon name="warning" size={size.iconChip} color={color.danger} />
          <Text style={styles.errorText} testID={`${testID}.error`}>
            {errorMessage}
          </Text>
        </View>
      )}
    </View>
  );
}

/** The month alone, for a screen whose day is not a form field (a list paged by day). */
export function MonthCalendar({
  value,
  min,
  max,
  closed,
  now,
  say,
  labels,
  onChoose,
  testID,
}: {
  readonly value: number | null;
  readonly min?: number | null | undefined;
  readonly max?: number | null | undefined;
  readonly closed?: ((day: number) => boolean) | undefined;
  readonly now: number;
  readonly say: (at: number) => string;
  readonly labels: DateFieldLabels;
  readonly onChoose: (day: number) => void;
  readonly testID: string;
}): React.JSX.Element {
  const bounds = { min, max, closed };
  // A field low on the screen opens its month behind the bottom action.
  const { anchorRef, onLayout } = useRevealOnMount();
  // Opens on the chosen day's month, else this month, else the nearest month that has a day.
  const [month, setMonth] = useState<CalendarMonth>(() => {
    const start = monthOf(value ?? now);
    if (monthAllowed(start, bounds)) return start;
    return monthOf(max != null && (value ?? now) > max ? max : (min ?? now));
  });
  const entrance = useEntrance({ from: 'above' });
  const { years } = labels;
  const arrow = (
    at: 'previousYear' | 'previous' | 'next' | 'nextYear',
    label: string,
    months: number,
  ) => {
    const to = shiftMonth(month, months);
    const allowed = monthAllowed(to, bounds);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !allowed }}
        disabled={!allowed}
        onPress={() => setMonth(to)}
        style={({ pressed }) => [styles.arrow, pressed ? styles.dayPressed : null]}
        testID={`${testID}.${at}`}
      >
        <Icon
          name={months < 0 ? 'previous' : 'next'}
          size={28}
          color={allowed ? color.text : color.textDisabled}
        />
      </Pressable>
    );
  };
  return (
    <Animated.View
      ref={anchorRef}
      onLayout={onLayout}
      style={[styles.month, entrance]}
      testID={testID}
    >
      {years === undefined ? null : (
        <View style={styles.head}>
          {arrow('previousYear', years.previous, -12)}
          <Text style={styles.title} testID={`${testID}.year`}>
            {String(month.year)}
          </Text>
          {arrow('nextYear', years.next, 12)}
        </View>
      )}
      <View style={styles.head}>
        {arrow('previous', labels.previous, -1)}
        <Text style={styles.title} accessibilityRole="header" testID={`${testID}.title`}>
          {years === undefined ? monthTitle(month) : monthName(month)}
        </Text>
        {arrow('next', labels.next, 1)}
      </View>
      <View style={styles.week}>
        {weekdayNames().map((name) => (
          <Text key={name} style={styles.weekday}>
            {name}
          </Text>
        ))}
      </View>
      {calendarWeeks(month, { ...bounds, value, now }).map((week, row) => (
        <View key={row} style={styles.week}>
          {week.map((cell, column) =>
            cell === null ? (
              <View key={`empty-${String(column)}`} style={styles.cell} />
            ) : (
              <View key={cell.at} style={styles.cell}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={say(cell.at)}
                  accessibilityState={{ selected: cell.selected, disabled: cell.disabled }}
                  aria-selected={cell.selected}
                  disabled={cell.disabled}
                  onPress={() => onChoose(cell.at)}
                  style={({ pressed }) => [
                    styles.day,
                    cell.today ? styles.dayToday : null,
                    cell.selected ? styles.daySelected : pressed ? styles.dayPressed : null,
                  ]}
                  testID={`${testID}.day.${String(cell.day)}`}
                >
                  <Text
                    style={[
                      styles.dayText,
                      cell.selected ? styles.dayTextSelected : null,
                      cell.disabled ? styles.dayTextDisabled : null,
                    ]}
                  >
                    {String(cell.day)}
                  </Text>
                </Pressable>
              </View>
            ),
          )}
        </View>
      ))}
    </Animated.View>
  );
}
