/**
 * ButtonRow — a few compact secondary actions of the same weight ("Uang keluar/masuk", "Riwayat"),
 * sharing the full width in equal cells. Never a couple of pills at the left with the rest of the
 * row empty; a label too long for its half wraps inside its button instead of being cut, and its
 * neighbours grow to the same height. At the scale amounts stack at, the buttons stack too, each the
 * full width in the order given, so no label breaks into a column of single words.
 */
import { Children, cloneElement, isValidElement, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { space } from '../tokens.js';
import { useViewport } from '../viewport.js';
import { STACK_AMOUNT_SCALE } from './Amount.js';

export interface ButtonRowProps {
  /** `Button`s, `size="compact"`. */
  readonly children: ReactNode;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  column: { gap: space.sm },
  cell: { flex: 1, minWidth: 0 },
});

export function ButtonRow({ children, testID }: ButtonRowProps): React.JSX.Element {
  const stacked = useViewport().textScale >= STACK_AMOUNT_SCALE;
  return (
    <View style={stacked ? styles.column : styles.row} testID={testID}>
      {Children.toArray(children).map((child, index) => (
        <View key={index} style={stacked ? undefined : styles.cell}>
          {/* Every button as tall as the tallest: one wrapped label does not make the row uneven. */}
          {isValidElement<{ fill?: boolean }>(child) ? cloneElement(child, { fill: true }) : child}
        </View>
      ))}
    </View>
  );
}
