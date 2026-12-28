/**
 * One part in a phone picker (Ambil sparepart, a part for an order, a transfer or a return): its
 * name, then one line with what it fits and its stock. Every picker draws its parts with this row,
 * so they read and line up the same, edge to edge with dividers between them.
 */
import {
  Icon,
  Text,
  ValueText,
  bleedPadding,
  color,
  numeric,
  size,
  space,
  touch,
  type,
  useBleed,
  CoachedPressable,
  NameLine,
} from '@bolusi/ui';
import { StyleSheet, View } from 'react-native';

import { ti } from '../i18n.js';
import { stockText } from '../labels.js';
import type { ItemRow } from '../queries.js';

export interface PartChoiceProps {
  readonly row: ItemRow;
  /** The line under the name: what it fits, its code, or that it is already picked. */
  readonly note: string | null;
  /** Also shows the pieces kept in Rusak, for a step that can take them (a supplier return). */
  readonly withRusak?: boolean | undefined;
  /** Set in a picker that keeps one part chosen (a radio); left out where a tap adds the part. */
  readonly selected?: boolean | undefined;
  readonly onPress: () => void;
  readonly testID: string;
}

/** How the stock of a part reads in every picker: "Stok 3". */
export function stockLabel(onHand: number): string {
  return ti('inventory.pick.stock', { count: stockText(onHand) });
}

export function PartChoice({
  row,
  note,
  withRusak = false,
  selected,
  onPress,
  testID,
}: PartChoiceProps): React.JSX.Element {
  const bleed = useBleed();
  const stock = stockLabel(row.onHand);
  const rusak =
    withRusak && row.rusak > 0 ? ti('inventory.pick.rusak', { count: stockText(row.rusak) }) : null;
  return (
    <CoachedPressable
      accessibilityRole={selected === undefined ? 'button' : 'radio'}
      accessibilityState={selected === undefined ? undefined : { selected }}
      accessibilityLabel={[row.name, note, stock, rusak].filter(Boolean).join(', ')}
      onPress={onPress}
      filled={selected}
      style={({ pressed }) => [
        styles.row,
        bleedPadding(bleed),
        selected === true || pressed ? styles.lit : null,
      ]}
      testID={testID}
    >
      <View style={styles.text}>
        <NameLine
          name={row.name}
          endAt="under"
          end={
            <View style={styles.counts}>
              <Text style={[styles.count, row.onHand < 0 ? styles.out : null]}>{stock}</Text>
              {rusak === null ? null : <Text style={styles.count}>{rusak}</Text>}
            </View>
          }
        >
          {note === null ? null : (
            <ValueText lines={1} style={styles.note}>
              {note}
            </ValueText>
          )}
        </NameLine>
      </View>
      {selected === undefined ? null : (
        <View style={selected ? null : styles.unpicked}>
          <Icon name="check" size={size.iconInline} color={color.primary} />
        </View>
      )}
    </CoachedPressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: touch.rowMin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  lit: { backgroundColor: color.surfaceAlt },
  text: { flex: 1 },
  note: { ...type.bodySm, color: color.textMuted },
  counts: { alignItems: 'flex-end' },
  count: { ...type.bodySm, color: color.textMuted, ...numeric },
  out: { color: color.danger },
  // Keeps its place, so a row does not move when it is picked.
  unpicked: { opacity: 0 },
});
