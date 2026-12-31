// Asking Tanya AI (docs/ai.md, "Answering a question"): the question, what the assistant looks at
// while it works, the answer with everything it was worded from, and the conversation it is kept in.
import { z } from 'zod';

import { AI_MEASURES, zStoreDay } from './ai.js';
import { APPS } from './app-screens.js';
import { ASK_RECORD_KINDS, AskSource } from './ask-sources.js';
import { AI_DRAFTS_MAX, AiDraft, NewerDraft } from './drafts.js';
import { REPORTS } from './reports.js';
import { SummaryRes } from './summary.js';

// ============ POST /v1/ai/ask ============
/** The most follow-up questions offered under one answer. */
export const AI_FOLLOW_UPS_MAX = 3;

/** The most photos one question carries. */
export const ASK_PHOTOS_MAX = 3;
/** The largest of them, in bytes: above what a device's own photo rule makes (06 §2.2). */
export const ASK_PHOTO_MAX_BYTES = 500_000;

/** A photo sent with a question, made small on the device, in base64. */
export const AskPhoto = z
  .object({
    mimeType: z.literal('image/jpeg'),
    image: z
      .string()
      .min(1)
      .max(Math.ceil(ASK_PHOTO_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type AskPhoto = z.infer<typeof AskPhoto>;

/** The most files and photos together one question carries. */
export const ASK_ATTACHED_MAX = 3;
/** The largest file, and the most all files of a question may be, in bytes. */
export const ASK_FILE_MAX_BYTES = 8_000_000;
export const ASK_FILE_NAME_MAX = 120;

/** A PDF, Excel workbook or CSV sent with a question, in base64; what it is, its bytes say. */
export const AskFile = z
  .object({
    name: z.string().trim().min(1).max(ASK_FILE_NAME_MAX),
    data: z
      .string()
      .min(1)
      .max(Math.ceil(ASK_FILE_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .strict();
export type AskFile = z.infer<typeof AskFile>;

/** A file of a question, as its conversation shows it again. */
export const AskedFile = z.object({
  id: z.string().uuid(),
  name: z.string(),
  kind: z.enum(['pdf', 'sheet']),
  sizeBytes: z.number().int(),
});
export type AskedFile = z.infer<typeof AskedFile>;

/** Why a file could not be read (`VALIDATION_FAILED`, `details.file`). */
export const ASK_FILE_TROUBLES = ['unreadable', 'locked', 'empty', 'tooLarge'] as const;
export type AskFileTrouble = (typeof ASK_FILE_TROUBLES)[number];

/**
 * An owner's question about the business's figures, in their own words. With `conversationId` it
 * follows on from that conversation's earlier questions ("dan bulan lalu?"); without, it starts one.
 */
export const AskReq = z
  .object({
    question: z.string().trim().min(1).max(500),
    conversationId: z.string().uuid().optional(),
    /**
     * The device's own id for it, which its answer is kept under: it is then answered to the end
     * though the connection is lost, and followed again or stopped at `/v1/ai/ask/:askId`.
     */
    askId: z.string().uuid().optional(),
    /** The app it is asked in, whose screens an answer about the app tells of. */
    app: z.enum(APPS).optional(),
    /** Tapped rather than written: a question Tanya AI offered says nothing about the person. */
    offered: z.boolean().optional(),
    photos: z.array(AskPhoto).min(1).max(ASK_PHOTOS_MAX).optional(),
    files: z.array(AskFile).min(1).max(ASK_ATTACHED_MAX).optional(),
  })
  .strict()
  .refine(
    ({ photos = [], files = [] }) =>
      photos.length + files.length <= ASK_ATTACHED_MAX &&
      files.reduce((sum, { data }) => sum + (data.length * 3) / 4, 0) <= ASK_FILE_MAX_BYTES + 6,
    { message: 'too much attached' },
  );
export type AskReq = z.infer<typeof AskReq>;

// ── what it remembers ──────────────────────────────────────────────────────────────────────────

/** The choices of a question back: enough to read at a glance. */
export const AI_CHOICES_MIN = 2;
export const AI_CHOICES_MAX = 4;
export const AI_CHOICE_LABEL_MAX = 60;

/** One answer to a question back, in the person's own words; tapping it says it. */
export const AskChoice = z.object({
  label: z.string(),
  /** A few words on why it is likely, or what it means. */
  why: z.string().optional(),
});
export type AskChoice = z.infer<typeof AskChoice>;

/** The longest thing remembered: one short sentence. */
export const AI_MEMORY_TEXT_MAX = 200;
/** The most remembered for one person, and for the business: all of it is read with a question. */
export const AI_MEMORIES_MAX = 50;

/** What a habit seen in a person's questions can be about: only what a question may leave out. */
export const AI_HABIT_TOPICS = ['store', 'period', 'figure', 'style'] as const;
export type AiHabitTopic = (typeof AI_HABIT_TOPICS)[number];
/** How long a habit the person had forgotten is not guessed at again. */
export const AI_HABIT_QUIET_DAYS = 90;

/** Something Tanya AI remembers for the person, or for everyone in the business (`shared`). */
export const AiMemory = z.object({
  id: z.string().uuid(),
  text: z.string(),
  shared: z.boolean().optional(),
  /** For everyone, once this owner agrees. */
  proposed: z.boolean().optional(),
});
export type AiMemory = z.infer<typeof AiMemory>;

/** GET /v1/ai/memories: what it remembers for the person and for the business, newest first. */
export const MemoriesRes = z.object({
  memories: z.array(
    AiMemory.extend({
      /** Epoch ms. */
      keptAt: z.number().int(),
      /** Seen in this many of their questions, rather than told. */
      habitTimes: z.number().int().optional(),
      /** The last store day it holds. */
      until: zStoreDay.optional(),
      /** Learned at night, and not shown to them yet. */
      fresh: z.boolean().optional(),
      /** Whether they may forget it: the business's notes are its owners'. */
      forgettable: z.boolean(),
    }),
  ),
  /** Whether it learns from the person's questions by itself. */
  learns: z.boolean(),
});
export type MemoriesRes = z.infer<typeof MemoriesRes>;

/** PUT /v1/ai/memories/learning. */
export const LearningReq = z.object({ learns: z.boolean() }).strict();
export type LearningReq = z.infer<typeof LearningReq>;

/** POST /v1/ai/memories/seen: what was learned at night was shown to the person. */
export const MemoriesSeenReq = z
  .object({ ids: z.array(z.string().uuid()).max(AI_MEMORIES_MAX * 2) })
  .strict();
export type MemoriesSeenReq = z.infer<typeof MemoriesSeenReq>;

/** Work an answer filled in, to open filled on its usual screen; never saved here. */
const DRAFTED = {
  drafts: z.array(AiDraft).max(1).optional(),
  /** The rest, each with its own id; apart, so an app that knows only of one still shows that one. */
  moreDrafts: z
    .array(AiDraft)
    .max(AI_DRAFTS_MAX - 1)
    .optional(),
  /** Set on reading: a draft is of a kind this app does not know yet. */
  newerDraft: NewerDraft.optional(),
};

/** The drafts of an answer as it is sent. */
export const draftsSent = (
  drafts: readonly AiDraft[],
): { drafts?: AiDraft[]; moreDrafts?: AiDraft[] } => ({
  ...(drafts.length === 0 ? {} : { drafts: drafts.slice(0, 1) }),
  ...(drafts.length < 2 ? {} : { moreDrafts: drafts.slice(1) }),
});

export const AskRes = z.object({
  /**
   * The answer in Indonesian, or a question back when the question could be read two ways. Light
   * marks only: `**bold**`, lines starting `- `, and `[[S2]]` where a source is shown. Null when
   * nothing could answer it.
   */
  answer: z.string().nullable(),
  /** What the answer was worded from, in the order it was looked up. */
  sources: z.array(AskSource),
  /** The store day (WIT) it was asked on, so a figure kept as a chart keeps "this month". */
  today: zStoreDay.optional(),
  /** The conversation it belongs to, to ask the next question in. */
  conversationId: z.string().uuid().optional(),
  /** This question and answer within it. */
  turnId: z.string().uuid().optional(),
  /** Questions to ask next; tapping one asks it. */
  followUps: z.array(z.string()).max(AI_FOLLOW_UPS_MAX).optional(),
  /** The answer is a question back, and these answer it: its best guess first. */
  choices: z.array(AskChoice).max(AI_CHOICES_MAX).optional(),
  ...DRAFTED,
  /** What it remembered from this question, for the person to see and take back. */
  remembered: z.array(AiMemory).optional(),
  /** What it no longer remembers since this question: forgotten, or remembered anew. */
  forgot: z.array(z.string().uuid()).optional(),
  /** The reminders of the person's it switched off or on, for them to see and switch back. */
  switched: z.array(z.string().uuid()).optional(),
  /** The drafts the person said they do not want after all: those are not saved. */
  dropped: z.array(z.string().uuid()).optional(),
});
export type AskRes = z.infer<typeof AskRes>;

/** One thing the assistant is looking at: a figure, a report, records, or a sum it works out. */
export const AskLook = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('figure'), measure: z.enum(AI_MEASURES) }).strict(),
  z.object({ kind: z.literal('report'), report: z.enum(REPORTS) }).strict(),
  z
    .object({
      kind: z.enum(ASK_RECORD_KINDS),
      /** The words it searches for ("S1A-0100", "LCD iPhone 11"); absent when it lists all. */
      words: z.string().optional(),
    })
    .strict(),
  z.object({ kind: z.literal('sum') }).strict(),
  /** A file they sent. */
  z.object({ kind: z.literal('file') }).strict(),
  /** Where something is in the app itself. */
  z.object({ kind: z.literal('app') }).strict(),
  /** Perkiraan uang: the money over the next 30 days. */
  z.object({ kind: z.literal('ahead') }).strict(),
  /** Filling in work for the person to check. */
  z.object({ kind: z.literal('draft') }).strict(),
]);
export type AskLook = z.infer<typeof AskLook>;

/**
 * POST /v1/ai/ask asked with `Accept: text/event-stream`: the answer as it comes, one JSON event per
 * `data:` line. What the assistant is doing now, then the answer's text as it is written (the whole
 * text so far each time; '' when it starts over), then the whole answer, kept.
 */
export const AskStep = z.discriminatedUnion('kind', [
  /** Reading the question, or what it found, and choosing what to do next. */
  z.object({ kind: z.literal('thinking') }).strict(),
  /** Looking these up, all at once. */
  z.object({ kind: z.literal('looking'), at: z.array(AskLook) }).strict(),
]);
export type AskStep = z.infer<typeof AskStep>;

export const AskEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('step'), step: AskStep }).strict(),
  z.object({ type: z.literal('text'), text: z.string() }).strict(),
  z.object({ type: z.literal('done'), res: AskRes }).strict(),
  /** The same error the plain request answers with, once the stream has begun. */
  z
    .object({
      type: z.literal('error'),
      error: z.object({ code: z.string(), details: z.record(z.string(), z.unknown()).optional() }),
    })
    .strict(),
]);
export type AskEvent = z.infer<typeof AskEvent>;

// ============ GET /v1/ai/conversations/:id ============
/** One question and its answer, as it was answered then. */
export const ConversationTurn = z.object({
  id: z.string().uuid(),
  question: z.string(),
  /**
   * Null when nothing answered it, or when the person may no longer read a figure it was worded
   * from (`hidden`): then neither the answer nor its sources are shown again.
   */
  answer: z.string().nullable(),
  sources: z.array(AskSource),
  hidden: z.literal(true).optional(),
  today: zStoreDay,
  followUps: z.array(z.string()).max(AI_FOLLOW_UPS_MAX),
  choices: z.array(AskChoice).max(AI_CHOICES_MAX).optional(),
  ...DRAFTED,
  /** Its drafts the person dropped: they are not to be saved. */
  dropped: z.array(z.string().uuid()).optional(),
  /** What it remembered from it and still does. */
  remembered: z.array(AiMemory).optional(),
  /** The reminders of the person's it switched. */
  switched: z.array(z.string().uuid()).optional(),
  /** The evening summary this turn shows: the store day's figures beside the usual day. */
  summary: SummaryRes.optional(),
  /** The person's thumbs up (true) or down (false), if given. */
  helpful: z.boolean().nullable(),
  /** Nobody asked it: a reminder of the person's came (reminders.ts). */
  reminded: z.literal(true).optional(),
  /** The photos sent with it, each read at `GET /v1/ai/conversations/:id/photos/:photoId`. */
  photos: z.array(z.string().uuid()).optional(),
  files: z.array(AskedFile).optional(),
  /** Epoch ms. */
  askedAt: z.number().int(),
});
export type ConversationTurn = z.infer<typeof ConversationTurn>;

/** GET /v1/ai/conversations/:id: its questions and answers, oldest first. */
export const ConversationRes = z.object({
  id: z.string().uuid(),
  title: z.string(),
  turns: z.array(ConversationTurn),
});
export type ConversationRes = z.infer<typeof ConversationRes>;
