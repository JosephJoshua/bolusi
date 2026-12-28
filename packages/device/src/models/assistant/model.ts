// "Tanya AI" (docs/ai.md, "The assistant's catalog"): an owner's question, the answer the server
// worded, and beside it each figure the answer came from, so every number can be checked. Both apps
// draw these; the wording of periods, stores and amounts lives here once.
import {
  AI_HABIT_QUIET_DAYS,
  type AiDraft,
  type AiMemory,
  type AskChoice,
  type AskedFile,
  type AskFileTrouble,
  type AskLook,
  type AskRes,
  type AskStep,
  type ConversationRes,
  type ConversationsRes,
  type MediaRef,
  type MemoriesRes,
  type NewerDraft,
  type ReminderDraft,
  type SummaryRes,
  draftIdOf,
  storeDayOf,
} from '@bolusi/schemas';
import { formatDayTime, t } from '@bolusi/i18n';
import type { DraftEnd } from '@bolusi/modules/screen-kit';

import { aiDayName } from '../ai-limits/model.js';
import { fileSize } from '../chat/words.js';

import {
  answerBlocks,
  answerSources,
  type AnswerBlock,
  type AnswerData,
  type AnswerSource,
} from './answer.js';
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
  { id: 'chat', question: () => t('auth.assistant.example.chat') },
  { id: 'reminder', question: () => t('auth.assistant.example.reminder') },
] as const;

export interface AssistantAnswer {
  /** Its words, with each source where they name it; empty when nothing could answer it. */
  readonly blocks: readonly AnswerBlock[];
  /** What else it was worded from, waiting behind "Sumber lain": each number can be checked. */
  readonly others: readonly AnswerData[];
  /** Questions to ask next; tapping one asks it. */
  readonly followUps: readonly string[];
  /** What answers it when it is a question back, its best guess first; tapping one says it. */
  readonly choices: readonly AskChoice[];
  /** Work filled in from the question, for the person to check and save on its card. */
  readonly drafts: readonly AnsweredDraft[];
  /** What it remembered from the question, for the person to see and take back. */
  readonly remembered: readonly AiMemory[];
  /** The reminders it switched off or on, each shown with its switch as it is now. */
  readonly switched: readonly string[];
  /** The drafts the person no longer wanted, by this one's turn. */
  readonly dropped: readonly string[];
  /** What it no longer remembers since: an earlier answer stops showing it as remembered. */
  readonly forgot: readonly string[];
  /** The evening summary the answer is, shown in place of its words; null for any other answer. */
  readonly summary: SummaryView | null;
  /** The conversation and turn it was kept as, when the server kept it. */
  readonly conversationId: string | null;
  readonly turnId: string | null;
}

/**
 * The choices still to tap: of the last question answered, so one that failed or was stopped after a
 * tap leaves them there to tap again.
 */
export function openChoices(
  turns: readonly {
    readonly outcome: AssistantOutcome | null;
    readonly hidden: boolean;
  }[],
): readonly AskChoice[] {
  const last = [...turns].reverse().find((one) => one.hidden || one.outcome?.kind === 'answered');
  return last?.outcome?.kind === 'answered' && !last.hidden ? last.outcome.answer.choices : [];
}

/** Whether what came back is a question to the person. */
export const askedBack = (outcome: AssistantOutcome | null): boolean =>
  outcome?.kind === 'answered' && outcome.answer.choices.length > 0;

/** The turns as `draftReceipt` looks for a cost's photo among them. */
export const receiptTurns = <T extends { readonly outcome: AssistantOutcome | null }>(
  turns: readonly T[],
) =>
  turns.map((turn) => ({
    ...turn,
    askedBack: askedBack(turn.outcome),
    work: turn.outcome?.kind === 'answered' ? turn.outcome.answer.drafts : [],
  }));

/** A drafted piece of work, shown under the answer as the card that saves it. */
export interface AnsweredDraft {
  readonly key: string;
  /** `newer` is work this app is too old to show: a line in its place says to update the app. */
  readonly draft: AiDraft | (NewerDraft & { readonly kind: 'newer' });
  /** What it is known by and saved under (`draftIdOf`). Null when the answer was not kept. */
  readonly turnId: string | null;
}

/** One that is saved in the app itself, on its module's own card. */
export interface AnsweredWork extends AnsweredDraft {
  /** The photo of a cost's receipt, where the question that drafted it came with one. */
  readonly receipt: MediaRef | null;
  readonly draft: Exclude<AiDraft, ReminderDraft>;
}

/** The drafts a later one corrected, or the person dropped: those are not saved. */
export function endedDrafts(
  turns: readonly { readonly outcome: AssistantOutcome | null }[],
): ReadonlyMap<string, DraftEnd> {
  return new Map(
    turns.flatMap(({ outcome }) =>
      outcome?.kind !== 'answered'
        ? []
        : [
            ...outcome.answer.dropped.map((id) => [id, 'dropped'] as const),
            ...outcome.answer.drafts.flatMap(({ draft }) =>
              draft.kind === 'repair.message'
                ? []
                : (draft.replaces ?? []).map((id) => [id, 'corrected'] as const),
            ),
          ],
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
export type AssistantFailure = 'offline' | 'denied' | 'budget' | 'off' | 'unavailable';

/** The same of a question: also that a file of it cannot be read. */
export type AskFailure = AssistantFailure | `file.${AskFileTrouble}`;

export type AssistantOutcome =
  { readonly kind: 'answered'; readonly answer: AssistantAnswer } | { readonly kind: AskFailure };

/** What one look-up looks at: "servisan masuk", "laporan Penjualan", "servisan “S1A-0100”". */
function lookText(look: AskLook): string {
  switch (look.kind) {
    case 'figure':
      return measureName(look.measure).toLowerCase();
    case 'report':
      return t('auth.assistant.look.report', { report: t(`auth.reports.tab.${look.report}`) });
    case 'sum':
    case 'ahead':
    case 'app':
    case 'draft':
    case 'file':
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
const showsMore = (source: AnswerSource): boolean =>
  source.kind !== 'figure' || source.figure.rows.length > 0;

export function assistantAnswer(res: AskRes, summary?: SummaryRes): AssistantAnswer {
  const sources = answerSources(res.sources, res.today ?? storeDayOf(Date.now()));
  const words = answerBlocks(res.answer ?? '', sources);
  const placed = words.flatMap((block) => (block.kind === 'source' ? [block.source] : []));
  // An answer that names none still shows what it came down to: the last list it looked up, or
  // the screen it is about.
  const last = placed.length > 0 ? undefined : sources.filter(showsMore).at(-1);
  const shown = last === undefined ? placed : [last];
  return {
    blocks:
      last === undefined
        ? words
        : [...words, { kind: 'source', key: `source:${last.ref}`, source: last }],
    others: sources.filter(
      (source): source is AnswerData => source.kind !== 'screen' && !shown.includes(source),
    ),
    followUps: res.followUps ?? [],
    choices: res.choices ?? [],
    drafts: [
      ...(res.drafts ?? []),
      ...(res.moreDrafts ?? []),
      ...(res.newerDraft === undefined ? [] : [{ kind: 'newer' as const, ...res.newerDraft }]),
    ].map((draft, index) => ({
      key: `${draft.kind}:${String(index)}`,
      draft,
      turnId: res.turnId === undefined ? null : draftIdOf(res.turnId, 'id' in draft ? draft : {}),
    })),
    remembered: res.remembered ?? [],
    switched: res.switched ?? [],
    dropped: res.dropped ?? [],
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
  /** The photos sent with it, by the id each is read under. */
  readonly photos: readonly string[];
  readonly files: readonly AskedFile[];
  /** When a reminder said it by itself ("Hari ini 08.00"); null where the person asked. */
  readonly reminded: string | null;
}

/** A kept conversation, as the history lists it. */
export interface AssistantConversation {
  readonly id: string;
  readonly title: string;
  /** "Hari ini", "Kemarin" or "28 November 2026", by the store day. */
  readonly when: string;
  /** Epoch ms of its last question. */
  readonly updatedAt: number;
  /** The question a search found it by, where its title does not say; null otherwise. */
  readonly found: string | null;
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
    updatedAt: one.updatedAt,
    found: one.found === null ? null : t('auth.assistant.history.found', { question: one.found }),
  }));
}

/** Something Tanya AI remembers for the person, as "Yang diingat" lists it. */
export interface AssistantMemory {
  readonly id: string;
  readonly text: string;
  /** When it was kept, then the questions it was seen in or the last day it holds. */
  readonly when: string;
  /** For everyone in the business. */
  readonly shared: boolean;
  /** Not used for everyone until this owner says so. */
  readonly proposed: boolean;
  /** Seen in their questions, rather than told. */
  readonly habit: boolean;
  /** Learned at night and not shown to them yet. */
  readonly fresh: boolean;
  readonly forgettable: boolean;
}

/** What it remembers, and whether it learns by itself. */
export interface AssistantMemories {
  readonly items: readonly AssistantMemory[];
  readonly learns: boolean;
}

export function assistantMemories(res: MemoriesRes, now: number): AssistantMemories {
  return {
    items: res.memories.map((one) => ({
      id: one.id,
      text: one.text,
      when: [
        conversationWhen(one.keptAt, now),
        ...(one.habitTimes === undefined
          ? []
          : [t('auth.assistant.memory.habit', { count: one.habitTimes })]),
        ...(one.until === undefined
          ? []
          : [t('auth.assistant.memory.until', { date: aiDayName(one.until) })]),
      ].join(' · '),
      shared: one.shared === true,
      proposed: one.proposed === true,
      habit: one.habitTimes !== undefined,
      fresh: one.fresh === true,
      forgettable: one.forgettable,
    })),
    learns: res.learns,
  };
}

export interface MemoryGroup {
  readonly key: 'proposed' | 'yours' | 'business';
  readonly title: string;
  readonly hint: string;
  readonly items: readonly AssistantMemory[];
}

/** "Yang diingat" in the order it matters: what waits for a yes, the person's own, the business's. */
export function memoryGroups(items: readonly AssistantMemory[]): readonly MemoryGroup[] {
  const groups: readonly MemoryGroup[] = [
    {
      key: 'proposed',
      title: t('auth.assistant.memory.proposed'),
      hint: t('auth.assistant.memory.proposedHint'),
      items: items.filter((one) => one.proposed),
    },
    {
      key: 'yours',
      title: t('auth.assistant.memory.yours'),
      hint: t('auth.assistant.memory.yoursHint'),
      items: items.filter((one) => !one.shared),
    },
    {
      key: 'business',
      title: t('auth.assistant.memory.business'),
      hint: t('auth.assistant.memory.businessHint'),
      items: items.filter((one) => one.shared && !one.proposed),
    },
  ];
  return groups.filter((group) => group.items.length > 0);
}

/** What forgetting a note means, asked before it is done. */
export function forgetQuestion(memory: {
  readonly text: string;
  readonly shared?: boolean | undefined;
  readonly habit?: boolean | undefined;
}): string {
  const text = memory.text.replace(/\.$/, '');
  return memory.shared === true
    ? t('auth.assistant.memory.confirmBodyAll', { text })
    : memory.habit === true
      ? t('auth.assistant.memory.confirmBodyHabit', { text, days: AI_HABIT_QUIET_DAYS })
      : t('auth.assistant.memory.confirmBody', { text });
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
          ...(turn.choices === undefined ? {} : { choices: turn.choices }),
          ...(turn.drafts === undefined ? {} : { drafts: turn.drafts }),
          ...(turn.moreDrafts === undefined ? {} : { moreDrafts: turn.moreDrafts }),
          ...(turn.newerDraft === undefined ? {} : { newerDraft: turn.newerDraft }),
          ...(turn.dropped === undefined ? {} : { dropped: turn.dropped }),
          ...(turn.remembered === undefined ? {} : { remembered: turn.remembered }),
          ...(turn.switched === undefined ? {} : { switched: turn.switched }),
          conversationId: res.id,
          turnId: turn.id,
        },
        turn.summary,
      ),
    },
    hidden: turn.hidden === true,
    helpful: turn.helpful,
    photos: turn.photos ?? [],
    files: turn.files ?? [],
    reminded: turn.reminded === true ? formatDayTime(turn.askedAt) : null,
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

/** What a file of a question is and how large: "Excel · 120 KB". */
export function fileDetail(file: Pick<AskedFile, 'name' | 'kind' | 'sizeBytes'>): string {
  const kind = file.kind === 'pdf' ? 'pdf' : /\.xl\w+$/i.test(file.name) ? 'sheet' : 'csv';
  return `${t(`auth.assistant.file.${kind}`)} · ${fileSize(file.sizeBytes)}`;
}

/** Asking the same again may bring an answer. */
export const retriable = (reason: AskFailure): boolean =>
  reason === 'offline' || reason === 'unavailable';

/** Why no answer came, as the screen says it. */
export function assistantFailure(reason: AskFailure): string {
  switch (reason) {
    case 'file.unreadable':
    case 'file.locked':
    case 'file.empty':
    case 'file.tooLarge':
      return t(`auth.assistant.${reason}`);
    default:
      return t(`auth.assistant.failure.${reason}`);
  }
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
