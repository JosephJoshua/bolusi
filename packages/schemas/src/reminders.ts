// Reminders of Tanya AI (docs/ai.md, "Reminders"): what a person asked to be told later, at a time
// or when something happens. Theirs alone; it tells and never changes anything.
import { z } from 'zod';

import { AI_MEASURES, AiFilters, zStoreDay } from './ai.js';
import { STORE_UTC_OFFSET_MS } from './store-day.js';

/** The most reminders one person keeps, those switched off included. */
export const REMINDERS_MAX = 30;
export const REMINDER_TITLE_MAX = 120;
/** The most rupiah or pieces a reminder can wait for. */
export const REMINDER_VALUE_MAX = 100_000_000_000;

/** What happens by itself and can be told: one record at a time. */
export const REMINDER_RECORDS = [
  'refund',
  'cost',
  'cashDifference',
  'repairCancelled',
  'saleCancelled',
] as const;
export type ReminderRecord = (typeof REMINDER_RECORDS)[number];

/** Those that carry an amount, so "di atas Rp 500.000" can narrow them. */
export const REMINDER_AMOUNTS: readonly ReminderRecord[] = [
  'refund',
  'cost',
  'cashDifference',
  'saleCancelled',
];

/** The store's clock (WIT), "08:00". */
export const zClock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** When it is told. Days of the week count from 0, Sunday. */
export const ReminderWhen = z.discriminatedUnion('on', [
  z.object({ on: z.literal('once'), day: zStoreDay, at: zClock }).strict(),
  z.object({ on: z.literal('day'), at: zClock }).strict(),
  z
    .object({
      on: z.literal('week'),
      days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
      at: zClock,
    })
    .strict(),
  /** A month without that date tells on its last day. */
  z.object({ on: z.literal('month'), date: z.number().int().min(1).max(31), at: zClock }).strict(),
  z
    .object({
      on: z.literal('record'),
      record: z.enum(REMINDER_RECORDS),
      /** Only from this amount on. */
      fromRp: z.number().int().positive().max(REMINDER_VALUE_MAX).optional(),
    })
    .strict(),
  /**
   * A figure of the catalog passes a value: what stands now, or what was counted so far in the
   * store day or month. Told once each time it passes, or once in that day or month.
   */
  z
    .object({
      on: z.literal('figure'),
      measure: z.enum(AI_MEASURES),
      filter: AiFilters.optional(),
      over: z.enum(['now', 'day', 'month']),
      is: z.enum(['atLeast', 'atMost']),
      value: z.number().int().min(-REMINDER_VALUE_MAX).max(REMINDER_VALUE_MAX),
    })
    .strict(),
]);
export type ReminderWhen = z.infer<typeof ReminderWhen>;

const DAY_MS = 86_400_000;

/**
 * The first time after `after` (epoch ms) that a reminder set by the clock is told; null when it
 * waits for something to happen, or its one day is over.
 */
export function nextReminderAt(when: ReminderWhen, after: number): number | null {
  if (when.on === 'record' || when.on === 'figure') return null;
  const [hours, minutes] = when.at.split(':').map(Number) as [number, number];
  const clock = (hours * 60 + minutes) * 60_000;
  /** The moment on a store day, given as the UTC midnight of its date. */
  const on = (date: number): number => date + clock - STORE_UTC_OFFSET_MS;
  if (when.on === 'once') {
    const at = on(Date.parse(when.day));
    return at > after ? at : null;
  }
  const today = Math.floor((after + STORE_UTC_OFFSET_MS) / DAY_MS) * DAY_MS;
  if (when.on === 'month') {
    const first = new Date(today);
    for (let ahead = 0; ; ahead += 1) {
      const last = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + ahead + 1, 0);
      const day = Math.min(when.date, new Date(last).getUTCDate());
      const at = on(last - (new Date(last).getUTCDate() - day) * DAY_MS);
      if (at > after) return at;
    }
  }
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    const date = today + ahead * DAY_MS;
    const fits = when.on === 'day' || when.days.includes(new Date(date).getUTCDay());
    if (fits && on(date) > after) return on(date);
  }
  return null;
}

const REMINDER = {
  title: z.string().min(1).max(REMINDER_TITLE_MAX),
  when: ReminderWhen,
  /** What Tanya AI looks up and answers then; null when only the words are said. */
  ask: z.string().min(1).max(500).nullable(),
  /** Only these stores; null for every store the person may read. */
  stores: z
    .array(z.object({ id: z.string().uuid(), name: z.string().max(200) }))
    .min(1)
    .max(50)
    .nullable(),
};

/** A reminder filled in from the person's words; it is on once they press its button. */
export const ReminderDraft = z
  .object({
    kind: z.literal('assistant.reminder'),
    /** Its own, on every draft of an answer after the first (drafts.ts, draftIdOf). */
    id: z.string().uuid().optional(),
    ...REMINDER,
    /** The drafts this one corrects, newest first. */
    replaces: z.array(z.string().uuid()).max(50).optional(),
    /** The reminder of theirs, already on, that this one takes the place of. */
    instead: z.string().uuid().optional(),
  })
  .strict();
export type ReminderDraft = z.infer<typeof ReminderDraft>;

/** One reminder of the person's. */
export const Reminder = z.object({
  id: z.string().uuid(),
  /** The draft it was filled in as (drafts.ts, draftIdOf). */
  turnId: z.string().uuid(),
  /** The drafts whose reminders this one took the place of. */
  replaces: z.array(z.string().uuid()),
  ...REMINDER,
  active: z.boolean(),
  /** Epoch ms it is told next; null when it waits for something to happen, or is off. */
  nextAt: z.number().int().nullable(),
  /** Where it was told last, and when; null while it never was, or that conversation was deleted. */
  last: z
    .object({
      conversationId: z.string().uuid(),
      at: z.number().int(),
      /** The person has not opened it since. */
      unseen: z.boolean(),
    })
    .nullable(),
});
export type Reminder = z.infer<typeof Reminder>;

/** GET /v1/ai/reminders: the person's reminders, newest first. */
export const RemindersRes = z.object({ reminders: z.array(Reminder) });
export type RemindersRes = z.infer<typeof RemindersRes>;

/** POST /v1/ai/reminders: switches on the one filled in as this draft. */
export const ReminderReq = z.object({ turnId: z.string().uuid() }).strict();
export type ReminderReq = z.infer<typeof ReminderReq>;

/** PUT /v1/ai/reminders/:id. */
export const ReminderSwitchReq = z.object({ active: z.boolean() }).strict();
export type ReminderSwitchReq = z.infer<typeof ReminderSwitchReq>;
