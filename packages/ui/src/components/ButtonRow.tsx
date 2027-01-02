/**
 * ButtonRow — a few compact secondary actions of the same weight ("Uang keluar/masuk", "Riwayat"),
 * sharing the full width in equal cells. Never a couple of pills at the left with the rest of the
 * row empty. A label too long for an equal share ("Simpan penawaran") takes what it needs from its
 * neighbours. Labels that do not fit beside each other stack instead, each button the full width in
 * the order given, as they do at the scale amounts stack at: a label never breaks inside its button.
 */
import { Children, cloneElement, isValidElement, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { textWidth } from '../text-width.js';
import { border, size as sizes, space, type } from '../tokens.js';
import { useViewport } from '../viewport.js';
import { STACK_AMOUNT_SCALE } from './Amount.js';

export interface ButtonRowProps {
  /** `Button`s, `size="compact"`, or a component that draws one from the `label` it is given. */
  readonly children: ReactNode;
  readonly testID?: string | undefined;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.sm },
  column: { gap: space.sm },
  cell: { flex: 1, minWidth: 0 },
});

/** A compact button's width around its label. */
const AROUND = 2 * (space.lg + border.hairline);
const LABEL = { ...type.bodySm, fontWeight: '600' } as const;

export function ButtonRow({ children, testID }: ButtonRowProps): React.JSX.Element {
  const { textScale, width } = useViewport();
  const [row, setRow] = useState(width - 2 * space.lg);
  const cells = Children.toArray(children);
  const needs = cells.map((child) =>
    isValidElement<{ label?: unknown; icon?: unknown }>(child) &&
    typeof child.props.label === 'string'
      ? textWidth(child.props.label, LABEL, textScale) +
        AROUND +
        (child.props.icon === undefined ? 0 : sizes.iconInline + space.xs)
      : 0,
  );
  const fits = needs.reduce((sum, need) => sum + need, (cells.length - 1) * space.sm) <= row;
  const stacked = !fits || textScale >= STACK_AMOUNT_SCALE;
  return (
    <View
      style={stacked ? styles.column : styles.row}
      onLayout={(event) => setRow(event.nativeEvent.layout.width)}
      testID={testID}
    >
      {cells.map((child, index) => (
        <View key={index} style={stacked ? undefined : [styles.cell, { minWidth: needs[index] }]}>
          {/* Every button as tall as the tallest: one wrapped label does not make the row uneven. */}
          {isValidElement<{ fill?: boolean }>(child) ? cloneElement(child, { fill: true }) : child}
        </View>
      ))}
    </View>
  );
}
