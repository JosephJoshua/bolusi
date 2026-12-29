/**
 * QuantityStepper — how many of something: a minus button, the number, a plus button, as in a
 * shopping cart. Most counts are 1 or 2, so the buttons do the work; the number itself is also a
 * field for a count of 40 that nobody wants to tap out. The label sits above, as on every field.
 * It draws the text it is given: screens use screen-kit's `QuantityStepper`, which decides what a
 * typed text means and holds the save back while it is no count.
 */
import { CoachedPressable, useCoachTarget, useTypedAnswer } from '../coach.js';
import { textWidth } from '../text-width.js';
import { Text, NativeTextInput as RNTextInput } from '../text.js';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { border, color, numeric, radius, size, space, touch, type } from '../tokens.js';
import { useViewport } from '../viewport.js';
import { Icon } from './Icon.js';

export interface QuantityStepperProps {
  /** Already-localized, above the control. */
  readonly label: string;
  /**
   * False where the row already says what is counted (a cart line under its item's name): the
   * label then only names the field for a screen reader.
   */
  readonly labelShown?: boolean | undefined;
  /** The count the form holds; null while there is none. */
  readonly value: number | null;
  /** What the field shows: the count, or what is typed on the way to one. */
  readonly text: string;
  readonly onChangeText: (typed: string) => void;
  readonly onBlur: () => void;
  readonly onStep: (by: number) => void;
  readonly min: number;
  readonly max: number;
  /** Already-localized accessible names for the two buttons ("Kurangi", "Tambah"). */
  readonly decreaseLabel: string;
  readonly increaseLabel: string;
  /** Already-localized: why the text cannot be used; the field turns red. */
  readonly problem?: string | null | undefined;
  /** Already-localized: the typed number was raised to the least allowed. */
  readonly raised?: string | null | undefined;
  /** Already-localized, under the control (what is in stock). */
  readonly caption?: string | undefined;
  /**
   * `warning`: the caption is something to act on ("Kurang 2" needs a reason); `danger`: what is
   * typed cannot be used.
   */
  readonly captionTone?: 'muted' | 'warning' | 'danger' | undefined;
  /** What else is done with the line it counts ("Hapus"), at the end of the buttons' row. */
  readonly action?: ReactNode;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  button: {
    flexShrink: 0,
    width: touch.min,
    height: touch.min,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  action: { marginLeft: 'auto', flexShrink: 0 },
  // At its limit the button keeps its outline and only its sign goes grey, so it reads as "can't go
  // further" rather than as a broken control.
  disabled: { backgroundColor: color.surfaceAlt },
  // Its width is `fieldWidth`: the browser would otherwise size it for twenty characters. A code typed
  // by mistake, wider than the row, takes the room there is.
  input: {
    ...type.heading,
    flexShrink: 1,
    minWidth: 0,
    // Grows with a large font instead of clipping the number.
    minHeight: touch.min,
    paddingHorizontal: space.md,
    borderRadius: radius.sm,
    backgroundColor: color.surfaceAlt,
    color: color.text,
    textAlign: 'center',
    borderWidth: border.hairline,
    borderColor: color.surfaceAlt,
    ...numeric,
  },
  inputWrong: { borderColor: color.danger },
  caption: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  captionWarning: { color: color.warning, fontWeight: '600' },
  captionDanger: { color: color.danger, fontWeight: '600' },
});

/** Wide enough for the whole number: a count with a digit out of sight reads as another count. */
export function fieldWidth(text: string, textScale: number): number {
  // Tabular figures: every digit is as wide as a zero.
  const digits = textWidth(text.replace(/\d/g, '0'), type.heading, textScale);
  return Math.max(size.stepperValue, digits + 2 * (space.md + border.hairline));
}

export function QuantityStepper({
  label,
  labelShown = true,
  value,
  text,
  onChangeText,
  onBlur,
  onStep,
  min,
  max,
  decreaseLabel,
  increaseLabel,
  problem = null,
  raised = null,
  caption,
  captionTone = 'muted',
  action,
  testID = 'ui.quantityStepper',
}: QuantityStepperProps): React.JSX.Element {
  const { textScale } = useViewport();
  const shown = value === null ? '' : String(value);
  const said = problem ?? raised;
  // Asked about once the pressing rests, so a lesson does not move on in the middle of it.
  const answer = { filled: useTypedAnswer(shown, true), value: shown };
  const coached = useCoachTarget(testID, { ...answer, plain: true });
  const canDecrease = value !== null && value > min;
  const canIncrease = value === null || value < max;
  return (
    <View ref={coached} testID={testID} collapsable={false}>
      {labelShown ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.row}>
        <CoachedPressable
          {...answer}
          accessibilityRole="button"
          accessibilityLabel={decreaseLabel}
          accessibilityState={{ disabled: !canDecrease }}
          disabled={!canDecrease}
          onPress={() => onStep(-1)}
          style={[styles.button, canDecrease ? null : styles.disabled]}
          testID={`${testID}.decrease`}
        >
          <Icon
            name="decrease"
            size={size.iconInline}
            color={canDecrease ? color.text : color.textDisabled}
          />
        </CoachedPressable>
        <RNTextInput
          accessibilityLabel={label}
          keyboardType="number-pad"
          value={text}
          onChangeText={onChangeText}
          onBlur={onBlur}
          selectTextOnFocus
          style={[
            styles.input,
            { width: fieldWidth(text, textScale) },
            problem === null ? null : styles.inputWrong,
          ]}
          testID={`${testID}.input`}
        />
        <CoachedPressable
          {...answer}
          accessibilityRole="button"
          accessibilityLabel={increaseLabel}
          accessibilityState={{ disabled: !canIncrease }}
          disabled={!canIncrease}
          onPress={() => onStep(1)}
          style={[styles.button, canIncrease ? null : styles.disabled]}
          testID={`${testID}.increase`}
        >
          <Icon
            name="add"
            size={size.iconInline}
            color={canIncrease ? color.text : color.textDisabled}
          />
        </CoachedPressable>
        {action === undefined ? null : <View style={styles.action}>{action}</View>}
      </View>
      {said === null ? null : (
        <Text
          style={[styles.caption, problem === null ? styles.captionWarning : styles.captionDanger]}
          accessibilityLiveRegion="polite"
          testID={`${testID}.limited`}
        >
          {said}
        </Text>
      )}
      {/* It says it better than a quiet "Dikirim 2" under it. */}
      {caption === undefined || (said !== null && captionTone === 'muted') ? null : (
        <Text
          style={[
            styles.caption,
            captionTone === 'danger'
              ? styles.captionDanger
              : captionTone === 'warning'
                ? styles.captionWarning
                : null,
          ]}
          accessibilityLiveRegion={captionTone === 'danger' ? 'polite' : 'none'}
          testID={`${testID}.caption`}
        >
          {caption}
        </Text>
      )}
    </View>
  );
}
