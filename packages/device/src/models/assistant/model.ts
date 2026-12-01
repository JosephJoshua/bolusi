// "Tanya AI" (docs/ai.md, "The assistant's catalog"): an owner's question, the answer the server
// worded, and beside it each figure the answer came from, so every number can be checked. Both apps
// draw these; the wording of periods, stores and amounts lives here once.
import { AI_REST_ROW_KEY, type AiMeasure, type AskRes, type MeasureRes } from '@bolusi/schemas';
import { formatMoney, formatNumber, t } from '@bolusi/i18n';

import { aiMonthName } from '../ai-limits/model.js';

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
    /** The folded tail ("12 sparepart lain"), drawn quieter than a real row. */
    readonly rest: boolean;
  }[];
}

export interface AssistantAnswer {
  /** Null when nothing could answer it. */
  readonly answer: string | null;
  readonly figures: readonly AssistantFigure[];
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

export function assistantFigure(result: MeasureRes, index: number): AssistantFigure {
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
        : result.rows.map((row) => ({
            key: row.key,
            label: result.by === 'day' ? dayName(row.key) : row.label,
            value: amount(result.unit, row.value),
            rest: row.key === AI_REST_ROW_KEY,
          })),
  };
}

export function assistantAnswer(res: AskRes): AssistantAnswer {
  return {
    // An amount never breaks after "Rp", however the model spaced it.
    answer: res.answer === null ? null : res.answer.replace(/\bRp\s+(?=\d)/g, 'Rp\u00A0'),
    figures: res.results.map(assistantFigure),
  };
}

/** Why no answer came, as the screen says it. */
export function assistantFailure(reason: AssistantFailure): string {
  return t(`auth.assistant.failure.${reason}`);
}
