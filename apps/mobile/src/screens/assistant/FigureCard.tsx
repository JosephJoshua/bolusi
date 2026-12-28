/**
 * One Tanya AI figure as a card (docs/ai.md): what it counts, over which days and stores, its total,
 * and its breakdown drawn as a ranking or a day chart (`TrendChart`, `RankChart`). The answer screen and Beranda both show it.
 */
import { axisTick, type AssistantFigure } from '@bolusi/device/models/assistant/figure';
import { t } from '@bolusi/i18n';
import type { OverviewFigure } from '@bolusi/schemas';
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
  days = figure.meta,
  footer,
  comparison = null,
  aside = null,
  asideAction = null,
  legend = null,
  onOpen,
}: {
  readonly figure: AssistantFigure;
  /** Beranda: the days it counts, null where the page already says them once. */
  readonly days?: string | null;
  /** Beranda: the figure against the period before, in words. */
  readonly comparison?: string | null;
  /** Beranda: a second figure beside the first; a warning when it needs action. */
  readonly aside?: { readonly text: string; readonly warning: boolean } | null;
  /** Beranda: right under the second figure, what to do about it (the parts to price). */
  readonly asideAction?: React.ReactNode;
  /** Beranda: what the blue and the grey of a day chart are. */
  readonly legend?: { readonly value: string; readonly compare: string } | null;
  /**
   * Beranda: what a figure opens, the records it counts: the total or the second figure (`row` null),
   * or a row under the total; undefined where it opens none.
   */
  readonly onOpen?:
    ((figure: OverviewFigure, row: string | null) => (() => void) | undefined) | undefined;
  /** Under the figure: keeping it on Beranda, or taking it off. */
  readonly footer?: React.ReactNode;
}): React.JSX.Element {
  // A month of days reads as columns; its rows wait behind "Rincian per hari".
  const [dayRows, setDayRows] = useState(false);
  const rows = figure.days === null || dayRows ? figure.rows : [];
  const openTotal = onOpen?.('main', null);
  const openAside = onOpen?.('aside', null);
  const total = (
    <>
      <Text style={styles.figureName}>{figure.title}</Text>
      <Text style={[styles.total, figure.totalDanger === true && styles.danger]}>
        {figure.totalText}
      </Text>
    </>
  );
  const second =
    aside === null ? null : (
      <>
        {aside.warning ? (
          <View style={styles.asideIcon}>
            <Icon name="warning" size={size.iconChip} color={color.warning} />
          </View>
        ) : null}
        <Text style={[styles.asideText, aside.warning && styles.asideWarning]}>{aside.text}</Text>
      </>
    );
  return (
    <View style={styles.figure} testID={`assistant-figure-${figure.key}`}>
      {/* The total on its own line under the title, the same on every card. */}
      <CoachedView testID={`assistant-total-${figure.key}`}>
        {openTotal === undefined ? (
          total
        ) : (
          <Pressable
            onPress={openTotal}
            accessibilityRole="button"
            accessibilityHint={t('auth.reports.openRecords')}
            style={({ pressed }) => [styles.opens, pressed && styles.pressed]}
            testID={`assistant-open-${figure.key}`}
          >
            <View style={styles.opensText}>{total}</View>
            <Icon name="chevron" size={size.iconInline} color={color.primary} />
          </Pressable>
        )}
      </CoachedView>
      {/* The days it counts, right under the total they date: its own line, the full width. */}
      {days === null ? null : <Text style={styles.figureMeta}>{days}</Text>}
      {comparison === null ? null : (
        <Text style={styles.comparison} testID={`assistant-comparison-${figure.key}`}>
          {comparison}
        </Text>
      )}
      {second === null ? null : openAside === undefined ? (
        <View style={styles.aside} testID={`assistant-aside-${figure.key}`}>
          {second}
        </View>
      ) : (
        <Pressable
          onPress={openAside}
          accessibilityRole="button"
          accessibilityHint={t('auth.reports.openRecords')}
          style={({ pressed }) => [styles.opens, pressed && styles.pressed]}
          testID={`assistant-aside-${figure.key}`}
        >
          <View style={[styles.aside, styles.opensText]}>{second}</View>
          <Icon name="chevron" size={size.iconInline} color={color.primary} />
        </Pressable>
      )}
      {asideAction}
      {figure.filter === null ? null : <Text style={styles.filter}>{figure.filter}</Text>}
      {figure.days === null ? null : (
        <View style={styles.days}>
          <TrendChart
            resting={figure.days.resting}
            kind={figure.days.kind}
            points={figure.days.points}
            formatTick={axisTick(figure.days.whole)}
            whole={figure.days.whole}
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
          onSelect={
            openTotal === undefined ? undefined : (key: string) => onOpen?.('main', key)?.()
          }
          testID={`assistant-rows-${figure.key}`}
        />
      ) : (
        rows.map((row) => {
          const open = onOpen?.('main', row.key);
          return (
            <Pressable
              key={row.key}
              onPress={open}
              disabled={open === undefined}
              accessibilityRole={open === undefined ? undefined : 'button'}
              style={({ pressed }) => [
                styles.row,
                open !== undefined && styles.rowOpens,
                pressed && styles.pressed,
              ]}
              testID={`assistant-row-${figure.key}-${row.key}`}
            >
              <View style={styles.rowLine}>
                <Text style={[styles.rowLabel, row.quiet && styles.rest]}>{row.label}</Text>
                <Text
                  style={[
                    styles.rowValue,
                    row.quiet && styles.rest,
                    open !== undefined && styles.link,
                    row.danger === true && styles.danger,
                  ]}
                >
                  {row.value}
                </Text>
              </View>
            </Pressable>
          );
        })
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
  // A figure that opens its records: its whole line is the target, a chevron at its end.
  opens: {
    minHeight: touch.min,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  opensText: { flex: 1 },
  aside: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  // Level with the first line of the text.
  asideIcon: { marginTop: (type.bodySm.lineHeight - size.iconChip) / 2 },
  asideText: { ...type.bodySm, color: color.textMuted, flexShrink: 1 },
  asideWarning: { color: color.warning, fontWeight: '600' },
  row: {
    gap: space.xs,
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
  },
  rowOpens: { minHeight: touch.min, justifyContent: 'center' },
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
  link: { color: color.primary },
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
