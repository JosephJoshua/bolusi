// "Tanya AI" (docs/ai.md, "The assistant's catalog"): an owner's question, the answer the server
// worded, and beside it each figure the answer came from, so every number can be checked. Both apps
// draw these; the wording of periods, stores and amounts lives here once.
import {
  type AiDraft,
  type AskLook,
  type AskRes,
  type AskStep,
  type ConversationRes,
  type ConversationsRes,
  type SummaryRes,
  storeDayOf,
} from '@bolusi/schemas';
import type { CommandFrom } from '@bolusi/core';
import { formatMoney, formatNumber, t } from '@bolusi/i18n';

import { aiDayName } from '../ai-limits/model.js';

import { answerBlocks, answerSources, type AnswerBlock, type AnswerSource } from './answer.js';
import { measureName } from './figure.js';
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

export interface AssistantAnswer {
  /** Its words, with each source where they name it; empty when nothing could answer it. */
  readonly blocks: readonly AnswerBlock[];
  /** What else it was worded from, waiting behind "Sumber lain": each number can be checked. */
  readonly others: readonly AnswerSource[];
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

/** Whether a source shows more than the one number the answer's words already say. */
const hasRows = (source: AnswerSource): boolean =>
  source.kind === 'list' || source.figure.rows.length > 0;

export function assistantAnswer(res: AskRes, summary?: SummaryRes): AssistantAnswer {
  const sources = answerSources(res.sources, res.today ?? storeDayOf(Date.now()));
  const words = answerBlocks(res.answer ?? '', sources);
  const placed = words.flatMap((block) => (block.kind === 'source' ? [block.source] : []));
  // An answer that names none still shows what it came down to: the last list it looked up.
  const last = placed.length > 0 ? undefined : sources.filter(hasRows).at(-1);
  const shown = last === undefined ? placed : [last];
  return {
    blocks:
      last === undefined
        ? words
        : [...words, { kind: 'source', key: `source:${last.ref}`, source: last }],
    others: sources.filter((source) => !shown.includes(source)),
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
  return aiDayName(day);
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
