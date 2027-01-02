/**
 * BottomActions — the bottom bar of a record's page: its next step and, beside it, "Lainnya" for
 * every other move. The other moves cost no row of the page and stay in the thumb zone; the next
 * step keeps most of the width so it still leads. With no next step, "Lainnya" takes the bar. Labels
 * that do not fit beside each other stack, the next step on top, as they do at the scale amounts
 * stack at: a label never breaks inside its button.
 */
import { cloneElement, isValidElement, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { textWidth } from '../text-width.js';
import { border, size, space, type } from '../tokens.js';
import { useViewport } from '../viewport.js';
import { STACK_AMOUNT_SCALE } from './Amount.js';

export interface BottomActionsProps {
  /** The screen's one primary `Button`. */
  readonly primary?: ReactNode;
  /** A secondary `Button` that opens the other moves. */
  readonly more?: ReactNode;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  column: { gap: space.sm },
  primary: { flex: 1 },
  // Sized to its label, never squeezed; the next step takes the rest.
  more: { flexShrink: 0 },
  alone: { flex: 1 },
});

/** A button's width around its label. */
const AROUND = 2 * (space.lg + border.hairline);
/** What its picture adds. */
const PICTURE = size.iconInline + space.xs;

function widthOf(button: ReactNode, textScale: number): number {
  return isValidElement<{ label?: unknown; icon?: unknown }>(button) &&
    typeof button.props.label === 'string'
    ? textWidth(button.props.label, type.bodyBold, textScale) +
        AROUND +
        (button.props.icon === undefined ? 0 : PICTURE)
    : 0;
}

/** Every button as tall as the tallest, as in `ButtonRow`. */
function filled(button: ReactNode): ReactNode {
  return isValidElement<{ fill?: boolean }>(button) ? cloneElement(button, { fill: true }) : button;
}

export function BottomActions({ primary, more }: BottomActionsProps): React.JSX.Element | null {
  const hasPrimary = primary !== undefined && primary !== null;
  const hasMore = more !== undefined && more !== null;
  const { textScale, width } = useViewport();
  const [bar, setBar] = useState(width - 2 * space.lg);
  const fits = widthOf(primary, textScale) + space.sm + widthOf(more, textScale) <= bar;
  const stacked = (hasPrimary && hasMore && !fits) || textScale >= STACK_AMOUNT_SCALE;
  if (!hasPrimary && !hasMore) return null;
  const onLayout = (event: LayoutChangeEvent) => setBar(event.nativeEvent.layout.width);
  if (stacked) {
    return (
      <View style={styles.column} onLayout={onLayout}>
        {hasPrimary ? filled(primary) : null}
        {hasMore ? filled(more) : null}
      </View>
    );
  }
  return (
    <View style={styles.row} onLayout={onLayout}>
      {hasPrimary ? <View style={styles.primary}>{filled(primary)}</View> : null}
      {hasMore ? <View style={hasPrimary ? styles.more : styles.alone}>{filled(more)}</View> : null}
    </View>
  );
}
