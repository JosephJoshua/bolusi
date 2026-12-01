/**
 * One Tanya AI figure as a card (docs/ai.md): what it counts, over which days and stores, its total,
 * and its breakdown drawn as bars or day columns. The answer screen and Beranda both show it.
 */
import type { AssistantFigure } from '@bolusi/device/models/assistant/model';
import { t } from '@bolusi/i18n';
import { Icon, Text, color, numeric, radius, size, space, touch, type } from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

/** One figure: what it counts, over which days and stores, its total, and its breakdown. */
export function FigureCard({
  figure,
  footer,
}: {
  readonly figure: AssistantFigure;
  /** Under the figure: keeping it on Beranda, or taking it off. */
  readonly footer?: React.ReactNode;
}): React.JSX.Element {
  // A month of days reads as columns; its rows wait behind "Rincian per hari".
  const [dayRows, setDayRows] = useState(false);
  const rows = figure.days === null || dayRows ? figure.rows : [];
  return (
    <View style={styles.figure} testID={`assistant-figure-${figure.key}`}>
      <View style={styles.figureHead}>
        {/* The total moves under the title when both do not fit one line, never cut. */}
        <Text style={styles.figureName}>{figure.title}</Text>
        <Text style={styles.total}>{figure.totalText}</Text>
      </View>
      {figure.filter === null ? null : <Text style={styles.filter}>{figure.filter}</Text>}
      {/* Its own line, the full width, so the period and stores never squeeze the title. */}
      <Text style={styles.figureMeta}>{figure.meta}</Text>
      {figure.days === null ? null : <DayColumns days={figure.days} figureKey={figure.key} />}
      {figure.days === null || figure.rows.length === 0 ? null : (
        // A full-width row, as on the PC: the days' rows open right under it.
        <Pressable
          onPress={() => setDayRows((open) => !open)}
          accessibilityRole="button"
          accessibilityState={{ expanded: dayRows }}
          style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}
          testID={`assistant-day-rows-${figure.key}`}
        >
          <Text style={styles.toggleLabel}>
            {dayRows ? t('auth.assistant.dayRowsHide') : t('auth.assistant.dayRows')}
          </Text>
          <Icon name={dayRows ? 'collapse' : 'expand'} size={size.iconChip} color={color.primary} />
        </Pressable>
      )}
      {rows.map((row) => (
        <View key={row.key} style={styles.row}>
          <View style={styles.rowLine}>
            <Text style={[styles.rowLabel, row.quiet && styles.rest]}>{row.label}</Text>
            <Text style={[styles.rowValue, row.quiet && styles.rest]}>{row.value}</Text>
          </View>
          {!figure.bars || row.share === 0 ? null : (
            <View style={[styles.bar, { width: `${row.share * 100}%` }]} />
          )}
        </View>
      ))}
      {footer}
    </View>
  );
}

/** One column per day, the tallest reaching the top line, which carries its amount. */
function DayColumns({
  days,
  figureKey,
}: {
  readonly days: NonNullable<AssistantFigure['days']>;
  readonly figureKey: string;
}): React.JSX.Element {
  return (
    <View style={styles.days} testID={`assistant-days-${figureKey}`}>
      <Text style={styles.axis}>{days.peak}</Text>
      <View>
        <View
          style={styles.columns}
          accessible
          accessibilityLabel={days.columns.map((column) => column.label).join(', ')}
        >
          {days.columns.map((column) => (
            <View key={column.day} style={styles.columnSlot}>
              {/* A day with nothing keeps a stub on the line, so it reads as none, not as missing. */}
              {column.share === 0 ? (
                <View style={styles.none} />
              ) : (
                <View style={[styles.column, { height: `${column.share * 100}%` }]} />
              )}
            </View>
          ))}
        </View>
        <View style={styles.baseline} />
      </View>
      <View style={styles.dayEnds}>
        <Text style={styles.axis}>{days.first}</Text>
        <Text style={styles.axis}>{days.last}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  figure: {
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: color.border,
    gap: space.xs,
  },
  figureHead: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: space.md,
  },
  figureName: { ...type.bodyBold, color: color.text, flexGrow: 1, flexShrink: 1 },
  figureMeta: { ...type.bodySm, color: color.textMuted },
  filter: { ...type.bodySm, color: color.text },
  total: { ...type.heading, color: color.text, ...numeric },
  row: {
    gap: space.xs,
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  rowLabel: { ...type.body, color: color.text, flex: 1 },
  rowValue: { ...type.body, color: color.text, ...numeric },
  rest: { color: color.textMuted },
  rowLine: { flexDirection: 'row', gap: space.md },
  bar: { height: 6, minWidth: 2, borderRadius: 3, backgroundColor: color.primary },
  toggle: {
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  toggleLabel: { ...type.bodyBold, color: color.primary, flex: 1 },
  pressed: { opacity: 0.6 },
  days: { gap: space.xs, paddingVertical: space.xs },
  axis: { ...type.caption, color: color.textMuted, ...numeric },
  columns: {
    height: 96,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  baseline: { height: 1, backgroundColor: color.border },
  columnSlot: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  none: { height: 2, backgroundColor: color.textMuted, opacity: 0.4 },
  column: {
    minHeight: 2,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    backgroundColor: color.primary,
  },
  dayEnds: { flexDirection: 'row', justifyContent: 'space-between' },
});
