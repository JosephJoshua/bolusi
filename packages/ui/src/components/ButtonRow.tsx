/**
 * ButtonRow — a few compact secondary actions of the same weight ("Uang keluar/masuk", "Riwayat"),
 * sharing the full width in equal cells. Never a couple of pills at the left with the rest of the
 * row empty; a label too long for its half wraps inside its button instead of being cut.
 */
import { Children, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { space } from '../tokens.js';

export interface ButtonRowProps {
  /** `Button`s, `size="compact"`. */
  readonly children: ReactNode;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  cell: { flex: 1, minWidth: 0 },
});

export function ButtonRow({ children, testID }: ButtonRowProps): React.JSX.Element {
  return (
    <View style={styles.row} testID={testID}>
      {Children.toArray(children).map((child, index) => (
        <View key={index} style={styles.cell}>
          {child}
        </View>
      ))}
    </View>
  );
}
