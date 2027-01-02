/**
 * OptionGrid — answers laid out across the full width in equal cells, as many to a row as keep every
 * label on one line: short answers ("Tunai", "QRIS", "Transfer") share one row across the screen,
 * long ones ("Bagian yang diperbaiki berfungsi") fall to two columns or a stack. The first row always
 * spans the full width, so the grid never leaves half the screen empty beside a few pills; a shorter
 * last row (3 + 2) keeps the columns, and a lone cell under a full row stacks the set instead.
 * Answers that fit one row only at their own widths share it so (`ownShares`).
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
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';

import { CoachedPressable } from '../coach.js';
import { gridColumns } from '../grid.js';
import { Text } from '../text.js';
import { border, color, radius, size as sizes, space, touch, type } from '../tokens.js';
import { useViewport } from '../viewport.js';
import { CountBadge } from './CountBadge.js';
import { Icon, type IconName } from './Icon.js';

/** Space between cells, across and down; wider than two cells' touch slop together. */
const GAP = touch.gap;
/** What a count adds beside a label: its badge up to two digits, and the space before it. */
const COUNT_EXTRA = sizes.iconInline + space.sm + space.sm;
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
  /** How many it holds, as a badge after its label. */
  readonly count?: number | undefined;
  /** Its picture, over the label so it takes none of the row's width (a payment method). Radios only. */
  readonly icon?: IconName | undefined;
}

/**
 * `compact`: a 36 dp cell for a control that is not the screen's subject. `long`: a form's answers,
 * as tall as any other, whose many long labels ("Pindah dari rekening") are a step smaller so they
 * stand two to a row instead of in a column down the screen.
 */
export type OptionSize = 'regular' | 'long' | 'compact';

export interface OptionGridProps<V extends string> {
  readonly options: readonly GridOption<V>[];
  readonly isSelected: (value: V) => boolean;
  readonly onPress: (value: V) => void;
  /** `radio`: one answer of the set. `checkbox`: each cell on or off by itself. */
  readonly role: 'radio' | 'checkbox';
  readonly size?: OptionSize | undefined;
  readonly testID: string;
  /**
   * Drawn instead once the labels are measured and the set would not share one row: a place's
   * sections stay one line high at a large font instead of stacking into a column of buttons.
   */
  readonly beyondOneRow?: (() => React.JSX.Element) | undefined;
}

/** A label as its words lay out: each word's width and the width of the space between them. */
export interface LabelWords {
  readonly words: readonly number[];
  readonly space: number;
}

/** Lines a label takes in a cell `inside` wide, breaking at spaces as text does. */
function linesIn(label: LabelWords, inside: number): number {
  let lines = 1;
  let used = 0;
  for (const word of label.words) {
    if (word > inside) return Infinity;
    if (used === 0) used = word;
    else if (used + label.space + word <= inside) used += label.space + word;
    else {
      lines += 1;
      used = word;
    }
  }
  return lines;
}

/**
 * Columns for a set: `gridColumns` on whole labels; and where that stacks the set, as many as fit
 * the widest word (answers only, `labels` gives their words), provided the whole set then shares one
 * row and every label breaks into at most two lines there. Rows of wrapped labels would read ragged,
 * so such a set stacks.
 */
export function pickColumns(
  width: number,
  widestLabel: number,
  labels: readonly LabelWords[] | null,
  extra: number,
  count: number,
): number {
  const whole = gridColumns(width, widestLabel + extra, count, GAP);
  if (whole > 1 || count === 1 || labels === null) return whole;
  const widestWord = Math.max(...labels.flatMap((label) => label.words));
  const wrapped = gridColumns(width, widestWord + extra, count, GAP);
  if (wrapped === 1 || wrapped < count) return 1;
  const inside = (width - (wrapped - 1) * GAP) / wrapped - extra;
  // Where the line breaks, not the label's length: "Uang pribadi pemilik" can need three lines in a
  // cell twice as wide as its widest word.
  return labels.every((label) => linesIn(label, inside) <= 2) ? wrapped : 1;
}

/**
 * Each answer's width when they share one row as wide as each needs, the spare width spread evenly:
 * for a set equal cells would stack or break. Null when equal cells hold every label, or when even
 * so the labels do not fit beside each other.
 */
export function ownShares(
  width: number,
  widestLabel: number,
  labels: readonly number[],
): readonly number[] | null {
  if (gridColumns(width, widestLabel + CELL_EXTRA.radio, labels.length, GAP) > 1) return null;
  const spare =
    width - labels.reduce((sum, label) => sum + label + TIGHT_EXTRA, (labels.length - 1) * GAP);
  if (labels.length < 2 || spare < 0) return null;
  // Whole pixels, as for equal cells.
  return labels.map((label) => label + TIGHT_EXTRA + Math.floor(spare / labels.length));
}

const styles = StyleSheet.create({
  // Always the full content width, whatever its parent aligns: the columns are shares of it.
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: GAP, alignSelf: 'stretch' },
  // Until every label is measured each cell takes its label's own width, never squeezed, so its
  // text reports its one-line width.
  natural: { flexGrow: 0, flexShrink: 0 },
  // The cells still move to their columns: in a browser a press that starts on one now would end
  // beside it and pick nothing.
  placing: { pointerEvents: 'none' },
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
  pictureCell: { flexDirection: 'column', gap: space.xs, minHeight: touch.primary + space.sm },
  // In a column a shrinking label would lose its height, not its width.
  pictureLabel: { flexShrink: 0 },
  // The thicker outline takes its width from the padding on every side, so a picked cell that wraps
  // to two lines is no taller than the others and nothing below it moves.
  pickedRadio: {
    borderWidth: border.focus,
    paddingHorizontal: radioPad(border.focus),
    paddingVertical: space.xs - (border.focus - border.hairline),
  },
  // No lineHeight: Android 15+ drops the last word of a one-line label that has one (RN #57110).
  label: { fontSize: type.bodySm.fontSize, fontWeight: type.bodySm.fontWeight },
  // The same weight at every size, so every choice control reads alike.
  smallLabel: { fontSize: type.caption.fontSize, fontWeight: type.bodySm.fontWeight },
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
  beyondOneRow,
}: OptionGridProps<V>): React.JSX.Element {
  const compact = size === 'compact';
  const labelStyle = size === 'regular' ? styles.label : styles.smallLabel;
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
  const { textScale } = useViewport();
  const measured = measuredAt.fontScale === fontScale ? measuredAt.widths : {};
  const labels = options.map((option) => option.label);
  const ready = width > 0 && labels.every((label) => measured[label] !== undefined);
  // Once the cells have been in place a press is never held back again.
  const [placed, setPlaced] = useState(false);
  if (ready && !placed) setPlaced(true);
  // A label's own width, with its count's beside it.
  const widestLabel = Math.max(
    ...options.map(
      ({ label, count }) => (measured[label] ?? 0) + (count === undefined ? 0 : COUNT_EXTRA),
    ),
  );
  // For answers at a large font, each word's width, scaled from its label by its share of the characters (a little
  // over, as words differ in width): a set that would stack can keep sharing a row with its labels
  // on two lines ("Tanggal / lain") when they break into two.
  const labelWords: readonly LabelWords[] | null =
    role === 'radio' && textScale > 1
      ? labels.map((label) => {
          const perChar = (measured[label] ?? 0) / Math.max(1, label.length);
          return {
            words: label.split(' ').map((word) => Math.ceil(1.15 * perChar * word.length)),
            space: perChar,
          };
        })
      : null;
  // A label that takes more than an equal share ("Tanggal lain" beside "Hari ini" and "Kemarin") gets
  // it from the shorter ones, so the row stays one line high and no label breaks.
  const shares =
    ready && role === 'radio'
      ? ownShares(
          width,
          widestLabel,
          options.map(
            ({ label, count }) => (measured[label] ?? 0) + (count === undefined ? 0 : COUNT_EXTRA),
          ),
        )
      : null;
  const roomy = ready
    ? pickColumns(width, widestLabel, labelWords, CELL_EXTRA[role], options.length)
    : 0;
  // A radio set that would stack tries once more with the least side room before giving each its row.
  const tight =
    shares === null &&
    roomy === 1 &&
    role === 'radio' &&
    options.length > 1 &&
    pickColumns(width, widestLabel, labelWords, TIGHT_EXTRA, options.length) > 1;
  const columns =
    shares !== null
      ? options.length
      : tight
        ? pickColumns(width, widestLabel, labelWords, TIGHT_EXTRA, options.length)
        : roomy;
  const pad = tight || shares !== null ? TIGHT_PAD : PAD;
  // Whole pixels: a fractional basis can push the last cell of a full row onto the next line.
  const basis = columns > 0 ? Math.floor((width - (columns - 1) * GAP) / columns) : undefined;
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  // Still measured from the same box, so a wider screen or a smaller font brings the row back.
  if (beyondOneRow !== undefined && ready && columns < options.length) {
    return <View onLayout={onLayout}>{beyondOneRow()}</View>;
  }

  return (
    <View
      style={[styles.grid, Platform.OS === 'web' && !placed ? styles.placing : null]}
      accessibilityRole={role === 'radio' ? 'radiogroup' : undefined}
      testID={testID}
      onLayout={onLayout}
    >
      {options.map((option, index) => {
        const selected = isSelected(option.value);
        return (
          <CoachedPressable
            key={option.value}
            filled={selected}
            testID={`${testID}.${option.value}`}
            accessibilityRole={role}
            accessibilityLabel={
              option.count === undefined ? option.label : `${option.label} ${String(option.count)}`
            }
            accessibilityState={
              role === 'radio' ? { checked: selected, selected } : { checked: selected }
            }
            onPress={() => onPress(option.value)}
            hitSlop={{ top: slop, bottom: slop }}
            style={[
              styles.cell,
              compact ? styles.compactCell : null,
              role === 'checkbox' ? styles.checkCell : null,
              option.icon === undefined ? null : styles.pictureCell,
              role === 'radio' && selected ? styles.pickedRadio : null,
              pad !== PAD
                ? {
                    paddingHorizontal: radioPad(selected ? border.focus : border.hairline, pad),
                  }
                : null,
              // A width, not a flex basis: on Android a basis set after the first layout never
              // reached the native cells, which stayed at their natural width.
              basis === undefined
                ? styles.natural
                : { width: shares?.[index] ?? basis, flexGrow: 0, flexShrink: 0 },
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
            {option.icon === undefined ? null : (
              <Icon
                name={option.icon}
                size={sizes.iconInline}
                color={selected ? color.info : color.textMuted}
              />
            )}
            <Text
              // A new text node for a new label: one as wide as the last ("(2)" to "(3)") would
              // report no layout, and the cells would never be measured again.
              key={option.label}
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
                option.icon === undefined ? null : styles.pictureLabel,
                role === 'checkbox' ? styles.checkLabel : null,
                selected ? styles.picked : styles.unpicked,
              ]}
            >
              {option.label}
            </Text>
            {option.count === undefined ? null : (
              <CountBadge
                count={option.count}
                selected={selected}
                testID={`${testID}.${option.value}.count`}
              />
            )}
          </CoachedPressable>
        );
      })}
    </View>
  );
}

export interface CheckGridProps<V extends string> {
  readonly options: readonly GridOption<V>[];
  readonly selected: readonly V[];
  readonly onToggle: (value: V) => void;
  readonly size?: OptionSize | undefined;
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
