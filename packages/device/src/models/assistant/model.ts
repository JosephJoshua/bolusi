// "Tanya AI" (docs/ai.md, "The assistant's catalog"): an owner's question, the answer the server
// worded, and beside it each figure the answer came from, so every number can be checked. Both apps
// draw these; the wording of periods, stores and amounts lives here once.
import {
  AI_REST_ROW_KEY,
  type AiMeasure,
  type AskRes,
  type ChartSpec,
  type MeasureRes,
} from '@bolusi/schemas';
import { formatMoney, formatNumber, formatShortAmount, t } from '@bolusi/i18n';

import { aiMonthName } from '../ai-limits/model.js';

import { chartSpec } from './spec.js';

/** The longest question the server takes. */
export const ASSISTANT_QUESTION_MAX = 500;

/** Questions to start from, shown until the first is asked: one per kind of figure it can count. */
export const ASSISTANT_EXAMPLES = [
  { id: 'week', question: () => t('auth.assistant.example.week') },
  { id: 'month', question: () => t('auth.assistant.example.month') },
  { id: 'costs', question: () => t('auth.assistant.example.costs') },
  { id: 'parts', question: () => t('auth.assistant.example.parts') },
] as const;

/** One figure the answer was worded from, as a card shows it. */
export interface AssistantFigure {
  readonly key: string;
  /** "Servisan masuk". */
  readonly title: string;
  /** "30 November 2026", "1–30 November 2026", "30 November – 1 Desember 2026". */
  readonly period: string;
  /** "Sorong Kota", "Sorong Kota, Sentani", or "Belum ada toko". */
  readonly stores: string;
  /** "3" or "Rp 150.000". */
  readonly totalText: string;
  /** The breakdown, largest first (days in order); empty for a total. */
  readonly rows: readonly {
    readonly key: string;
    readonly label: string;
    readonly value: string;
    /** Drawn quieter: the folded tail ("12 sparepart lain") or a day with none. */
    readonly quiet: boolean;
    /** Its length against the largest row, 0 to 1, for the bar under it. */
    readonly share: number;
  }[];
  /** Rows per store, person, brand, category or part: each row carries a bar. */
  readonly bars: boolean;
  /** A breakdown by day as columns, every day of the period in order (a day with none is 0). */
  readonly days: AssistantDays | null;
}

/** A day-by-day column chart: one column per day, the tallest labelled. */
export interface AssistantDays {
  readonly columns: readonly {
    readonly day: string;
    /** "30 November 2026: 12", what pointing at or reading the column says. */
    readonly label: string;
    /** The day's figure, 0 for a day with none. */
    readonly value: number;
    readonly share: number;
  }[];
  /** The same days as chart points (`TrendChart`): what pointing at each one says. */
  readonly points: readonly DayPoint[];
  /** Short axis amounts: "1,2 jt", "12". */
  readonly tick: (value: number) => string;
  /** A count, whose axis steps stay whole. */
  readonly whole: boolean;
  /** "Tertinggi Rp 1.305.000 (27 Nov)", over the chart's top line. */
  readonly peak: string;
  /** "1 Nov" and "30 Nov" under the first and last column. */
  readonly first: string;
  readonly last: string;
}

/** One day of a day chart, as `TrendChart` (`@bolusi/ui/chart`) draws and reads it. */
export interface DayPoint {
  readonly key: string;
  readonly value: number;
  readonly compare: null;
  /** "27 Nov". */
  readonly axisLabel: string;
  readonly tip: {
    readonly title: string;
    readonly value: string;
    readonly compare: null;
    readonly change: null;
  };
}

/** The longest period drawn as day columns; a longer one keeps its rows only. */
export const ASSISTANT_DAYS_MAX = 62;

/** A figure of an answer, with what keeping it on Beranda saves. */
export interface AnsweredFigure extends AssistantFigure {
  readonly spec: ChartSpec;
}

export interface AssistantAnswer {
  /** Null when nothing could answer it. */
  readonly answer: string | null;
  readonly figures: readonly AnsweredFigure[];
}

/** Why there is no answer, as the screen says it. */
export type AssistantFailure = 'offline' | 'denied' | 'budget' | 'unavailable';

export type AssistantOutcome =
  | { readonly kind: 'answered'; readonly answer: AssistantAnswer }
  | { readonly kind: AssistantFailure };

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
    columns: days.map((day) => {
      const value = byDay.get(day) ?? 0;
      return {
        day,
        label: `${dayName(day)}: ${amount(result.unit, value)}`,
        value,
        share: peak === 0 ? 0 : Math.max(0, value) / peak,
      };
    }),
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
    whole: result.unit !== 'rupiah',
    tick: result.unit === 'rupiah' ? formatShortAmount : (value) => formatNumber(value),
    peak: t('auth.assistant.peak', { amount: amount(result.unit, peak), day: shortDay(peakDay) }),
    first: shortDay(days[0] ?? result.from),
    last: shortDay(days[days.length - 1] ?? result.to),
  };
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
      : days.columns.map((column) => ({ key: column.day, label: column.day, value: column.value }));
  return {
    key: `${String(index)}:${result.measure}:${result.by}`,
    title: measureName(result.measure),
    period: periodName(result.from, result.to),
    stores:
      result.stores.length === 0
        ? t('auth.assistant.noStores')
        : // A store's name never breaks across lines; the list breaks between names.
          result.stores.map((store) => store.name.replace(/ /g, '\u00A0')).join(', '),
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
                  : row.label,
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

export function assistantAnswer(res: AskRes): AssistantAnswer {
  return {
    // An amount never breaks after "Rp", however the model spaced it.
    answer: res.answer === null ? null : res.answer.replace(/\bRp\s+(?=\d)/g, 'Rp\u00A0'),
    figures: res.results.map((result, index) => ({
      ...assistantFigure(result, index),
      spec: chartSpec(result, res.today),
    })),
  };
}

/** Why no answer came, as the screen says it. */
export function assistantFailure(reason: AssistantFailure): string {
  return t(`auth.assistant.failure.${reason}`);
}
