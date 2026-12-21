// Saved Tanya AI charts (docs/ai.md, "Saved charts"): a figure kept as a spec, so Beranda counts it
// again from fresh figures each time it is opened, with no model and no cost. NODE-SAFE.
import { t } from '@bolusi/i18n';
import type { ChartPeriod, ChartsRes } from '@bolusi/schemas';

import { assistantFigure, measureName, type AssistantFigure } from './figure.js';

/** One saved chart on Beranda: its figure counted now, or why it cannot be. */
export interface SavedChart {
  readonly id: string;
  /** What it counts, said even when it can no longer be counted. */
  readonly title: string;
  /** "Bulan ini", "Minggu ini", "7 hari terakhir", or null for a fixed range. */
  readonly period: string | null;
  /** Null when the person may no longer read this figure in any of its stores. */
  readonly figure: AssistantFigure | null;
}

export function periodLabel(period: ChartPeriod): string | null {
  switch (period.kind) {
    case 'month':
      return t('auth.charts.period.month');
    case 'week':
      return t('auth.charts.period.week');
    case 'days':
      return period.days === 1
        ? t('auth.charts.period.today')
        : t('auth.charts.period.days', { days: period.days });
    case 'range':
      return null;
  }
}

export function savedCharts(res: ChartsRes): readonly SavedChart[] {
  return res.charts.map((chart, index) => ({
    id: chart.id,
    title: measureName(chart.spec.measure),
    period: periodLabel(chart.spec.period),
    figure:
      chart.result === null ? null : { ...assistantFigure(chart.result, index), key: chart.id },
  }));
}
