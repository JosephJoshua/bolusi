// "Tanya AI" (docs/ai.md, "The assistant's catalog"): an owner's question, the answer the server
// worded, and beside it each figure the answer came from, so every number can be checked. Both apps
// draw these; the wording of periods, stores and amounts lives here once.
import {
  type AiDraft,
  type AiMemory,
  type AskLook,
  type AskRes,
  type AskStep,
  type ConversationRes,
  type ConversationsRes,
  type MemoriesRes,
  type SummaryRes,
  storeDayOf,
} from '@bolusi/schemas';
import { t } from '@bolusi/i18n';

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
  /** Work filled in from the question, for the person to check and save on its card. */
  readonly drafts: readonly AnsweredDraft[];
  /** What it remembered from the question, for the person to see and take back. */
  readonly remembered: readonly AiMemory[];
  /** What it no longer remembers since: an earlier answer stops showing it as remembered. */
  readonly forgot: readonly string[];
  /** The evening summary the answer is, shown in place of its words; null for any other answer. */
  readonly summary: SummaryView | null;
  /** The conversation and turn it was kept as, when the server kept it. */
  readonly conversationId: string | null;
  readonly turnId: string | null;
}

/** A drafted piece of work, shown under the answer as the card that saves it. */
export interface AnsweredDraft {
  readonly key: string;
  readonly draft: AiDraft;
  /** The answer that drafted it; what is saved from it carries the AI mark. Null if not kept. */
  readonly turnId: string | null;
}

/** The answers whose drafts a later answer of the conversation corrected: those are not saved. */
export function correctedAnswers(
  turns: readonly { readonly outcome: AssistantOutcome | null }[],
): ReadonlySet<string> {
  return new Set(
    turns.flatMap(({ outcome }) =>
      outcome?.kind !== 'answered'
        ? []
        : outcome.answer.drafts.flatMap(({ draft }) =>
            draft.kind === 'repair.message' ? [] : (draft.replaces ?? []),
          ),
    ),
  );
}

/** What later answers of the conversation no longer remember. */
export function forgottenLater(
  turns: readonly { readonly outcome: AssistantOutcome | null }[],
): ReadonlySet<string> {
  return new Set(
    turns.flatMap(({ outcome }) => (outcome?.kind === 'answered' ? outcome.answer.forgot : [])),
  );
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
    drafts: (res.drafts ?? []).map((draft, index) => ({
      key: `${draft.kind}:${String(index)}`,
      draft,
      turnId: res.turnId ?? null,
    })),
    remembered: res.remembered ?? [],
    forgot: res.forgot ?? [],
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

/** The day something was kept, as the lists say it. */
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

/** Something Tanya AI remembers for the person, as "Yang diingat" lists it. */
export interface AssistantMemory {
  readonly id: string;
  readonly text: string;
  /** "Hari ini", "Kemarin" or "28 November 2026": when it was told. */
  readonly when: string;
}

export function assistantMemories(res: MemoriesRes, now: number): readonly AssistantMemory[] {
  return res.memories.map(({ id, text, keptAt }) => ({
    id,
    text,
    when: conversationWhen(keptAt, now),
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
          ...(turn.remembered === undefined ? {} : { remembered: turn.remembered }),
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
