/**
 * BottomActions — the bottom bar of a record's page: its next step and, beside it, "Lainnya" for
 * every other move. The other moves cost no row of the page and stay in the thumb zone; the next
 * step keeps most of the width so it still leads. With no next step, "Lainnya" takes the bar. A
 * label that wraps at a large font grows its neighbour to the same height; at the scale amounts stack
 * at, the two stack too, the next step on top, so neither label breaks inside its button.
 */
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { space } from '../tokens.js';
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
  more: { flexShrink: 0, maxWidth: '45%' },
  alone: { flex: 1 },
});

/** Every button as tall as the tallest, as in `ButtonRow`. */
function filled(button: ReactNode): ReactNode {
  return isValidElement<{ fill?: boolean }>(button) ? cloneElement(button, { fill: true }) : button;
}

export function BottomActions({ primary, more }: BottomActionsProps): React.JSX.Element | null {
  const hasPrimary = primary !== undefined && primary !== null;
  const hasMore = more !== undefined && more !== null;
  const stacked = useViewport().textScale >= STACK_AMOUNT_SCALE;
  if (!hasPrimary && !hasMore) return null;
  if (stacked) {
    return (
      <View style={styles.column}>
        {hasPrimary ? filled(primary) : null}
        {hasMore ? filled(more) : null}
      </View>
    );
  }
  return (
    <View style={styles.row}>
      {hasPrimary ? <View style={styles.primary}>{filled(primary)}</View> : null}
      {hasMore ? <View style={hasPrimary ? styles.more : styles.alone}>{filled(more)}</View> : null}
    </View>
  );
}
