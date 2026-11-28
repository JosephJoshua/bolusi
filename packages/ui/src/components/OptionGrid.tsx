/**
 * OptionGrid — answers laid out across the full width in equal cells, as many to a row as keep every
 * label on one line: short answers ("Tunai", "QRIS", "Transfer") share one row across the screen,
 * long ones ("Bagian yang diperbaiki berfungsi") fall to two columns or a stack. The first row always
 * spans the full width, so the grid never leaves half the screen empty beside a few pills; a shorter
 * last row (3 + 2) keeps the columns, and a lone cell under a full row stacks the set instead.
 *
 * A picked answer (radio) is tinted and drawn with a heavier outline, a change of shape as well as
 * colour, so it reads without colour; a picked checkbox fills its tick box. Picking never changes
 * what a label is laid out in: the label keeps its weight, and the heavier outline takes its width
 * from the padding, so the text box stays the same. A label that changed weight, or lost room to a
 * check, on Android kept its old measured width and broke ("Say" / "a"). Radio cells carry no check
 * icon: without it three short answers ("Hari ini", "Kemarin", "Tanggal lain") share one row.
 * `SegmentedControl` (one answer, radios) and `CheckGrid` (several, checkboxes) draw with it.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { Text } from '../text.js';
import { border, color, radius, size as sizes, space, touch, type } from '../tokens.js';
import { Icon } from './Icon.js';

/** Space between cells, across and down; wider than two cells' touch slop together. */
const GAP = touch.gap;
/** A radio cell's room either side of its label, inside its heaviest (picked) outline. */
const PAD = space.md;
/** Wider than any label on one line at the largest font. */
const MEASURE_ROOM = 4096;
/** Between the check (or tick box) and its label: room enough that they read as mark then words. */
const ICON_GAP = space.sm;
/** What a cell adds around its label: side padding, the outline, and a checkbox's tick box. */
const CELL_EXTRA = {
  radio: 2 * PAD + 2 * border.focus,
  checkbox: 2 * space.md + 2 * border.hairline + sizes.iconChip + ICON_GAP,
} as const;
/** Padding that keeps a radio cell's inside the same whichever outline it is drawn with. */
const radioPad = (outline: number): number => PAD + border.focus - outline;

export interface GridOption<V extends string> {
  readonly value: V;
  /** Already-localized. */
  readonly label: string;
}

export interface OptionGridProps<V extends string> {
  readonly options: readonly GridOption<V>[];
  readonly isSelected: (value: V) => boolean;
  readonly onPress: (value: V) => void;
  /** `radio`: one answer of the set. `checkbox`: each cell on or off by itself. */
  readonly role: 'radio' | 'checkbox';
  /** `compact`: a 36 dp cell for a control that is not the screen's subject. */
  readonly size?: 'regular' | 'compact' | undefined;
  readonly testID: string;
}

/**
 * How many equal cells to a row: the most that keep every label on one line, then evened out so a
 * last row is not left with a lone cell when the rows could be balanced (5 → 3 + 2, not 4 + 1).
 * A lone cell that cannot be balanced away (3 that fit only two across) stacks the set instead:
 * a cell alone under a full row reads as an afterthought.
 */
export function gridColumns(width: number, widestCell: number, count: number): number {
  let columns = 1;
  for (let c = count; c > 1; c -= 1) {
    if ((width - (c - 1) * GAP) / c >= widestCell) {
      columns = c;
      break;
    }
  }
  const rows = Math.ceil(count / columns);
  const balanced = Math.ceil(count / rows);
  return balanced > 1 && count % balanced === 1 ? 1 : balanced;
}

/**
 * Columns for a set: `gridColumns` on whole labels; and where that stacks the set, as many as fit
 * the widest word (`widestWord`, answers only), provided no label then needs more than two lines.
 */
export function pickColumns(
  width: number,
  widestLabel: number,
  widestWord: number | null,
  extra: number,
  count: number,
): number {
  const whole = gridColumns(width, widestLabel + extra, count);
  if (whole > 1 || count === 1 || widestWord === null) return whole;
  const wrapped = gridColumns(width, widestWord + extra, count);
  if (wrapped === 1) return 1;
  const inside = (width - (wrapped - 1) * GAP) / wrapped - extra;
  // A little short of two full lines: a line rarely breaks exactly at the cell's edge.
  return widestLabel <= 1.8 * inside ? wrapped : 1;
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP },
  // Laid out out of sight, so the grid knows each label's one-line width before it picks columns.
  // A zero-size clip around a row far wider than any screen: the labels lay out on one line at their
  // natural width whatever the grid's own width, and nothing spills into the page.
  measure: { position: 'absolute', top: 0, left: 0, width: 0, height: 0, overflow: 'hidden' },
  measureRow: { width: MEASURE_ROOM, opacity: 0 },
  measureText: { alignSelf: 'flex-start' },
  cell: {
    // Equal shares from the first frame: before the labels are measured the cells split one row
    // evenly; afterwards each takes the same fixed width, so a short last row keeps the columns.
    flexGrow: 1,
    flexBasis: 0,
    minHeight: sizes.option,
    paddingHorizontal: radioPad(border.hairline),
    paddingVertical: space.xs,
    borderRadius: radius.sm,
    borderWidth: border.hairline,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: ICON_GAP,
  },
  compactCell: { minHeight: sizes.control },
  pickedRadio: { borderWidth: border.focus, paddingHorizontal: radioPad(border.focus) },
  // No lineHeight: Android 15+ drops the last word of a one-line label that has one (RN #57110).
  label: { fontSize: type.bodySm.fontSize, fontWeight: type.bodySm.fontWeight },
  compactLabel: { fontSize: type.caption.fontSize, fontWeight: '600' },
  // A label longer than the whole width at a large font wraps inside its cell instead of running off.
  cellLabel: { flexShrink: 1, textAlign: 'center' },
  // Several on their own: each cell reads as a line of a checklist, box first, text from the left.
  checkCell: { justifyContent: 'flex-start', paddingHorizontal: space.md },
  checkLabel: { textAlign: 'left' },
  box: {
    width: sizes.iconChip,
    height: sizes.iconChip,
    borderRadius: radius.xs,
    borderWidth: border.focus,
    borderColor: color.textMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxTicked: { backgroundColor: color.primary, borderColor: color.primary },
  picked: { color: color.info },
  unpicked: { color: color.text },
});

export function OptionGrid<V extends string>({
  options,
  isSelected,
  onPress,
  role,
  size = 'regular',
  testID,
}: OptionGridProps<V>): React.JSX.Element {
  const compact = size === 'compact';
  const labelStyle = compact ? styles.compactLabel : styles.label;
  const slop = (touch.min - (compact ? sizes.control : sizes.option)) / 2;
  const [width, setWidth] = useState(0);
  const [measured, setMeasured] = useState<Readonly<Record<string, number>>>({});
  // Each label, and for answers each of its words: a set that would stack can keep sharing a row
  // with its labels on two lines ("Tanggal / lain") when every word still fits.
  const words =
    role === 'radio' ? options.flatMap((option) => option.label.split(' ')) : ([] as string[]);
  const texts = [...new Set([...options.map((option) => option.label), ...words])];
  const unmeasured = texts.filter((text) => measured[text] === undefined);
  const ready = width > 0 && unmeasured.length === 0;
  const widest = (of: readonly string[]) => Math.max(...of.map((text) => measured[text] ?? 0));
  const columns = ready
    ? pickColumns(
        width,
        widest(options.map((option) => option.label)),
        words.length === 0 ? null : widest(words),
        CELL_EXTRA[role],
        options.length,
      )
    : 0;
  // Whole pixels: a fractional basis can push the last cell of a full row onto the next line.
  const basis = columns > 0 ? Math.floor((width - (columns - 1) * GAP) / columns) : undefined;

  return (
    <View
      style={styles.grid}
      accessibilityRole={role === 'radio' ? 'radiogroup' : undefined}
      testID={testID}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      {/* Gone once every label is measured, so a label is never in the page twice. */}
      {unmeasured.length === 0 ? null : (
        <View
          style={styles.measure}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View style={styles.measureRow}>
            {unmeasured.map((text) => (
              <Text
                key={text}
                style={[labelStyle, styles.measureText]}
                onLayout={(event: LayoutChangeEvent) => {
                  const w = Math.ceil(event.nativeEvent.layout.width);
                  setMeasured((prev) => (prev[text] === w ? prev : { ...prev, [text]: w }));
                }}
              >
                {text}
              </Text>
            ))}
          </View>
        </View>
      )}
      {options.map((option) => {
        const selected = isSelected(option.value);
        return (
          <Pressable
            key={option.value}
            testID={`${testID}.${option.value}`}
            accessibilityRole={role}
            accessibilityLabel={option.label}
            accessibilityState={
              role === 'radio' ? { checked: selected, selected } : { checked: selected }
            }
            onPress={() => onPress(option.value)}
            hitSlop={{ top: slop, bottom: slop }}
            style={[
              styles.cell,
              compact ? styles.compactCell : null,
              role === 'checkbox' ? styles.checkCell : null,
              role === 'radio' && selected ? styles.pickedRadio : null,
              basis === undefined ? null : { flexBasis: basis, flexGrow: 0 },
              {
                backgroundColor: selected ? color.infoBg : color.surface,
                borderColor: selected ? color.primary : color.border,
              },
            ]}
          >
            {role === 'checkbox' ? (
              <View style={[styles.box, selected ? styles.boxTicked : null]}>
                {selected ? (
                  <Icon
                    name="check"
                    size={sizes.iconChip - 2 * border.focus}
                    color={color.onPrimary}
                    testID={`${testID}.${option.value}.check`}
                  />
                ) : null}
              </View>
            ) : null}
            <Text
              style={[
                labelStyle,
                styles.cellLabel,
                role === 'checkbox' ? styles.checkLabel : null,
                selected ? styles.picked : styles.unpicked,
              ]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface CheckGridProps<V extends string> {
  readonly options: readonly GridOption<V>[];
  readonly selected: readonly V[];
  readonly onToggle: (value: V) => void;
  readonly size?: 'regular' | 'compact' | undefined;
  readonly testID?: string | undefined;
}

/**
 * CheckGrid — a short, fixed set of things each ticked on its own (the checks before a handover),
 * all in view across the width. A list the shop grows (colours, accessories) stays a `ChipRow` of
 * `ToggleChip`s instead, so it keeps one line's height however long it gets.
 */
export function CheckGrid<V extends string>({
  options,
  selected,
  onToggle,
  size,
  testID = 'ui.checkGrid',
}: CheckGridProps<V>): React.JSX.Element {
  return (
    <OptionGrid
      options={options}
      isSelected={(value) => selected.includes(value)}
      onPress={onToggle}
      role="checkbox"
      size={size}
      testID={testID}
    />
  );
}
