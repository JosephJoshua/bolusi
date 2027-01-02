/**
 * SearchField — the search box at the top of a list. The one field without a visible label: the
 * magnifier and the placeholder already say what it is and what it searches, so a "Search" caption
 * above it would only repeat them (§3.2's always-visible label exists so a typed value keeps its
 * meaning; a search box's value IS the query). Screen readers still get `accessibilityLabel`.
 *
 * A clear button appears once something is typed, so going back to the whole list is one tap.
 *
 * The placeholder is drawn by us, not the input, so it wraps: at a large font "Cari nama, no. HP,
 * no. servisan" does not fit one line, and an input's own placeholder was cut to "Cari nama, no.
 * HP, no. ser", which no longer says what can be searched. The input stays one line.
 *
 * A list that can be searched by scanning a code puts "Pindai" beside the field (`scan`), so it
 * takes no row of its own. Where the phone's room at the person's text size is short, the chip
 * draws its icon alone, so the placeholder keeps one line beside it. A list typed in from paper
 * may also be filled from a photo of it (`photo`), a second chip beside the first.
 */
import { useCoachTarget, useTypedAnswer } from '../coach.js';
import { NativeTextInput as RNTextInput, Text } from '../text.js';
import { type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useRevealOnFocus } from '../shell/keyboard.js';
import { border, color, radius, size, space, touch, type } from '../tokens.js';
import { useViewport } from '../viewport.js';
import { ActionChip } from './ActionChip.js';
import { Icon } from './Icon.js';

interface BesideAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string | undefined;
}

export interface SearchFieldProps {
  readonly value: string;
  readonly onChangeText: (value: string) => void;
  /** Already-localized: what can be searched, e.g. "Cari nama, no. HP, no. servisan". */
  readonly placeholder: string;
  /** Already-localized: what a screen reader announces for the field. */
  readonly accessibilityLabel: string;
  /** Already-localized: the clear button's announced name. */
  readonly clearLabel: string;
  /** A scan beside the field ("Pindai"); its label is already localized. */
  readonly scan?: BesideAction | undefined;
  /** Fill the list from a photo ("Isi dari foto"), beside the scan; label already localized. */
  readonly photo?: BesideAction | undefined;
  /** A 48 dp way to search without typing (scan a barcode), inside the end of the empty field. */
  readonly trailing?: ReactNode;
  readonly testID?: string | undefined;
  /** Focus the field as it appears: a screen that is only this search. */
  readonly autoFocus?: boolean | undefined;
  /** The person went to the field, before typing anything. */
  readonly onFocus?: (() => void) | undefined;
  /** The keyboard's search key, or Enter. */
  readonly onSubmit?: (() => void) | undefined;
}

/**
 * Phone widths, in dp at the person's text size, below which "Pindai" beside the field would wrap
 * the field's placeholder: a 360 dp phone at 1.15x text and narrower.
 */
const ROOM_FOR_SCAN_WORDS = 330;

/** What is left inside the outline, so the box is as tall as the buttons beside it. */
const INNER = touch.min - 2 * border.hairline;

const styles = StyleSheet.create({
  box: {
    minHeight: touch.min,
    borderRadius: radius.full,
    borderWidth: border.hairline,
    borderColor: color.surfaceAlt,
    backgroundColor: color.surfaceAlt,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: space.md,
  },
  // The field's height is the placeholder's while it shows (one or more lines), else one line.
  field: { flex: 1, minHeight: INNER, marginLeft: space.sm, justifyContent: 'center' },
  placeholder: { ...type.bodySm, color: color.textMuted, paddingVertical: space.sm },
  input: {
    ...type.bodySm,
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    // No platform padding, so typed text starts where the placeholder does.
    paddingHorizontal: 0,
    paddingVertical: 0,
    textAlignVertical: 'center',
    color: color.text,
    // Focus shows on the pill (below). Solid at zero width: a browser draws an `auto` outline at
    // any width, a square ring inside the pill (web build).
    outlineStyle: 'solid',
    outlineWidth: 0,
  },
  focused: { borderColor: color.primary },
  clear: {
    width: touch.min,
    // Over the outline, so the target keeps its floor without making the box taller.
    height: touch.min,
    marginVertical: -border.hairline,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Keeps the text from running under the rounded end when there is no clear button.
  endPad: { width: space.lg },
  withScan: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  fieldBeside: { flex: 1 },
});

export function SearchField({
  value,
  onChangeText,
  placeholder,
  accessibilityLabel,
  clearLabel,
  scan,
  photo,
  testID = 'ui.searchField',
  autoFocus,
  onFocus,
  onSubmit,
  trailing,
}: SearchFieldProps): React.JSX.Element {
  const { width, textScale } = useViewport();
  const field = (
    <Field
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      accessibilityLabel={accessibilityLabel}
      clearLabel={clearLabel}
      testID={testID}
      autoFocus={autoFocus}
      onFocus={onFocus}
      onSubmit={onSubmit}
      trailing={trailing}
    />
  );
  if (scan === undefined && photo === undefined) return field;
  // Two chips beside the field leave room for their words only on a wide screen.
  const room = (scan === undefined || photo === undefined ? 1 : 2) * ROOM_FOR_SCAN_WORDS;
  const labelShown = width / textScale >= room;
  return (
    <View style={styles.withScan}>
      <View style={styles.fieldBeside}>{field}</View>
      {/* A chip holds to its row's top; this centres it on the field. */}
      {scan === undefined ? null : (
        <View>
          <ActionChip
            label={scan.label}
            icon="scan"
            onPress={scan.onPress}
            labelShown={labelShown}
            besideField
            testID={scan.testID ?? `${testID}.scan`}
          />
        </View>
      )}
      {photo === undefined ? null : (
        <View>
          <ActionChip
            label={photo.label}
            icon="camera"
            onPress={photo.onPress}
            labelShown={labelShown}
            besideField
            testID={photo.testID ?? `${testID}.photo`}
          />
        </View>
      )}
    </View>
  );
}

function Field({
  value,
  onChangeText,
  placeholder,
  accessibilityLabel,
  clearLabel,
  testID,
  autoFocus,
  onFocus,
  onSubmit,
  trailing,
}: Omit<SearchFieldProps, 'scan' | 'testID'> & { readonly testID: string }): React.JSX.Element {
  const reveal = useRevealOnFocus();
  const [focused, setFocused] = useState(false);
  const coached = useCoachTarget(testID, {
    filled: useTypedAnswer(value, focused),
    value,
    field: true,
  });
  return (
    <View ref={coached} testID={testID} style={[styles.box, focused ? styles.focused : null]}>
      <Icon name="search" size={size.iconInline} color={color.textMuted} />
      <View style={styles.field}>
        {value === '' ? (
          <Text
            style={styles.placeholder}
            // The input's accessibilityLabel already says what it searches.
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID={`${testID}.placeholder`}
          >
            {placeholder}
          </Text>
        ) : null}
        <RNTextInput
          ref={reveal.ref}
          onFocus={() => {
            setFocused(true);
            reveal.onFocus();
            onFocus?.();
          }}
          onBlur={() => setFocused(false)}
          testID={`${testID}.field`}
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={placeholder}
          value={value}
          onChangeText={onChangeText}
          returnKeyType="search"
          onSubmitEditing={onSubmit}
          autoCorrect={false}
          autoFocus={autoFocus}
          style={styles.input}
        />
      </View>
      {value === '' ? (
        (trailing ?? <View style={styles.endPad} />)
      ) : (
        <Pressable
          testID={`${testID}.clear`}
          accessibilityRole="button"
          accessibilityLabel={clearLabel}
          onPress={() => onChangeText('')}
          style={styles.clear}
        >
          <Icon name="clear" size={size.iconInline} color={color.textMuted} />
        </Pressable>
      )}
    </View>
  );
}
