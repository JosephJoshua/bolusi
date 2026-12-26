// One figure of Tanya AI as a card shows it (docs/ai.md, "The assistant's catalog"): what it counts,
// over which days and stores, its total and its breakdown. The answers, the saved charts and Beranda
// all draw it; the wording of periods, stores and amounts lives here once. NODE-SAFE.
import { formatMoney, formatNumber, formatShortAmount, t } from '@bolusi/i18n';
import {
  AI_FILTERS,
  AI_REST_ROW_KEY,
  type AiFilters,
  type AiMeasure,
  type ChartSpec,
  type MeasureRes,
} from '@bolusi/schemas';

import { aiMonthName } from '../ai-limits/model.js';

/** One figure the answer was worded from, as a card shows it. */
export interface AssistantFigure {
  readonly key: string;
  /** "Servisan masuk". */
  readonly title: string;
  /**
   * "30 November 2026", "1–30 November 2026", "30 November – 1 Desember 2026"; "Per 30 November
   * 2026" for what stood at the end of a day (stock on hand).
   */
  readonly period: string;
  /**
   * What it was narrowed to, "Merek Samsung · Teknisi Andi" (a part by its own words, under a title
   * that already says "Sparepart"), or null for everything.
   */
  readonly filter: string | null;
  /** "Sorong Kota", "Sorong Kota, Sentani", or "Belum ada toko". */
  readonly stores: string;
  /**
   * The line under the title: the period, then the stores, unless the rows already name each
   * store ("1–30 November 2026 · Sorong Kota, Sentani", or "1–30 November 2026" per store).
   */
  readonly meta: string;
  /** "3" or "Rp 150.000". */
  readonly totalText: string;
  /** The total is a loss ("Rugi Rp 500.000"), drawn in the danger colour beside its word. */
  readonly totalDanger?: boolean;
  /** The breakdown, largest first (days in order); empty for a total. */
  readonly rows: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: string;
    /** Drawn quieter: the folded tail ("12 sparepart lain") or a day with none. */
    readonly quiet: boolean;
    /** Its length against the largest row, 0 to 1, for the bar under it. */
    readonly share: number;
    /** A loss, drawn in the danger colour beside its word. */
    readonly danger?: boolean;
  }[];
  /** Rows per store, person, brand, category or part: each row carries a bar. */
  readonly bars: boolean;
  /** A breakdown by day as columns, every day of the period in order (a day with none is 0). */
  readonly days: AssistantDays | null;
}

/** A day-by-day chart: every day of the period in order, a day with none at 0. */
export interface AssistantDays {
  /** The days as chart points (`TrendChart`): what pointing at each one says. */
  readonly points: readonly DayPoint[];
  /** A line over a long period, columns over a short one. */
  readonly kind: 'area' | 'columns';
  /** A count, whose axis steps stay whole; otherwise the axis says rupiah. */
  readonly whole: boolean;
  /** "Tertinggi Rp 1.305.000 (27 Nov)", said over the chart and read out for it. */
  readonly peak: string;
  /** The same, as the phone's readout shows it until a day is touched: "Tertinggi, 27 Nov". */
  readonly resting: { readonly title: string; readonly value: string; readonly key?: string };
}

/** One day of a day chart, as `TrendChart` (`@bolusi/ui/chart`) draws and reads it. */
export interface DayPoint {
  readonly key: string;
  readonly value: number;
  /** The same day of the period it is compared with (Beranda), or null. */
  readonly compare: number | null;
  /** "27 Nov". */
  readonly axisLabel: string;
  readonly tip: {
    readonly title: string;
    readonly value: string;
    readonly compare: string | null;
    readonly change: string | null;
  };
}

/** The most days drawn as columns; more read better as a line. */
export const ASSISTANT_COLUMNS_MAX = 14;

/** The longest period drawn as a day chart; a longer one keeps its rows only. */
export const ASSISTANT_DAYS_MAX = 62;

/** A figure of an answer, with what keeping it on Beranda saves. */
export interface AnsweredFigure extends AssistantFigure {
  readonly spec: ChartSpec;
}

/** What a measure counts, as the owner knows it. */
export function measureName(measure: AiMeasure): string {
  return t(`auth.assistant.measure.${measure}`);
}

/** `2026-11-30` → "30 November 2026". */
function dayName(day: string): string {
  const [year, month, date] = day.split('-');
  return `${String(Number(date))} ${aiMonthName(`${year ?? ''}-${month ?? ''}`)}`;
}

/** A store-day range as a person reads it, the shared month or year said once. */
export function periodName(from: string, to: string): string {
  if (from === to) return dayName(from);
  const [fy, fm, fd] = from.split('-');
  const [ty, tm] = to.split('-');
  if (fy === ty && fm === tm) return `${String(Number(fd))}–${dayName(to)}`;
  if (fy === ty) return `${dayName(from).replace(` ${fy ?? ''}`, '')} – ${dayName(to)}`;
  return `${dayName(from)} – ${dayName(to)}`;
}

/** A filter as the card says it, in the catalog's order. */
export function filterName(filter: AiFilters | undefined): string | null {
  if (filter === undefined) return null;
  const parts = AI_FILTERS.flatMap((name) => {
    const words = filter[name];
    return words === undefined ? [] : [t(`auth.assistant.filter.${name}`, { words })];
  });
  return parts.length === 0 ? null : parts.join(' · ');
}

function amount(unit: MeasureRes['unit'], value: number): string {
  return unit === 'rupiah' ? formatMoney(value) : formatNumber(value);
}

/** Every store day from `from` to `to`, both included. */
function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  const end = Date.parse(`${to}T00:00:00Z`);
  for (let at = Date.parse(`${from}T00:00:00Z`); at <= end; at += 86_400_000) {
    days.push(new Date(at).toISOString().slice(0, 10));
  }
  return days;
}

/** `2026-11-30` → "30 Nov". */
function shortDay(day: string): string {
  return dayName(day)
    .split(' ')
    .slice(0, 2)
    .map((part, i) => (i === 1 ? part.slice(0, 3) : part))
    .join(' ');
}

function dayColumns(result: MeasureRes): AssistantDays | null {
  if (result.by !== 'day') return null;
  const days = daysBetween(result.from, result.to);
  if (days.length < 2 || days.length > ASSISTANT_DAYS_MAX) return null;
  const byDay = new Map(result.rows.map((row) => [row.key, row.value]));
  const peak = Math.max(0, ...days.map((day) => byDay.get(day) ?? 0));
  const peakDay = days.find((day) => (byDay.get(day) ?? 0) === peak) ?? result.from;
  return {
    points: days.map((day) => {
      const value = byDay.get(day) ?? 0;
      return {
        key: day,
        value,
        compare: null,
        axisLabel: shortDay(day),
        tip: {
          title: dayName(day),
          value: amount(result.unit, value),
          compare: null,
          change: null,
        },
      };
    }),
    kind: days.length > ASSISTANT_COLUMNS_MAX ? 'area' : 'columns',
    whole: result.unit !== 'rupiah',
    // Days that all stand at nothing have no highest.
    peak:
      peak === 0
        ? t('auth.assistant.flat', { amount: amount(result.unit, 0) })
        : t('auth.assistant.peak', { amount: amount(result.unit, peak), day: shortDay(peakDay) }),
    resting: {
      title:
        peak === 0
          ? t('auth.assistant.flatDays')
          : t('auth.assistant.peakDay', { day: dayName(peakDay) }),
      value: amount(result.unit, peak),
    },
  };
}

/** Short axis amounts of a day chart: "1,2 jt", "12". */
export function axisTick(whole: boolean): (value: number) => string {
  return whole ? (value) => formatNumber(value) : formatShortAmount;
}

const REST_NAMES = {
  item: 'auth.assistant.row.rest.item',
  brand: 'auth.assistant.row.rest.brand',
  supplier: 'auth.assistant.row.rest.supplier',
} as const;

/** A row's name: its own, or this app's words for a row of none and for the folded tail. */
function rowName(by: MeasureRes['by'], row: MeasureRes['rows'][number]): string {
  if (row.key === '' && by === 'technician') return t('auth.assistant.row.noTechnician');
  if (row.key === '' && by === 'brand') return t('auth.assistant.row.noBrand');
  return row.folded !== undefined && (by === 'item' || by === 'brand' || by === 'supplier')
    ? t(REST_NAMES[by], { count: formatNumber(row.folded) })
    : row.label;
}

export function assistantFigure(result: MeasureRes, index: number): AssistantFigure {
  // Bars measure against the largest named row; the folded rest has no bar.
  const largest = Math.max(
    0,
    ...result.rows.filter((row) => row.key !== AI_REST_ROW_KEY).map((row) => row.value),
  );
  const days = dayColumns(result);
  // Under a day chart every day is a row (a day with none says so), named short: the card
  // already says the month and year.
  const rows: readonly MeasureRes['rows'][number][] =
    days === null
      ? result.rows
      : days.points.map((point) => ({ key: point.key, label: point.key, value: point.value }));
  const stores =
    result.stores.length === 0
      ? t('auth.assistant.noStores')
      : // A store's name never breaks across lines; the list breaks between names.
        result.stores.map((store) => store.name.replace(/ /g, '\u00A0')).join(', ');
  const period =
    result.snapshot === true
      ? t('auth.assistant.asOf', { day: dayName(result.to) })
      : periodName(result.from, result.to);
  return {
    key: `${String(index)}:${result.measure}:${result.by}`,
    title: measureName(result.measure),
    period,
    filter: filterName(result.filter),
    stores,
    meta: result.by === 'store' && result.stores.length > 0 ? period : `${period} · ${stores}`,
    totalText: amount(result.unit, result.total),
    rows:
      result.by === 'total'
        ? []
        : rows.map((row) => ({
            key: row.key,
            label:
              days !== null
                ? shortDay(row.key)
                : result.by === 'day'
                  ? dayName(row.key)
                  : rowName(result.by, row),
            value: amount(result.unit, row.value),
            quiet: row.key === AI_REST_ROW_KEY || (days !== null && row.value === 0),
            share:
              largest === 0 || row.key === AI_REST_ROW_KEY
                ? 0
                : Math.min(1, Math.max(0, row.value) / largest),
          })),
    bars: result.by !== 'total' && result.by !== 'day' && result.rows.length > 1,
    days,
  };
}
