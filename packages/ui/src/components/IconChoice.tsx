/**
 * IconChoice — one answer out of two to four, each a large tile with a picture, its name and one
 * short line on what picking it means ("Cacat dari supplier", "Dapat diklaim ke supplier"). For a
 * question whose answer has a consequence a person should see before saving, asked of people who
 * read slowly: the picture carries the meaning, the words confirm it.
 *
 * The tiles stand one under the other, each the full width: picture, words, then the check's place,
 * so a long name wraps inside its own tile and two answers never sit at different heights. The
 * picked tile is tinted, drawn with a heavier outline and marked with a check: shape as well as
 * colour. The heavier outline takes its width from the padding and the check has its place kept,
 * so picking moves nothing.
 */
import { Fragment, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { usePop, usePressScale } from '../motion.js';
import { Text } from '../text.js';
import { border, color, radius, size, space, touch, type } from '../tokens.js';
import { Icon, type IconName } from './Icon.js';

export interface IconChoiceOption<V extends string> {
  readonly value: V;
  readonly icon: IconName;
  /** Already-localized. */
  readonly label: string;
  /** Already-localized: what picking this means, in a few words. */
  readonly hint: string;
  /** What picking this asks next, drawn right under its tile while it is the answer. */
  readonly next?: ReactNode;
}

export interface IconChoiceProps<V extends string> {
  /** Already-localized: the question, read out for the group. */
  readonly label: string;
  readonly options: readonly IconChoiceOption<V>[];
  /** Null until one is picked: neither tile is drawn as the answer. */
  readonly value: V | null;
  readonly onChange: (value: V) => void;
  readonly testID?: string | undefined;
}

const PAD = space.md;
const CHECK = size.iconChip + space.xs;

const styles = StyleSheet.create({
  group: { gap: space.sm, alignSelf: 'stretch' },
  question: { ...type.caption, color: color.textMuted },
  column: { gap: touch.gap },
  tile: {
    minHeight: touch.primary,
    borderRadius: radius.md,
    borderWidth: border.hairline,
    borderColor: color.border,
    backgroundColor: color.surface,
    padding: PAD + border.focus - border.hairline,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  picked: {
    borderWidth: border.focus,
    borderColor: color.info,
    backgroundColor: color.infoBg,
    padding: PAD,
  },
  words: { flex: 1, gap: space.xs / 2 },
  // No lineHeight on the name: Android 15+ drops the last word of a one-line label that has one.
  name: { fontSize: type.body.fontSize, fontWeight: '600', color: color.text },
  hint: { ...type.caption, color: color.textMuted },
  pickedText: { color: color.info },
  checkPlace: { width: CHECK, height: CHECK },
  check: {
    width: CHECK,
    height: CHECK,
    borderRadius: radius.full,
    backgroundColor: color.info,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

function Picked(): React.JSX.Element {
  const pop = usePop();
  return (
    <Animated.View style={[styles.check, pop]}>
      <Icon name="check" size={size.iconChip} color={color.surface} />
    </Animated.View>
  );
}

function Tile<V extends string>({
  option,
  picked,
  onPress,
  testID,
}: {
  readonly option: IconChoiceOption<V>;
  readonly picked: boolean;
  readonly onPress: () => void;
  readonly testID: string;
}): React.JSX.Element {
  const press = usePressScale();
  return (
    <Animated.View style={press.style}>
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: picked }}
        accessibilityLabel={`${option.label}. ${option.hint}`}
        onPress={onPress}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[styles.tile, picked ? styles.picked : null]}
        testID={testID}
      >
        <Icon
          name={option.icon}
          size={size.iconState}
          color={picked ? color.info : color.textMuted}
        />
        <View style={styles.words}>
          <Text style={[styles.name, picked ? styles.pickedText : null]}>{option.label}</Text>
          <Text style={[styles.hint, picked ? styles.pickedText : null]}>{option.hint}</Text>
        </View>
        <View style={styles.checkPlace}>{picked ? <Picked /> : null}</View>
      </Pressable>
    </Animated.View>
  );
}

export function IconChoice<V extends string>({
  label,
  options,
  value,
  onChange,
  testID = 'ui.iconChoice',
}: IconChoiceProps<V>): React.JSX.Element {
  return (
    <View style={styles.group} testID={testID}>
      <Text style={styles.question}>{label}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.column}>
        {options.map((option) => (
          <Fragment key={option.value}>
            <Tile
              option={option}
              picked={option.value === value}
              onPress={() => onChange(option.value)}
              testID={`${testID}.${option.value}`}
            />
            {option.value === value ? option.next : null}
          </Fragment>
        ))}
      </View>
    </View>
  );
}
