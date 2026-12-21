// "Tanya AI" (docs/ai.md, "The assistant's catalog"): an owner's question, the answer the server
// worded, and beside it each figure the answer came from, so every number can be checked. Both apps
// draw these; the wording of periods, stores and amounts lives here once.
import {
  AI_FILTERS,
  AI_REST_ROW_KEY,
  ASK_SOURCE_MARK,
  type AiDraft,
  type AiFilters,
  type AiMeasure,
  type AskLook,
  type AskRes,
  type AskStep,
  type ChartSpec,
  type ConversationRes,
  type ConversationsRes,
  type MeasureRes,
  type SummaryRes,
  storeDayOf,
} from '@bolusi/schemas';
import type { CommandFrom } from '@bolusi/core';
import { formatMoney, formatNumber, formatShortAmount, t } from '@bolusi/i18n';

import { aiMonthName } from '../ai-limits/model.js';

import { chartSpec } from './spec.js';
import { summaryView, type SummaryView } from './summary.js';

/** The longest question the server takes. */
export const ASSISTANT_QUESTION_MAX = 500;

/** Questions to start from, shown until the first is asked: one per kind of figure it can count. */
export const ASSISTANT_EXAMPLES = [
  { id: 'week', question: () => t('auth.assistant.example.week') },
  { id: 'month', question: () => t('auth.assistant.example.month') },
  { id: 'costs', question: () => t('auth.assistant.example.costs') },
  { id: 'parts', question: () => t('auth.assistant.example.parts') },
  { id: 'stock', question: () => t('auth.assistant.example.stock') },
] as const;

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
  /** Short axis amounts: "1,2 jt", "12". */
  readonly tick: (value: number) => string;
  /** A count, whose axis steps stay whole. */
  readonly whole: boolean;
  /** "Tertinggi Rp 1.305.000 (27 Nov)", said over the chart and read out for it. */
  readonly peak: string;
  /** The same, as the phone's readout shows it until a day is touched: "Tertinggi, 27 Nov". */
  readonly resting: { readonly title: string; readonly value: string };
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

export interface AssistantAnswer {
  /** Null when nothing could answer it. */
  readonly answer: string | null;
  readonly figures: readonly AnsweredFigure[];
  /** Questions to ask next, or the choices of a question back; tapping one asks it. */
  readonly followUps: readonly string[];
  /** Work filled in from the question, to open on its usual screen; never saved here. */
  readonly drafts: readonly AnsweredDraft[];
  /** The evening summary the answer is, shown in place of its words; null for any other answer. */
  readonly summary: SummaryView | null;
  /** The conversation and turn it was kept as, when the server kept it. */
  readonly conversationId: string | null;
  readonly turnId: string | null;
}

/** A drafted piece of work as the answer shows it, above the button that opens it. */
export interface AnsweredDraft {
  readonly key: string;
  readonly draft: AiDraft;
  /** The answer that drafted it; what is saved from it carries the AI mark. Null if not kept. */
  readonly turnId: string | null;
  /** "Biaya toko", "Pesanan ke supplier", "Pesan ke pelanggan". */
  readonly title: string;
  /** The one thing it is about, large: the amount, the supplier, or the customer. */
  readonly headline: string;
  /** What else it fills in, one line each: what for and its category, or each part. */
  readonly lines: readonly string[];
  /** Words it wrote for someone else, shown as they will read them (a customer message); else null. */
  readonly quote: string | null;
  /** What it could not fill in and the person must ("Belum ada di daftar barang: …"); else null. */
  readonly warning: string | null;
  /** "Buka di Kas", "Buka di Belanja", "Buka WhatsApp". */
  readonly open: string;
  /** What the card says when opening it failed; null for work that always opens. */
  readonly openFailed: string | null;
}

/**
 * Where each kind of drafted work opens, filled in; a kind left out cannot open here. An opener that
 * can fail (WhatsApp, a servisan this device does not hold) answers false, and the card says so.
 */
export type DraftOpeners = {
  readonly [K in AiDraft['kind']]?: (
    draft: Extract<AiDraft, { readonly kind: K }>,
    from: CommandFrom | undefined,
  ) => void | Promise<boolean>;
};

/** Opens a draft where it is saved, or null when this person or device has nowhere to open it. */
export function draftOpener(
  openers: DraftOpeners,
  answered: AnsweredDraft,
): (() => void | Promise<boolean>) | null {
  const { draft } = answered;
  // What is saved from it carries the AI mark, with the answer that drafted it.
  const from = answered.turnId === null ? undefined : { aiTurnId: answered.turnId };
  switch (draft.kind) {
    case 'purchasing.order': {
      const open = openers['purchasing.order'];
      return open === undefined ? null : () => open(draft, from);
    }
    case 'repair.message': {
      const open = openers['repair.message'];
      return open === undefined ? null : () => open(draft, from);
    }
    case 'money.cost': {
      const open = openers['money.cost'];
      return open === undefined ? null : () => open(draft, from);
    }
  }
}

/** A draft as the answer shows it. */
export function answeredDraft(
  draft: AiDraft,
  index: number,
  turnId: string | null = null,
): AnsweredDraft {
  const key = `${draft.kind}:${String(index)}`;
  if (draft.kind === 'repair.message') {
    return {
      key,
      draft,
      turnId,
      title: t('auth.assistant.draft.message.title'),
      headline: draft.customerName,
      lines: [
        t('auth.assistant.draft.message.servisan', {
          number: draft.ticketNumber,
          // The phone's name stays on one line ("Samsung Galaxy A14"), never split mid-name.
          device: draft.device.replace(/ /g, '\u00a0'),
        }),
      ],
      quote: draft.note,
      warning: null,
      open: t('auth.assistant.draft.message.open'),
      openFailed: t('auth.assistant.draft.message.failed'),
    };
  }
  if (draft.kind === 'purchasing.order') {
    return {
      key,
      draft,
      turnId,
      title: t('auth.assistant.draft.order.title'),
      headline: draft.supplierName ?? t('auth.assistant.draft.order.noSupplier'),
      lines: draft.lines.map((line) =>
        t('auth.assistant.draft.order.line', { qty: formatNumber(line.qty), name: line.name }),
      ),
      quote: null,
      warning:
        draft.unmatched.length === 0
          ? null
          : t('auth.assistant.draft.order.unmatched', { parts: draft.unmatched.join(', ') }),
      open: t('auth.assistant.draft.order.open'),
      openFailed: null,
    };
  }
  return {
    key,
    draft,
    turnId,
    title: t('auth.assistant.draft.cost.title'),
    headline:
      draft.amountRp === null
        ? t('auth.assistant.draft.cost.noAmount')
        : formatMoney(draft.amountRp),
    // What for and its category on one line, as the Kas form shows them.
    lines: [
      [
        ...(draft.reason.trim() === '' ? [] : [draft.reason.trim()]),
        ...(draft.categoryName === undefined || draft.categoryName === null
          ? []
          : [draft.categoryName]),
      ].join(' · '),
    ].filter((line) => line !== ''),
    quote: null,
    warning: null,
    open: t('auth.assistant.draft.cost.open'),
    openFailed: null,
  };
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

/** What one look-up looks at: "servisan masuk", "laporan Penjualan", "servisan “S1A-0100”". */
function lookText(look: AskLook): string {
  switch (look.kind) {
    case 'figure':
      return measureName(look.measure).toLowerCase();
    case 'report':
      return t('auth.assistant.look.report', { report: t(`auth.reports.tab.${look.report}`) });
    case 'sum':
    case 'draft':
      return t(`auth.assistant.look.${look.kind}`);
    default: {
      const what = t(`auth.assistant.look.${look.kind}`);
      return look.words === undefined
        ? what
        : t('auth.assistant.look.named', { what, words: look.words });
    }
  }
}

/**
 * What the assistant is doing now, as the person reads it while waiting: "Memeriksa servisan masuk
 * dan pembayaran masuk…". Each thing named once.
 */
export function askStepText(step: AskStep): string {
  if (step.kind === 'thinking') return t('auth.assistant.step.thinking');
  const names = [...new Set(step.at.map(lookText))];
  const last = names.pop() ?? '';
  const things =
    names.length === 0 ? last : `${names.join(', ')} ${t('auth.assistant.step.and')} ${last}`;
  return t('auth.assistant.step.looking', { things });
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
    tick: result.unit === 'rupiah' ? formatShortAmount : (value) => formatNumber(value),
    peak: t('auth.assistant.peak', { amount: amount(result.unit, peak), day: shortDay(peakDay) }),
    resting: {
      title: t('auth.assistant.peakDay', { day: dayName(peakDay) }),
      value: amount(result.unit, peak),
    },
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

/** The answer's words alone, finished or still being written: its source marks and bold taken off. */
export function plainAnswer(answer: string): string {
  return (
    answer
      .replace(ASK_SOURCE_MARK, '')
      // A mark still being written at the end is not words yet.
      .replace(/\[\[?S?\d*\]?$/, '')
      .replace(/\*\*/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      // An amount never breaks after "Rp", however the model spaced it.
      .replace(/\bRp\s+(?=\d)/g, 'Rp\u00A0')
  );
}

export function assistantAnswer(res: AskRes, summary?: SummaryRes): AssistantAnswer {
  return {
    answer: res.answer === null ? null : plainAnswer(res.answer),
    figures: res.sources
      .flatMap((source) => (source.kind === 'figure' ? [source.figure] : []))
      .map((result, index) => ({
        ...assistantFigure(result, index),
        spec: chartSpec(result, res.today),
      })),
    followUps: res.followUps ?? [],
    drafts: (res.drafts ?? []).map((draft, index) =>
      answeredDraft(draft, index, res.turnId ?? null),
    ),
    summary: summary === undefined ? null : summaryView(summary),
    conversationId: res.conversationId ?? null,
    turnId: res.turnId ?? null,
  };
}

/** One question of a conversation and what came back. */
export interface AssistantTurn {
  readonly key: string;
  readonly question: string;
  /** Null while it is being answered. */
  readonly outcome: AssistantOutcome | null;
  /** Its answer is no longer shown: the person may not read a figure it came from any more. */
  readonly hidden: boolean;
  /** The person's thumbs up (true) or down (false), if given. */
  readonly helpful: boolean | null;
}

/** A kept conversation, as the history lists it. */
export interface AssistantConversation {
  readonly id: string;
  readonly title: string;
  /** "Hari ini", "Kemarin" or "28 November 2026", by the store day. */
  readonly when: string;
}

/** The store day of an epoch-ms time, `2026-11-30`. */
function localDay(at: number): string {
  return storeDayOf(at);
}

/** When a conversation was last asked in, as the history says it. */
export function conversationWhen(updatedAt: number, now: number): string {
  const day = localDay(updatedAt);
  if (day === localDay(now)) return t('auth.assistant.history.today');
  if (day === localDay(now - 86_400_000)) return t('auth.assistant.history.yesterday');
  return dayName(day);
}

export function assistantConversations(
  res: ConversationsRes,
  now: number,
): readonly AssistantConversation[] {
  return res.conversations.map((one) => ({
    id: one.id,
    title: one.title,
    when: conversationWhen(one.updatedAt, now),
  }));
}

/** A reopened conversation's turns, each answered as it was then. */
export function conversationTurns(res: ConversationRes): readonly AssistantTurn[] {
  return res.turns.map((turn) => ({
    key: turn.id,
    question: turn.question,
    outcome: {
      kind: 'answered',
      answer: assistantAnswer(
        {
          answer: turn.answer,
          sources: turn.sources,
          today: turn.today,
          followUps: turn.followUps,
          ...(turn.drafts === undefined ? {} : { drafts: turn.drafts }),
          conversationId: res.id,
          turnId: turn.id,
        },
        turn.summary,
      ),
    },
    hidden: turn.hidden === true,
    helpful: turn.helpful,
  }));
}

/** Where an answer was kept on the server, to ask on in and rate; null when it was not kept. */
export function assistantKept(
  outcome: AssistantOutcome,
): { readonly conversationId: string; readonly turnId: string } | null {
  if (outcome.kind !== 'answered') return null;
  const { conversationId, turnId } = outcome.answer;
  return conversationId === null || turnId === null ? null : { conversationId, turnId };
}

/** Why no answer came, as the screen says it. */
export function assistantFailure(reason: AssistantFailure): string {
  return t(`auth.assistant.failure.${reason}`);
}

/** What asking the server to write down a question asked out loud came to. */
export type TranscribeOutcome =
  | { readonly kind: 'written'; readonly text: string }
  | { readonly kind: 'unheard' }
  | { readonly kind: AssistantFailure };

/** The words written down, or null when nothing usable came back. */
export function transcribedText(outcome: TranscribeOutcome): string | null {
  return outcome.kind === 'written' ? outcome.text : null;
}

/** Why a question asked out loud did not reach the question field, as the screen says it. */
export function voiceFailure(
  reason:
    'micDenied' | 'noMic' | 'tooShort' | 'tooLong' | Exclude<TranscribeOutcome['kind'], 'written'>,
): string {
  return t(`auth.assistant.voice.problem.${reason}`);
}

/** "Mendengarkan… 0:07". */
export function voiceListening(seconds: number): string {
  return t('auth.assistant.voice.listening', {
    time: `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`,
  });
}
