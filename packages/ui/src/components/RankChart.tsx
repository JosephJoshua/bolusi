/**
 * RankChart — a figure split by store, technician, part or category, largest first: each row its
 * name and amount, with a bar under it measured against the largest. A row opens what it is made
 * of when the chart can drill (the whole row is the target). The folded tail ("12 sparepart lain")
 * is quieter and never opens. The PC's RankChart is the same rows with hover (`@bolusi/ui-web`).
 */
import { Pressable, StyleSheet, View } from 'react-native';

import type { RankRow } from '../chart.js';
import { Text } from '../text.js';
import { chart, color, numeric, radius, space, touch, type } from '../tokens.js';

export interface RankChartProps {
  readonly rows: readonly RankRow[];
  /** Opens a row (that store's payments). Without it the rows only read. */
  readonly onSelect?: ((key: string) => void) | undefined;
  readonly testID?: string;
}

export function RankChart({
  rows,
  onSelect,
  testID = 'ui.rankChart',
}: RankChartProps): React.JSX.Element {
  const largest = Math.max(0, ...rows.filter((row) => row.rest !== true).map((row) => row.value));
  return (
    <View testID={testID}>
      {rows.map((row, index) => {
        const share = largest <= 0 || row.rest === true ? 0 : Math.max(0, row.value) / largest;
        const opens = onSelect !== undefined && row.rest !== true;
        const body = (
          <>
            <View style={styles.line}>
              <Text style={[styles.label, row.rest === true && styles.quiet]}>{row.label}</Text>
              <Text style={[styles.value, row.rest === true && styles.quiet, opens && styles.link]}>
                {row.valueText}
              </Text>
            </View>
            {row.detail == null ? null : <Text style={styles.detail}>{row.detail}</Text>}
            {share === 0 ? null : (
              <View style={styles.track}>
                <View style={[styles.bar, { width: `${share * 100}%` as `${number}%` }]} />
              </View>
            )}
          </>
        );
        const style = [styles.row, index > 0 && styles.divided];
        return opens ? (
          <Pressable
            key={row.key}
            onPress={() => onSelect(row.key)}
            accessibilityRole="button"
            style={({ pressed }) => [...style, pressed && styles.pressed]}
            testID={`${testID}.row.${row.key}`}
          >
            {body}
          </Pressable>
        ) : (
          <View key={row.key} style={style} testID={`${testID}.row.${row.key}`}>
            {body}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: touch.min, justifyContent: 'center', gap: space.xs, paddingVertical: space.sm },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
  pressed: { backgroundColor: color.surfaceAlt },
  // A name too long to sit beside its amount keeps its words together on its own line, and the
  // amount drops under it at the right ("Laci utama · Toko Abepura" never breaks to "Toko / Abepura").
  line: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    columnGap: space.md,
  },
  label: { ...type.body, color: color.text, flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
  value: { ...type.bodyBold, ...numeric, color: color.text, marginLeft: 'auto' },
  link: { color: color.primary },
  quiet: { color: color.textMuted, fontWeight: '400' },
  detail: { ...type.caption, color: color.textMuted },
  track: { height: chart.bar, marginBottom: space.xs },
  bar: {
    height: chart.bar,
    minWidth: chart.bar,
    borderRadius: radius.full,
    backgroundColor: color.primary,
  },
});
