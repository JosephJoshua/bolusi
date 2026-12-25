/**
 * One Tanya AI figure as a card (docs/ai.md): what it counts, over which days and stores, its total,
 * and its breakdown drawn as a ranking or a day chart (`TrendChart`, `RankChart`). The answer screen and Beranda both show it.
 */
import { axisAmount, type AssistantFigure } from '@bolusi/device/models/assistant/figure';
import { t } from '@bolusi/i18n';
import {
  CoachedView,
  Icon,
  RankChart,
  Text,
  TrendChart,
  color,
  numeric,
  radius,
  size,
  space,
  touch,
  type,
} from '@bolusi/ui';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

/** One figure: what it counts, over which days and stores, its total, and its breakdown. */
export function FigureCard({
  figure,
  footer,
  comparison = null,
  aside = null,
  asideAction = null,
  legend = null,
}: {
  readonly figure: AssistantFigure;
  /** Beranda: the figure against the period before, in words. */
  readonly comparison?: string | null;
  /** Beranda: a second figure beside the first; a warning when it needs action. */
  readonly aside?: { readonly text: string; readonly warning: boolean } | null;
  /** Beranda: right under the second figure, what to do about it (the parts to price). */
  readonly asideAction?: React.ReactNode;
  /** Beranda: what the blue and the grey of a day chart are. */
  readonly legend?: { readonly value: string; readonly compare: string } | null;
  /** Under the figure: keeping it on Beranda, or taking it off. */
  readonly footer?: React.ReactNode;
}): React.JSX.Element {
  // A month of days reads as columns; its rows wait behind "Rincian per hari".
  const [dayRows, setDayRows] = useState(false);
  const rows = figure.days === null || dayRows ? figure.rows : [];
  return (
    <View style={styles.figure} testID={`assistant-figure-${figure.key}`}>
      {/* The total on its own line under the title, the same on every card. */}
      <CoachedView testID={`assistant-total-${figure.key}`}>
        <Text style={styles.figureName}>{figure.title}</Text>
        <Text style={[styles.total, figure.totalDanger === true && styles.danger]}>
          {figure.totalText}
        </Text>
      </CoachedView>
      {/* The days it counts, right under the total they date: its own line, the full width. */}
      <Text style={styles.figureMeta}>{figure.meta}</Text>
      {comparison === null ? null : (
        <Text style={styles.comparison} testID={`assistant-comparison-${figure.key}`}>
          {comparison}
        </Text>
      )}
      {aside === null ? null : (
        <View style={styles.aside} testID={`assistant-aside-${figure.key}`}>
          {aside.warning ? (
            <Icon name="warning" size={size.iconChip} color={color.warning} />
          ) : null}
          <Text style={[styles.asideText, aside.warning && styles.asideWarning]}>{aside.text}</Text>
        </View>
      )}
      {asideAction}
      {figure.filter === null ? null : <Text style={styles.filter}>{figure.filter}</Text>}
      {figure.days === null ? null : (
        <View style={styles.days}>
          <TrendChart
            resting={figure.days.resting}
            kind={figure.days.kind}
            points={figure.days.points}
            formatTick={axisAmount(figure.days.unit)}
            whole={figure.days.unit !== 'rupiah'}
            legend={legend}
            accessibilityLabel={`${figure.title}, ${figure.days.peak}`}
            testID={`assistant-days-${figure.key}`}
          />
        </View>
      )}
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
      {rows.length === 0 ? null : figure.bars ? (
        <RankChart
          rows={rows.map((row) => ({
            key: row.key,
            label: row.label,
            // Each row's bar is its share of the largest, as the chart measures it.
            value: row.share,
            valueText: row.value,
            rest: row.quiet,
          }))}
          testID={`assistant-rows-${figure.key}`}
        />
      ) : (
        rows.map((row) => (
          <View key={row.key} style={styles.row}>
            <View style={styles.rowLine}>
              <Text style={[styles.rowLabel, row.quiet && styles.rest]}>{row.label}</Text>
              <Text
                style={[
                  styles.rowValue,
                  row.quiet && styles.rest,
                  row.danger === true && styles.danger,
                ]}
              >
                {row.value}
              </Text>
            </View>
          </View>
        ))
      )}
      {footer}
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
  figureName: { ...type.bodyBold, color: color.text },
  figureMeta: { ...type.bodySm, color: color.textMuted },
  filter: { ...type.bodySm, color: color.text },
  total: { ...type.title, color: color.text, ...numeric },
  comparison: { ...type.bodySm, color: color.text },
  aside: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  asideText: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  asideWarning: { color: color.warning, fontWeight: '600' },
  row: {
    gap: space.xs,
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  // The label keeps a fair share of the row; an amount too long to sit beside it at a large font
  // drops under it, at the row's right edge, rather than running past the card.
  rowLabel: {
    ...type.bodySm,
    color: color.text,
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: '45%',
  },
  rowValue: {
    ...type.bodySm,
    fontWeight: '600',
    color: color.text,
    ...numeric,
    marginLeft: 'auto',
  },
  rest: { color: color.textMuted },
  danger: { color: color.danger },
  rowLine: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.md },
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
  days: { gap: space.sm, paddingVertical: space.xs },
});
