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
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';

import { gridColumns } from '../grid.js';
import { Text } from '../text.js';
import { border, color, radius, size as sizes, space, touch, type } from '../tokens.js';
import { Icon } from './Icon.js';

/** Space between cells, across and down; wider than two cells' touch slop together. */
const GAP = touch.gap;
/** A radio cell's room either side of its label, inside its heaviest (picked) outline. */
const PAD = space.md;
/** Between the check (or tick box) and its label: room enough that they read as mark then words. */
const ICON_GAP = space.sm;
/** What a cell adds around its label: side padding, the outline, and a checkbox's tick box. */
const CELL_EXTRA = {
  radio: 2 * PAD + 2 * border.focus,
  checkbox: 2 * space.md + 2 * border.hairline + sizes.iconChip + ICON_GAP,
} as const;
/**
 * A radio cell's least room either side of its label when the set would otherwise stack: three
 * short answers at a large font ("Sparepart", "Jasa", "Diskon") keep sharing one row. The cells are
 * still equal shares of the width, so a label shorter than the widest keeps more room than this.
 */
const TIGHT_PAD = space.xs;
const TIGHT_EXTRA = 2 * TIGHT_PAD + 2 * border.focus;
/** Padding that keeps a radio cell's inside the same whichever outline it is drawn with. */
const radioPad = (outline: number, pad: number = PAD): number => pad + border.focus - outline;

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
  /**
   * Names and other values that must stay on one line ("Siti Rahayu", never "Siti / Rahayu",
   * design guide §9): the set takes fewer columns, or stacks, instead of wrapping a label.
   */
  readonly wholeLabels?: boolean | undefined;
  readonly testID: string;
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
  const whole = gridColumns(width, widestLabel + extra, count, GAP);
  if (whole > 1 || count === 1 || widestWord === null) return whole;
  const wrapped = gridColumns(width, widestWord + extra, count, GAP);
  if (wrapped === 1) return 1;
  const inside = (width - (wrapped - 1) * GAP) / wrapped - extra;
  // A little short of two full lines: a line rarely breaks exactly at the cell's edge.
  return widestLabel <= 1.8 * inside ? wrapped : 1;
}

const styles = StyleSheet.create({
  // Always the full content width, whatever its parent aligns: the columns are shares of it.
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, alignSelf: 'stretch' },
  // Until every label is measured each cell takes its label's own width, never squeezed, so its
  // text reports its one-line width.
  natural: { flexGrow: 0, flexShrink: 0 },
  cell: {
    // Once measured, each cell takes the same fixed width (below), so a short last row keeps the
    // columns.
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
  // The thicker outline takes its width from the padding on every side, so a picked cell that wraps
  // to two lines is no taller than the others and nothing below it moves.
  pickedRadio: {
    borderWidth: border.focus,
    paddingHorizontal: radioPad(border.focus),
    paddingVertical: space.xs - (border.focus - border.hairline),
  },
  // No lineHeight: Android 15+ drops the last word of a one-line label that has one (RN #57110).
  label: { fontSize: type.bodySm.fontSize, fontWeight: type.bodySm.fontWeight },
  // The same weight at both sizes, so every choice control reads alike.
  compactLabel: { fontSize: type.caption.fontSize, fontWeight: type.bodySm.fontWeight },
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
  wholeLabels = false,
  testID,
}: OptionGridProps<V>): React.JSX.Element {
  const compact = size === 'compact';
  const labelStyle = compact ? styles.compactLabel : styles.label;
  const slop = (touch.min - (compact ? sizes.control : sizes.option)) / 2;
  const [width, setWidth] = useState(0);
  // Each label's one-line width, read from its own cell while the cells sit at their natural size
  // (a hidden measuring copy never reported a layout on Android, and the cells collapsed).
  const [measuredAt, setMeasured] = useState<{
    readonly fontScale: number;
    readonly widths: Readonly<Record<string, number>>;
  }>({ fontScale: 0, widths: {} });
  // A font size change remeasures every label (the text nodes remount at the new size).
  const { fontScale } = useWindowDimensions();
  const measured = measuredAt.fontScale === fontScale ? measuredAt.widths : {};
  const labels = options.map((option) => option.label);
  const ready = width > 0 && labels.every((label) => measured[label] !== undefined);
  const widestLabel = Math.max(...labels.map((label) => measured[label] ?? 0));
  // For answers, the widest word, scaled from its label by its share of the characters (a little
  // over, as words differ in width): a set that would stack can keep sharing a row with its labels
  // on two lines ("Tanggal / lain") when every word still fits.
  const widestWord =
    role === 'radio' && !wholeLabels
      ? Math.max(
          ...labels.flatMap((label) =>
            label
              .split(' ')
              .map((word) =>
                Math.ceil((1.15 * (measured[label] ?? 0) * word.length) / label.length),
              ),
          ),
        )
      : null;
  const roomy = ready
    ? pickColumns(width, widestLabel, widestWord, CELL_EXTRA[role], options.length)
    : 0;
  // A radio set that would stack tries once more with the least side room before giving each its row.
  const tight =
    roomy === 1 &&
    role === 'radio' &&
    options.length > 1 &&
    pickColumns(width, widestLabel, widestWord, TIGHT_EXTRA, options.length) > 1;
  const columns = tight
    ? pickColumns(width, widestLabel, widestWord, TIGHT_EXTRA, options.length)
    : roomy;
  const pad = tight ? TIGHT_PAD : PAD;
  // Whole pixels: a fractional basis can push the last cell of a full row onto the next line.
  const basis = columns > 0 ? Math.floor((width - (columns - 1) * GAP) / columns) : undefined;

  return (
    <View
      style={styles.grid}
      accessibilityRole={role === 'radio' ? 'radiogroup' : undefined}
      testID={testID}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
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
              tight
                ? {
                    paddingHorizontal: radioPad(selected ? border.focus : border.hairline, pad),
                  }
                : null,
              // A width, not a flex basis: on Android a basis set after the first layout never
              // reached the native cells, which stayed at their natural width.
              basis === undefined ? styles.natural : { width: basis, flexGrow: 0, flexShrink: 0 },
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
              onLayout={
                measured[option.label] !== undefined
                  ? undefined
                  : (event: LayoutChangeEvent) => {
                      const w = Math.ceil(event.nativeEvent.layout.width);
                      const label = option.label;
                      setMeasured((prev) => {
                        const widths = prev.fontScale === fontScale ? prev.widths : {};
                        return widths[label] === undefined
                          ? { fontScale, widths: { ...widths, [label]: w } }
                          : prev;
                      });
                    }
              }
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
