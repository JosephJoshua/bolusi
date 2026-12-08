/**
 * BottomActions — the bottom bar of a record's page: its next step and, beside it, "Lainnya" for
 * every other move. The other moves cost no row of the page and stay in the thumb zone; the next
 * step keeps most of the width so it still leads. With no next step, "Lainnya" takes the bar. A
 * label that wraps at a large font grows its neighbour to the same height.
 */
import { cloneElement, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { space } from '../tokens.js';

export interface BottomActionsProps {
  /** The screen's one primary `Button`. */
  readonly primary?: ReactNode;
  /** A secondary `Button` that opens the other moves. */
  readonly more?: ReactNode;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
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
  if (!hasPrimary && !hasMore) return null;
  return (
    <View style={styles.row}>
      {hasPrimary ? <View style={styles.primary}>{filled(primary)}</View> : null}
      {hasMore ? <View style={hasPrimary ? styles.more : styles.alone}>{filled(more)}</View> : null}
    </View>
  );
}
