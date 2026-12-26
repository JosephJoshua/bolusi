/**
 * QuantityStepper — how many of something: a minus button, the number, a plus button, as in a
 * shopping cart. Most counts are 1 or 2, so the buttons do the work; the number itself is also a
 * field for a count of 40 that nobody wants to tap out. The label sits above, as on every field.
 * With `onInvalid` it may stand empty, and anything typed that is no number up to `max` (a scanned
 * barcode) stays in the field and is reported, never turned into the nearest number.
 */
import { useEffect, useState } from 'react';
import { CoachedPressable, useCoachTarget, useTypedAnswer } from '../coach.js';
import { Text, NativeTextInput as RNTextInput } from '../text.js';
import { StyleSheet, View } from 'react-native';

import { border, color, numeric, radius, size, space, touch, type } from '../tokens.js';
import { Icon } from './Icon.js';

export interface QuantityStepperProps {
  /** Already-localized, above the control. */
  readonly label: string;
  /**
   * False where the row already says what is counted (a cart line under its item's name): the
   * label then only names the field for a screen reader.
   */
  readonly labelShown?: boolean | undefined;
  /** Null while the field is empty or holds no usable number (`onInvalid`). */
  readonly value: number | null;
  readonly onChange: (value: number) => void;
  /** Told what the field holds instead: `''` once emptied. */
  readonly onInvalid?: ((typed: string) => void) | undefined;
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  /** Already-localized accessible names for the two buttons ("Kurangi", "Tambah"). */
  readonly decreaseLabel: string;
  readonly increaseLabel: string;
  /**
   * Already-localized: what to say when a typed number was changed to the most or least allowed
   * ("Paling banyak 4."). Screens pass screen-kit's `limitText`.
   */
  readonly limitLabel: (limit: number, kind: 'most' | 'least') => string;
  /** Already-localized, under the control (what is in stock). */
  readonly caption?: string | undefined;
  /**
   * `warning`: the caption is something to act on ("Kurang 2" needs a reason); `danger`: what is
   * typed cannot be used.
   */
  readonly captionTone?: 'muted' | 'warning' | 'danger' | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  label: { ...type.caption, color: color.textMuted, marginBottom: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  button: {
    width: touch.min,
    height: touch.min,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // At its limit the button keeps its outline and only its sign goes grey, so it reads as "can't go
  // further" rather than as a broken control.
  disabled: { backgroundColor: color.surfaceAlt },
  // A fixed width: the browser would otherwise size the field for twenty characters.
  input: {
    ...type.heading,
    width: size.stepperValue,
    // Grows with a large font instead of clipping the number.
    minHeight: touch.min,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: color.surfaceAlt,
    color: color.text,
    textAlign: 'center',
    ...numeric,
  },
  caption: { ...type.caption, color: color.textMuted, marginTop: space.xs },
  captionWarning: { color: color.warning, fontWeight: '600' },
  captionDanger: { color: color.danger, fontWeight: '600' },
});

export function QuantityStepper({
  label,
  labelShown = true,
  value,
  onChange,
  onInvalid,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  decreaseLabel,
  increaseLabel,
  limitLabel,
  caption,
  captionTone = 'muted',
  testID = 'ui.quantityStepper',
}: QuantityStepperProps): React.JSX.Element {
  // What is typed, kept apart from the value so a field cleared to retype is not forced back to min.
  const shown = value === null ? '' : String(value);
  const [text, setText] = useState(shown);
  const mayBeEmpty = onInvalid !== undefined;
  useEffect(() => {
    // Null leaves what was typed in place, for the person to correct.
    if (value === null) return;
    setText((current) =>
      current === '' && value === min && !mayBeEmpty ? current : String(value),
    );
  }, [value, min, mayBeEmpty]);
  // Which limit the last typed number was changed to, until the count changes again.
  const [limited, setLimited] = useState<'most' | 'least' | null>(null);
  // Asked about once the pressing rests, so a lesson does not move on in the middle of it.
  const answer = { filled: useTypedAnswer(shown, true), value: shown };
  const coached = useCoachTarget(testID, { ...answer, plain: true });
  const clamp = (next: number): number => Math.min(max, Math.max(min, next));
  const step = (by: number): void => {
    setLimited(null);
    onChange(clamp((value ?? min) + by));
  };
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
          onPress={() => step(-1)}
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
          onChangeText={(typed) => {
            const digits = typed.replace(/[^0-9]/g, '');
            if (onInvalid !== undefined) {
              setText(typed);
              if (digits === '' || digits !== typed.trim() || Number(digits) > max)
                onInvalid(typed.trim());
              else onChange(Math.max(min, Number(digits)));
              return;
            }
            if (digits === '') {
              setText('');
              setLimited(null);
              return;
            }
            // Out of range shows the nearest allowed number at once, so the box never reads
            // "0" while the value is 1. The change is said under it, never made silently.
            const wanted = Number(digits);
            const next = clamp(wanted);
            setLimited(wanted > next ? 'most' : wanted < next ? 'least' : null);
            setText(String(next));
            onChange(next);
          }}
          // Left empty, the count it still has shows again: leaving the field changes nothing, so a
          // press on a save beside it saves what is on the screen.
          onBlur={() => {
            if (text === '' && onInvalid === undefined) setText(shown);
          }}
          selectTextOnFocus
          style={styles.input}
          testID={`${testID}.input`}
        />
        <CoachedPressable
          {...answer}
          accessibilityRole="button"
          accessibilityLabel={increaseLabel}
          accessibilityState={{ disabled: !canIncrease }}
          disabled={!canIncrease}
          onPress={() => step(1)}
          style={[styles.button, canIncrease ? null : styles.disabled]}
          testID={`${testID}.increase`}
        >
          <Icon
            name="add"
            size={size.iconInline}
            color={canIncrease ? color.text : color.textDisabled}
          />
        </CoachedPressable>
      </View>
      {limited === null ? null : (
        <Text
          style={[styles.caption, styles.captionWarning]}
          accessibilityLiveRegion="polite"
          testID={`${testID}.limited`}
        >
          {limitLabel(limited === 'most' ? max : min, limited)}
        </Text>
      )}
      {/* The limit says it better than a quiet "Dikirim 2" under it. */}
      {caption === undefined || (limited !== null && captionTone === 'muted') ? null : (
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
