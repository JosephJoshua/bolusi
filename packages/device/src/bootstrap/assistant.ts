// Composes "Tanya AI" (docs/ai.md): a question asked on the server as the signed-in person, whose
// answer comes back with the figures it was worded from, and the charts they keep on Beranda,
// counted there each time. Online only: no figure is kept on the device. NODE-SAFE.
import {
  latestSummaryDay,
  storeDayOf,
  type AheadSettings,
  type AiFindingVerdict,
  type App,
  type ChartSpec,
  type MonthCloseReq,
  type OverviewPeriod,
  type TaxSettings,
  type ReportId,
  type ReportOpen,
} from '@bolusi/schemas';

import { bytesToBase64 } from '@bolusi/core';
import type { JournalBook } from '@bolusi/modules/screen-kit';

import { aheadModel, type AheadModel } from '../models/assistant/ahead.js';
import { savedCharts, type SavedChart } from '../models/assistant/charts.js';
import {
  overviewModel,
  type OverviewModel,
  type OverviewOpen,
} from '../models/assistant/overview.js';
import {
  recordsModel,
  reportModel,
  reportPeriodOf,
  reportRange,
  type RecordsModel,
  type ReportModel,
} from '../models/reports/model.js';
import { openingView, type OpeningView } from '../models/assistant/opening.js';
import { summaryCardTitle, summaryView, type SummaryView } from '../models/assistant/summary.js';
import {
  assistantAnswer,
  assistantConversations,
  assistantMemories,
  conversationTurns,
  type AssistantConversation,
  type AssistantMemories,
  type AssistantOutcome,
  type AssistantTurn,
} from '../models/assistant/model.js';
import { assistantReminders, type AssistantReminder } from '../models/assistant/reminders.js';

import type {
  AskFollow,
  AssistantPort,
  ChartsFailure,
  ChartsPort,
  ConversationsPort,
  MonthOutcome,
  ReminderRefusal,
  TranscribeOutcome,
  VoiceRecording,
} from './ai-transport.js';
import type { AppSessionController } from './session.js';

export type SaveChartOutcome = 'saved' | 'full' | ChartsFailure;
export type RemoveChartOutcome = 'removed' | ChartsFailure;

export type ReportOutcome =
  | { readonly kind: 'listed'; readonly overview: ReportModel; readonly at: number }
  | { readonly kind: ChartsFailure };

export type OverviewOutcome =
  | { readonly kind: 'listed'; readonly overview: OverviewModel; readonly at: number }
  | { readonly kind: ChartsFailure };

/** The records behind a Beranda figure. */
export type RecordsOutcome =
  | { readonly kind: 'listed'; readonly overview: RecordsModel; readonly at: number }
  | { readonly kind: ChartsFailure };

export type AheadOutcome =
  | { readonly kind: 'listed'; readonly overview: AheadModel; readonly at: number }
  | { readonly kind: ChartsFailure };

export type ChartsOutcome =
  | { readonly kind: 'listed'; readonly charts: readonly SavedChart[] }
  | { readonly kind: ChartsFailure };

/** Why Beranda could not show its charts, or null while loading or once listed. */
export function chartsFailure(
  state: ChartsOutcome | { readonly kind: 'loading' },
): ChartsFailure | null {
  return state.kind === 'loading' || state.kind === 'listed' ? null : state.kind;
}

/** The latest evening summary for Beranda's card: its store day, and what needs a look. */
export type LatestSummaryOutcome =
  | {
      readonly kind: 'listed';
      readonly day: string;
      readonly title: string;
      readonly summary: SummaryView;
    }
  | { readonly kind: ChartsFailure };

/** What Tanya AI says first. */
export type Opening = { readonly kind: 'listed'; readonly opening: OpeningView };
export type OpeningOutcome = Opening | { readonly kind: ChartsFailure };

export type LatestSummary = Extract<LatestSummaryOutcome, { readonly kind: 'listed' }>;

export type ConversationsOutcome =
  | {
      readonly kind: 'listed';
      readonly items: readonly AssistantConversation[];
      /** Older ones remain. */
      readonly more: boolean;
    }
  | { readonly kind: ChartsFailure };

export type MemoriesListed = { readonly kind: 'listed' } & AssistantMemories;
export type MemoriesOutcome = MemoriesListed | { readonly kind: ChartsFailure };

export type RemindersOutcome =
  | { readonly kind: 'listed'; readonly items: readonly AssistantReminder[] }
  | { readonly kind: ChartsFailure };

export type OpenConversationOutcome =
  | {
      readonly kind: 'opened';
      readonly id: string;
      readonly title: string;
      readonly turns: readonly AssistantTurn[];
    }
  | { readonly kind: ChartsFailure | 'gone' };

export interface AssistantControls {
  /** An id for a question about to be asked (`AskFollow.askId`). */
  readonly newAskId: () => string;
  /**
   * Asks, in `conversationId` when it follows on from earlier questions. Never rejects: a failure
   * is an outcome the screen explains.
   */
  readonly ask: (
    question: string,
    conversationId?: string,
    follow?: AskFollow,
  ) => Promise<AssistantOutcome>;
  /**
   * The person's own conversations, newest first: those with the words of `search` in a question
   * ('' for all), from after the last one listed. Never rejects.
   */
  readonly conversations: (
    search: string,
    after: AssistantConversation | null,
  ) => Promise<ConversationsOutcome>;
  /** A photo sent with a kept question, to show; null when it cannot be read now. Never rejects. */
  readonly questionPhoto: (conversationId: string, photoId: string) => Promise<string | null>;
  /** A kept conversation, to read and ask on in. Never rejects. */
  readonly openConversation: (id: string) => Promise<OpenConversationOutcome>;
  /**
   * A store day's summary (today when absent) as a conversation of the person's, counted now.
   * Never rejects.
   */
  readonly openSummary: (day?: string) => Promise<OpenConversationOutcome>;
  /** Deletes a conversation. Never rejects. */
  readonly removeConversation: (id: string) => Promise<'removed' | ChartsFailure>;
  /** What Tanya AI remembers for the person, newest first. Never rejects. */
  readonly memories: () => Promise<MemoriesOutcome>;
  /** Forgets one of those. Never rejects. */
  readonly forgetMemory: (id: string) => Promise<'removed' | ChartsFailure>;
  /** An owner's yes to one of those for everyone. Never rejects. */
  readonly shareMemory: (id: string) => Promise<'shared' | ChartsFailure>;
  /** What was learned at night was shown to them. Never rejects. */
  readonly sawMemories: (ids: readonly string[]) => Promise<void>;
  /** Whether it learns from their questions by itself. Never rejects. */
  readonly setLearning: (learns: boolean) => Promise<'saved' | ChartsFailure>;
  /** What the person asked to be told later, newest first. Never rejects. */
  readonly reminders: () => Promise<RemindersOutcome>;
  /** Switches on the reminder an answer filled in. Never rejects. */
  readonly startReminder: (turnId: string) => Promise<'started' | ReminderRefusal | ChartsFailure>;
  /** Switches one of those on or off. Never rejects. */
  readonly switchReminder: (
    id: string,
    active: boolean,
  ) => Promise<'switched' | ReminderRefusal | ChartsFailure>;
  /** Deletes one of those. Never rejects. */
  readonly removeReminder: (id: string) => Promise<'removed' | ChartsFailure>;
  /** Whether an answer helped. Never rejects. */
  readonly rateTurn: (
    conversationId: string,
    turnId: string,
    helpful: boolean,
  ) => Promise<'rated' | ChartsFailure>;
  /** Work an answer filled in is not wanted. Never rejects. */
  readonly dropDraft: (
    conversationId: string,
    turnId: string,
  ) => Promise<'dropped' | ChartsFailure>;
  /** The person's word on a nightly AI finding. Never rejects. */
  readonly judgeFinding: (
    findingId: string,
    verdict: AiFindingVerdict | null,
  ) => Promise<'judged' | ChartsFailure>;
  /** Writes down a question asked out loud, for the person to check before asking. Never rejects. */
  readonly transcribe: (recording: VoiceRecording) => Promise<TranscribeOutcome>;
  /** Beranda's charts, each counted now. Never rejects. */
  readonly charts: () => Promise<ChartsOutcome>;
  /** Keeps a figure as a chart on Beranda. Never rejects. */
  readonly saveChart: (spec: ChartSpec) => Promise<SaveChartOutcome>;
  /** Takes a chart off Beranda. Never rejects. */
  readonly removeChart: (id: string) => Promise<RemoveChartOutcome>;
  /** The latest store day's summary (yesterday's until closing time), counted now. Never rejects. */
  readonly latestSummary: () => Promise<LatestSummaryOutcome>;
  /** What needs a look now, counted, to say as Tanya AI opens. Never rejects. */
  readonly opening: () => Promise<OpeningOutcome>;
}

/** What a report is asked for beside its tables: a figure's records, or the jurnal. */
export type ReportAsk = ReportOpen | 'journal';

/** Beranda's built-in cards: what an owner or Manajer opens with or without Tanya AI. */
export interface OverviewControls {
  /** Beranda's built-in cards for a period, in one store or every one. Never rejects. */
  readonly overview: (period: OverviewPeriod, storeId: string | null) => Promise<OverviewOutcome>;
  /** The records behind one figure of those cards, for the same period and store. Never rejects. */
  readonly overviewRecords: (
    period: OverviewPeriod,
    storeId: string | null,
    figure: OverviewOpen,
  ) => Promise<RecordsOutcome>;
  /**
   * A Laporan report over store days (both ends included), in one store or every one. Never
   * rejects.
   */
  readonly report: (
    report: ReportId,
    range: { readonly from: string; readonly to: string },
    storeId: string | null,
    /**
     * The records behind one figure instead (one `records` table), or the report with its jurnal
     * (`accountant`); null for the report.
     */
    open: ReportAsk | null,
  ) => Promise<ReportOutcome>;
  /**
   * Tutup bulan: closes a month or opens the last closed one again. REJECTS only with the
   * approval-PIN refusal, which the app turns into its PIN prompt (port.ts `askingDecision`).
   */
  readonly month: (req: MonthCloseReq) => Promise<MonthOutcome>;
  /**
   * Pajak: turns tax on, changes how it is counted, or turns it off (null). REJECTS only with the
   * approval-PIN refusal, as `month` does.
   */
  readonly tax: (settings: TaxSettings | null) => Promise<'saved' | ChartsFailure>;
  /**
   * Perkiraan uang: the money over the next 30 days, in one store or every one, for whoever keeps
   * the books. Never rejects.
   */
  readonly ahead: (storeId: string | null) => Promise<AheadOutcome>;
  /** Its payday and "Batas aman". REJECTS only with the approval-PIN refusal, as `month` does. */
  readonly aheadSettings: (settings: AheadSettings) => Promise<'saved' | ChartsFailure>;
}

export function createAssistantControls(deps: {
  readonly newId: () => string;
  readonly port: AssistantPort;
  /** The app these are used in. */
  readonly app: App;
  readonly charts: ChartsPort;
  readonly conversations: ConversationsPort;
  readonly session: Pick<AppSessionController, 'staffContext'>;
}): AssistantControls {
  // Unreachable from the screens (they are behind a session), so never sent anonymously.
  const acting = (): string | null => deps.session.staffContext()?.actingUserId ?? null;
  return {
    newAskId: deps.newId,
    ask: async (question, conversationId, follow) => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.port(
        {
          actingUserId,
          app: deps.app,
          question,
          ...(conversationId === undefined ? {} : { conversationId }),
        },
        follow,
      );
      return outcome.kind === 'answered'
        ? { kind: 'answered', answer: assistantAnswer(outcome.res) }
        : outcome;
    },
    conversations: async (search, after) => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.conversations.list({
        actingUserId,
        asked: {
          ...(search === '' ? {} : { search }),
          ...(after === null ? {} : { before: after.updatedAt, beforeId: after.id }),
        },
      });
      return outcome.kind === 'listed'
        ? {
            kind: 'listed',
            items: assistantConversations(outcome.res, Date.now()),
            more: outcome.res.more,
          }
        : outcome;
    },
    questionPhoto: async (conversationId, photoId) => {
      const actingUserId = acting();
      if (actingUserId === null) return null;
      const bytes = await deps.conversations.photo({ actingUserId, conversationId, photoId });
      return bytes === null ? null : `data:image/jpeg;base64,${bytesToBase64(bytes)}`;
    },
    openConversation: async (id) => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.conversations.open({ actingUserId, id });
      return outcome.kind === 'opened'
        ? {
            kind: 'opened',
            id: outcome.res.id,
            title: outcome.res.title,
            turns: conversationTurns(outcome.res),
          }
        : outcome;
    },
    openSummary: async (day) => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.conversations.openSummary({ actingUserId, day });
      return outcome.kind === 'opened'
        ? {
            kind: 'opened',
            id: outcome.res.id,
            title: outcome.res.title,
            turns: conversationTurns(outcome.res),
          }
        : outcome;
    },
    removeConversation: async (id) => {
      const actingUserId = acting();
      return actingUserId === null ? 'denied' : deps.conversations.remove({ actingUserId, id });
    },
    memories: async () => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.conversations.memories({ actingUserId });
      return outcome.kind === 'listed'
        ? { kind: 'listed', ...assistantMemories(outcome.res, Date.now()) }
        : outcome;
    },
    forgetMemory: async (id) => {
      const actingUserId = acting();
      return actingUserId === null ? 'denied' : deps.conversations.forget({ actingUserId, id });
    },
    shareMemory: async (id) => {
      const actingUserId = acting();
      return actingUserId === null ? 'denied' : deps.conversations.share({ actingUserId, id });
    },
    sawMemories: async (ids) => {
      const actingUserId = acting();
      if (actingUserId !== null) await deps.conversations.saw({ actingUserId, ids });
    },
    setLearning: async (learns) => {
      const actingUserId = acting();
      return actingUserId === null
        ? 'denied'
        : deps.conversations.setLearning({ actingUserId, learns });
    },
    reminders: async () => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.conversations.reminders({ actingUserId });
      return outcome.kind === 'listed'
        ? { kind: 'listed', items: assistantReminders(outcome.res, Date.now()) }
        : outcome;
    },
    startReminder: async (turnId) => {
      const actingUserId = acting();
      return actingUserId === null
        ? 'denied'
        : deps.conversations.startReminder({ actingUserId, turnId });
    },
    switchReminder: async (id, active) => {
      const actingUserId = acting();
      return actingUserId === null
        ? 'denied'
        : deps.conversations.switchReminder({ actingUserId, id, active });
    },
    removeReminder: async (id) => {
      const actingUserId = acting();
      return actingUserId === null
        ? 'denied'
        : deps.conversations.removeReminder({ actingUserId, id });
    },
    rateTurn: async (conversationId, turnId, helpful) => {
      const actingUserId = acting();
      return actingUserId === null
        ? 'denied'
        : deps.conversations.rate({ actingUserId, conversationId, turnId, helpful });
    },
    dropDraft: async (conversationId, turnId) => {
      const actingUserId = acting();
      return actingUserId === null
        ? 'denied'
        : deps.conversations.dropDraft({ actingUserId, conversationId, turnId });
    },
    judgeFinding: async (findingId, verdict) => {
      const actingUserId = acting();
      return actingUserId === null
        ? 'denied'
        : deps.conversations.judge({ actingUserId, findingId, verdict });
    },
    transcribe: async (recording) => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      return deps.conversations.transcribe({ actingUserId, ...recording });
    },
    charts: async () => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.charts.list({ actingUserId });
      return outcome.kind === 'listed'
        ? { kind: 'listed', charts: savedCharts(outcome.res) }
        : outcome;
    },
    saveChart: async (spec) => {
      const actingUserId = acting();
      return actingUserId === null ? 'denied' : deps.charts.save({ actingUserId, spec });
    },
    removeChart: async (id) => {
      const actingUserId = acting();
      return actingUserId === null ? 'denied' : deps.charts.remove({ actingUserId, id });
    },
    opening: async () => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const now = Date.now();
      const outcome = await deps.charts.summary({ actingUserId, day: storeDayOf(now) });
      return outcome.kind === 'listed'
        ? { kind: 'listed', opening: openingView(outcome.res, now) }
        : outcome;
    },
    latestSummary: async () => {
      const actingUserId = acting();
      if (actingUserId === null) return { kind: 'denied' };
      const day = latestSummaryDay(Date.now());
      const outcome = await deps.charts.summary({ actingUserId, day });
      return outcome.kind === 'listed'
        ? {
            kind: 'listed',
            day,
            title: summaryCardTitle(day),
            summary: summaryView(outcome.res),
          }
        : outcome;
    },
  };
}

/**
 * Beranda's AI parts for someone without Tanya AI: nothing is asked of the server, no evening
 * summary and no saved charts, so the page shows only its cards.
 */
export const NO_AI_PARTS: Pick<AssistantControls, 'latestSummary' | 'charts' | 'removeChart'> = {
  latestSummary: () => Promise.resolve({ kind: 'denied' }),
  charts: () => Promise.resolve({ kind: 'listed', charts: [] }),
  removeChart: () => Promise.resolve('denied'),
};

/**
 * Beranda's cards as the signed-in person (`platform.view_overview`): counted on the server, no
 * AI involved, so they stay when Tanya AI is off for this person.
 */
/**
 * A report as the screens ask for it: by report, period key (`reportPeriodKey`) and store, the
 * period counted in store days up to today.
 */
export function reportLoader(
  controls: OverviewControls,
  now: () => number = Date.now,
): (
  report: ReportId,
  period: string,
  storeId: string | null,
  open?: ReportAsk | null,
) => Promise<ReportOutcome> {
  return (report, period, storeId, open = null) =>
    controls.report(report, reportRange(reportPeriodOf(period), storeDayOf(now())), storeId, open);
}

/** The jurnal of the report on show, for its Excel; REJECTS where the server does not answer it. */
export async function readJournal(
  load: ReturnType<typeof reportLoader>,
  shown: { readonly report: ReportId; readonly period: string; readonly storeId: string | null },
): Promise<JournalBook> {
  const outcome = await load(shown.report, shown.period, shown.storeId, 'journal');
  const journal = outcome.kind === 'listed' ? outcome.overview.journal : null;
  if (journal === null) throw new Error(`no journal: ${outcome.kind}`);
  return journal;
}

export function createOverviewControls(deps: {
  readonly charts: Pick<
    ChartsPort,
    'overview' | 'overviewRecords' | 'report' | 'month' | 'tax' | 'ahead' | 'aheadSettings'
  >;
  readonly session: Pick<AppSessionController, 'staffContext'>;
}): OverviewControls {
  return {
    overview: async (period, storeId) => {
      const actingUserId = deps.session.staffContext()?.actingUserId ?? null;
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.charts.overview({
        actingUserId,
        req: { period, ...(storeId === null ? {} : { storeId }) },
      });
      return outcome.kind === 'listed'
        ? { kind: 'listed', overview: overviewModel(outcome.res, period), at: Date.now() }
        : outcome;
    },
    overviewRecords: async (period, storeId, { card, figure, row }) => {
      const actingUserId = deps.session.staffContext()?.actingUserId ?? null;
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.charts.overviewRecords({
        actingUserId,
        req: {
          period,
          ...(storeId === null ? {} : { storeId }),
          card,
          figure,
          ...(row === null ? {} : { row }),
        },
      });
      return outcome.kind === 'listed'
        ? { kind: 'listed', overview: recordsModel(outcome.res), at: Date.now() }
        : outcome;
    },
    report: async (report, range, storeId, open) => {
      const actingUserId = deps.session.staffContext()?.actingUserId ?? null;
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.charts.report({
        actingUserId,
        req: {
          report,
          ...range,
          ...(storeId === null ? {} : { storeId }),
          ...(open === null ? {} : open === 'journal' ? { journal: true } : { open }),
        },
      });
      return outcome.kind === 'listed'
        ? { kind: 'listed', overview: reportModel(outcome.res), at: Date.now() }
        : outcome;
    },
    month: async (req) => {
      const actingUserId = deps.session.staffContext()?.actingUserId ?? null;
      if (actingUserId === null) return 'denied';
      return deps.charts.month({ actingUserId, req });
    },
    tax: async (settings) => {
      const actingUserId = deps.session.staffContext()?.actingUserId ?? null;
      if (actingUserId === null) return 'denied';
      return deps.charts.tax({ actingUserId, settings });
    },
    ahead: async (storeId) => {
      const actingUserId = deps.session.staffContext()?.actingUserId ?? null;
      if (actingUserId === null) return { kind: 'denied' };
      const outcome = await deps.charts.ahead({ actingUserId, storeId });
      return outcome.kind === 'listed'
        ? { kind: 'listed', overview: aheadModel(outcome.res), at: Date.now() }
        : outcome;
    },
    aheadSettings: async (settings) => {
      const actingUserId = deps.session.staffContext()?.actingUserId ?? null;
      if (actingUserId === null) return 'denied';
      return deps.charts.aheadSettings({ actingUserId, settings });
    },
  };
}
