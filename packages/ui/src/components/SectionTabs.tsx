/**
 * SectionTabs: a place's sections (Stok, Belanja, Kiriman) as underlined tabs right under the
 * header, drawn by `SegmentedControl` `layout="sections"`. Three looks say three things in every
 * place: an underlined word is where the person is, a filled pill is a view of the list, and a
 * tinted box is an answer in a form.
 *
 * It is the first thing in an `AppShell`'s content: it takes back the content's top padding and runs
 * through the gutter, so it reads as part of the header. Labels that would not all fit step down a
 * size first, so nothing waits out of sight; past that (a large font) the row scrolls sideways.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useCoachTarget } from '../coach.js';
import { bleedMargins, useBleed } from '../layout.js';
import { Text } from '../text.js';
import { textWidth } from '../text-width.js';
import { border, color, radius, size, space, touch, type } from '../tokens.js';
import { useViewport } from '../viewport.js';
import { ChipRow, RowOption } from './ChipRow.js';
import { CountBadge } from './CountBadge.js';
import { Icon } from './Icon.js';

export interface SectionTab<V extends string> {
  readonly value: V;
  /** Already-localized. */
  readonly label: string;
  /** What waits in the section. */
  readonly count?: number | undefined;
}

export interface SectionTabsProps<V extends string> {
  readonly options: readonly SectionTab<V>[];
  readonly value: V | null;
  readonly onChange: (value: V) => void;
  /** Opens the sections seldom picked in a sheet; it stays in sight at the end of the row. */
  readonly more?: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly testID: string;
}

/** Each side of a tab's words: with the next tab's, the gap between two words. */
const PAD = space.sm;
/** A count badge and its gap, at font scale 1. */
const COUNT = size.iconInline + space.xs;

const styles = StyleSheet.create({
  strip: {
    flexDirection: 'row',
    marginTop: -space.lg,
    borderBottomWidth: border.hairline,
    borderBottomColor: color.border,
  },
  // As wide as its tabs, so "Laporan" follows them; gives way, and scrolls, once they do not fit.
  scroller: { flexShrink: 1, minWidth: 0 },
  row: { paddingVertical: 0, gap: 0 },
  tab: {
    minHeight: touch.min,
    paddingHorizontal: PAD,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: space.xs,
  },
  more: { flexShrink: 0 },
  bar: {
    position: 'absolute',
    left: PAD,
    right: PAD,
    bottom: 0,
    height: border.tab,
    borderTopLeftRadius: radius.xs,
    borderTopRightRadius: radius.xs,
    backgroundColor: color.primary,
  },
  pressed: { backgroundColor: color.surfaceAlt },
  // No lineHeight: Android 15+ drops the last word of a one-line label that has one (RN #57110).
  label: { fontSize: type.name.fontSize, fontWeight: '600', color: color.textMuted },
  labelSmall: { fontSize: type.caption.fontSize },
  labelSelected: { color: color.primary },
});

/** The row's width with its labels at `fontSize`, from the letters, so it holds from the first frame. */
function rowWidth(
  labels: readonly { readonly label: string; readonly count?: number | undefined }[],
  fontSize: number,
  textScale: number,
): number {
  return labels.reduce(
    (sum, { label, count }) =>
      sum +
      2 * PAD +
      textWidth(label, { fontSize, fontWeight: '600' }, textScale) +
      (count === undefined ? 0 : COUNT * textScale),
    0,
  );
}

export function SectionTabs<V extends string>({
  options,
  value,
  onChange,
  more,
  testID,
}: SectionTabsProps<V>): React.JSX.Element {
  const gutter = useBleed();
  const { width: screen, textScale } = useViewport();
  const [width, setWidth] = useState(screen);
  const opened = useState(value)[0];
  // The words, not their press area, stand on the content's edge.
  const edge = { left: Math.max(0, gutter.left - PAD), right: Math.max(0, gutter.right - PAD) };
  const room =
    width -
    edge.left -
    edge.right -
    (more === undefined ? 0 : rowWidth([more], type.name.fontSize, textScale) + size.iconChip);
  const small = rowWidth(options, type.name.fontSize, textScale) > room;
  const label = [styles.label, small ? styles.labelSmall : null];
  return (
    <View
      style={[styles.strip, bleedMargins(gutter)]}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <View style={styles.scroller}>
        <ChipRow
          bleed={false}
          contentStyle={[
            styles.row,
            { paddingLeft: edge.left, paddingRight: more === undefined ? edge.right : 0 },
          ]}
          accessibilityRole="tablist"
          testID={testID}
        >
          {options.map((option) => {
            const selected = option.value === value;
            return (
              <RowOption
                key={option.value}
                selected={selected}
                justPicked={value !== opened}
                testID={`${testID}.${option.value}`}
                accessibilityRole="tab"
                accessibilityLabel={
                  option.count === undefined
                    ? option.label
                    : `${option.label} ${String(option.count)}`
                }
                accessibilityState={{ selected }}
                onPress={() => onChange(option.value)}
                style={({ pressed }) => [styles.tab, pressed ? styles.pressed : null]}
              >
                <Text style={[label, selected ? styles.labelSelected : null]}>{option.label}</Text>
                {option.count === undefined ? null : (
                  <CountBadge count={option.count} testID={`${testID}.${option.value}.count`} />
                )}
                {selected ? <View style={styles.bar} /> : null}
              </RowOption>
            );
          })}
        </ChipRow>
      </View>
      {more === undefined ? null : (
        <MoreTab {...more} small={small} end={edge.right} testID={`${testID}.more`} />
      )}
    </View>
  );
}

function MoreTab({
  label,
  onPress,
  small,
  end,
  testID,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly small: boolean;
  /** The gutter after it. */
  readonly end: number;
  readonly testID: string;
}): React.JSX.Element {
  const coached = useCoachTarget(testID);
  return (
    <Pressable
      ref={coached}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tab,
        styles.more,
        { marginRight: end },
        pressed ? styles.pressed : null,
      ]}
    >
      <Text style={[styles.label, small ? styles.labelSmall : null]}>{label}</Text>
      <Icon name="expand" size={size.iconChip} color={color.textMuted} />
    </Pressable>
  );
}
