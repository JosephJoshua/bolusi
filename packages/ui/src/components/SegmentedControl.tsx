/**
 * SegmentedControl — one choice from a short, fixed set (how a payment came in, which paper, a
 * board's views, a checklist item's state). Every option shows its whole label and the picked one is
 * announced as `selected`, so the state never rides on colour alone (§6.3).
 *
 * Three layouts:
 * - `fill` (default), an answer in a form or a place's sections: the options share the full width in
 *   equal cells, as many to a row as fit every label on one line, so short answers sit in one row
 *   across the screen and long ones fall to two columns or a stack, never a lone cell under a full
 *   row (`OptionGrid`).
 * - `scroll`, a list's views with counts ("Antrean (12)"): one compact row that scrolls sideways in
 *   a `ChipRow`, so a long set keeps one line's height; the edge with more fades, and the picked
 *   option is scrolled into sight.
 * - `sections`, a place's sections (Jual, Riwayat, Pelanggan): `fill` while they share one row, and
 *   the same cells in a `scroll` row once they would stack, so they never take more than one line.
 *   A cell with a tint is a section and a filled pill is a view of the list under it, in every place.
 * - `inline`, a few short options beside a label (a condition check's state): a plain row sized to
 *   its options whose pills never shrink; the caller stacks it under its label when it does not fit.
 *
 * `compact` is for a control that is not the screen's subject: a 36 dp option whose hit area is
 * still padded to the 48 dp floor, so it does not outweigh the content it filters.
 */
import { Text } from '../text.js';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useCallback, useEffect, useRef } from 'react';

import { ChipRow, useRevealInRow } from './ChipRow.js';
import { CountBadge } from './CountBadge.js';
import { BleedProvider, useBleed } from '../layout.js';
import { Icon } from './Icon.js';
import { OptionGrid, type GridOption, type OptionSize } from './OptionGrid.js';
import { useCoachTarget } from '../coach.js';
import { border, color, radius, size as sizes, space, touch, type } from '../tokens.js';

/** Grows a compact pill's touch height to the §1.4 floor without growing what is drawn. */
const COMPACT_SLOP = (touch.min - sizes.control) / 2;
const SECTION_SLOP = (touch.min - sizes.option) / 2;

export type SegmentedOption<V extends string> = GridOption<V> & {
  /**
   * A count beside the label ("Siap diambil" 9), as a badge: the one way a view shows how many it
   * holds, like the PC's tabs. Never written into the label as "(9)". Pill rows only.
   */
  readonly count?: number | undefined;
};

export interface SegmentedControlProps<V extends string> {
  readonly options: readonly SegmentedOption<V>[];
  /** Null while nothing is picked yet. */
  readonly value: V | null;
  readonly onChange: (value: V) => void;
  readonly layout?: 'fill' | 'sections' | 'scroll' | 'inline' | undefined;
  /** `long` is for `fill` alone. */
  readonly size?: OptionSize | undefined;
  /**
   * `scroll` and `sections`: run the row through the screen's side padding (AppShell content, `space.lg`) to
   * the screen edges, so a pill cut off at the edge shows there are more to swipe to.
   */
  readonly bleed?: boolean | undefined;
  /**
   * `scroll` and `sections`: a button that stays at the row's end, whatever is swiped, and opens the options
   * seldom picked in a `Sheet` of the screen's.
   */
  readonly more?: { readonly label: string; readonly onPress: () => void } | undefined;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  row: { gap: touch.gap },
  option: {
    minHeight: touch.min,
    paddingHorizontal: space.lg,
    borderRadius: radius.full,
    borderWidth: border.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    columnGap: space.sm,
  },
  compactOption: {
    minHeight: sizes.control,
    paddingHorizontal: space.md,
    borderRadius: radius.full,
    borderWidth: border.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    columnGap: space.xs,
  },
  // A section in a scrolling row reads as the cells of `OptionGrid` do, where fewer share one row.
  // Tighter than a view's pill, so three with the pinned one ("Laporan") share a small phone's width.
  // As tall as those cells too, so the sections never change height from one place to the next.
  sectionCell: { minHeight: sizes.option, borderRadius: radius.sm, paddingHorizontal: space.sm },
  sectionPicked: {
    borderWidth: border.focus,
    paddingHorizontal: space.sm - (border.focus - border.hairline),
  },
  sectionLabel: { fontSize: type.bodySm.fontSize, fontWeight: type.bodySm.fontWeight },
  // No lineHeight on a pill's one line of text: with it, Android 15+ dropped the last word of
  // "Tidak dicek" while the measured box still held it (RN issue #57110; QA runs 1 to 5). The pill's
  // own height centres the text, so the line height adds nothing here.
  label: { fontSize: type.bodySm.fontSize, fontWeight: type.bodySm.fontWeight },
  compactLabel: { fontSize: type.caption.fontSize, fontWeight: '600' },
  inlineRow: { flexDirection: 'row', gap: touch.gap, flexShrink: 0 },
  inlineOption: { flexShrink: 0 },
  growRow: { flexGrow: 1 },
  // The row's room for the cells' touch, given back outside it, so they start where a grid's do.
  sectionRow: { paddingVertical: SECTION_SLOP },
  sectionRowFrame: { marginVertical: -SECTION_SLOP },
  withMore: { flexDirection: 'row', alignItems: 'center', columnGap: space.sm },
  beforeMore: { flex: 1, minWidth: 0 },
  growOption: { flexGrow: 1, flexShrink: 0 },
});

export function SegmentedControl<V extends string>(
  props: SegmentedControlProps<V>,
): React.JSX.Element {
  const { layout = 'fill' } = props;
  if (layout === 'scroll' || layout === 'inline') return <PillRow {...props} layout={layout} />;
  if (layout === 'sections' && props.more !== undefined) {
    return <PillRow {...props} layout="scroll" size="compact" cells />;
  }
  const { options, value, onChange, size, testID = 'ui.segmented' } = props;
  return (
    <OptionGrid
      options={options}
      isSelected={(option) => option === value}
      onPress={onChange}
      role="radio"
      size={size}
      testID={testID}
      beyondOneRow={
        layout === 'sections'
          ? () => <PillRow {...props} layout="scroll" size="compact" grow cells />
          : undefined
      }
    />
  );
}

function PillRow<V extends string>({
  options,
  value,
  onChange,
  layout,
  size = 'regular',
  bleed = false,
  grow = false,
  cells = false,
  more,
  testID = 'ui.segmented',
}: SegmentedControlProps<V> & {
  readonly layout: 'scroll' | 'inline';
  /** The pills share out the row's spare width, so a few sections still span it like cells. */
  readonly grow?: boolean;
  /** Drawn as a place's sections rather than a list's views. */
  readonly cells?: boolean;
}): React.JSX.Element {
  const compact = size === 'compact';
  const inline = layout === 'inline';
  const gutter = useBleed();
  // A picked pill that only now joins the row is one just picked: it comes into sight.
  const opened = useRef(value);
  const items = options.map((option) => {
    const selected = option.value === value;
    return (
      <Option
        key={option.value}
        selected={selected}
        justPicked={value !== opened.current}
        testID={`${testID}.${option.value}`}
        accessibilityRole="radio"
        accessibilityLabel={
          option.count === undefined ? option.label : `${option.label} ${String(option.count)}`
        }
        accessibilityState={{ checked: selected, selected }}
        onPress={() => onChange(option.value)}
        hitSlop={compact ? { top: COMPACT_SLOP, bottom: COMPACT_SLOP } : undefined}
        style={[
          compact ? styles.compactOption : styles.option,
          inline ? styles.inlineOption : null,
          grow ? styles.growOption : null,
          cells ? styles.sectionCell : null,
          cells && selected ? styles.sectionPicked : null,
          {
            backgroundColor: selected ? (cells ? color.infoBg : color.primary) : color.surface,
            borderColor: selected ? color.primary : color.border,
          },
        ]}
      >
        <Text
          style={[
            compact ? styles.compactLabel : styles.label,
            cells ? styles.sectionLabel : null,
            { color: selected ? (cells ? color.info : color.onPrimary) : color.text },
          ]}
        >
          {option.label}
        </Text>
        {option.count === undefined ? null : (
          <CountBadge
            count={option.count}
            selected={selected && !cells}
            testID={`${testID}.${option.value}.count`}
          />
        )}
      </Option>
    );
  });
  if (inline) {
    return (
      <View style={styles.inlineRow} accessibilityRole="radiogroup" testID={testID}>
        {items}
      </View>
    );
  }
  const row = (
    <ChipRow
      bleed={bleed}
      contentStyle={[styles.row, grow ? styles.growRow : null, cells ? styles.sectionRow : null]}
      accessibilityRole="radiogroup"
      testID={testID}
    >
      {items}
    </ChipRow>
  );
  if (more === undefined) {
    return cells ? <View style={styles.sectionRowFrame}>{row}</View> : row;
  }
  return (
    <View style={[styles.withMore, cells ? styles.sectionRowFrame : null]}>
      <View style={styles.beforeMore}>
        <BleedProvider value={{ left: gutter.left, right: 0 }}>{row}</BleedProvider>
      </View>
      <MorePill {...more} cell={cells} testID={`${testID}.more`} />
    </View>
  );
}

function MorePill({
  label,
  onPress,
  cell,
  testID,
}: {
  readonly cell: boolean;
  readonly label: string;
  readonly onPress: () => void;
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
      hitSlop={{ top: COMPACT_SLOP, bottom: COMPACT_SLOP }}
      style={[
        styles.compactOption,
        cell ? styles.sectionCell : null,
        { backgroundColor: color.surface, borderColor: color.border },
      ]}
    >
      <Text style={[styles.compactLabel, cell ? styles.sectionLabel : null, { color: color.text }]}>
        {label}
      </Text>
      <Icon name="expand" size={sizes.iconChip} color={color.textMuted} />
    </Pressable>
  );
}

/**
 * One option's pressable; inside a scrolling row the picked one asks to be in sight: when it is
 * laid out, and when it becomes the picked one (a tap on a chip half under the fade).
 */
function Option({
  selected,
  justPicked,
  ...props
}: React.ComponentProps<typeof Pressable> & {
  readonly selected: boolean;
  /** The row's choice has changed since it opened. */
  readonly justPicked: boolean;
}): React.JSX.Element {
  const reveal = useRevealInRow();
  const box = useRef<{ x: number; width: number } | null>(null);
  const revealAcross = useCallback(() => {
    if (reveal !== null && box.current !== null) reveal(box.current.x, box.current.width, true);
  }, [reveal]);
  const coached = useCoachTarget(props.testID, { filled: selected, revealAcross });
  useEffect(() => {
    if (selected && reveal !== null && box.current !== null)
      reveal(box.current.x, box.current.width, true);
  }, [selected, reveal]);
  const onLayout =
    reveal === null
      ? undefined
      : (event: LayoutChangeEvent) => {
          const { x, width } = event.nativeEvent.layout;
          const joins = box.current === null;
          box.current = { x, width };
          if (selected) reveal(x, width, joins && justPicked);
        };
  return <Pressable ref={coached} {...props} onLayout={onLayout} />;
}
