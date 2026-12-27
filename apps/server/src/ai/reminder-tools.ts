// Reminders of Tanya AI (docs/ai.md, "Reminders"), as the model fills one in: checked here against
// what the person may read, and on only once they press the card's own button.
import {
  AI_FILTERS,
  AI_MEASURES,
  nextReminderAt,
  REMINDER_AMOUNTS,
  REMINDER_RECORDS,
  REMINDER_TITLE_MAX,
  ReminderDraft,
  type AiFilter,
  type ReminderWhen,
} from '@bolusi/schemas';
import { z } from 'zod';

import { measureBreakdowns, measureFilters, measureIsSnapshot, wordsIn } from './catalog.js';
import { reminderPermission } from './reminder-events.js';
import { namesInReminders, remindersOf } from './reminders.js';
import { day, storeIds, storesFor, tool, ToolRefusal, type ToolRun } from './tool-kit.js';
import { sql } from 'kysely';

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
] as const;

const Args = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(REMINDER_TITLE_MAX)
    .describe('what it is about, in 2 to 6 Indonesian words: "Omset minggu lalu", "Bayar listrik"'),
  when: z
    .enum(['once', 'daily', 'weekly', 'monthly', 'record', 'figure'])
    .describe(
      'record: each time one of "records" happens; figure: when a figure of the catalog passes a value',
    ),
  day: day.optional().describe('once: YYYY-MM-DD'),
  weekdays: z.array(z.enum(WEEKDAYS)).optional().describe('weekly'),
  date: z.number().int().min(1).max(31).optional().describe('monthly: day of the month'),
  at: z
    .string()
    .optional()
    .describe('HH:MM store time; "pagi" 08:00, "siang" 12:00, "sore" 16:00, "malam" 20:00'),
  question: z
    .string()
    .trim()
    .max(500)
    .optional()
    .describe(
      'what you should look up and answer each time, as a full question that makes sense on its own that day ("Berapa omset minggu lalu per toko dibanding minggu sebelumnya?"); about every store unless they name one; leave out when they only want to be reminded of the title',
    ),
  record: z
    .enum(REMINDER_RECORDS)
    .optional()
    .describe(
      'refund: money given back; cost: store cost from Kas; cashDifference: a cash count that was off',
    ),
  fromRp: z.number().int().optional().describe('record: only from this amount on'),
  measure: z.enum(AI_MEASURES).optional().describe('figure'),
  filter: z
    .object(
      Object.fromEntries(AI_FILTERS.map((name) => [name, z.string().optional()])) as Record<
        AiFilter,
        z.ZodOptional<z.ZodString>
      >,
    )
    .optional()
    .describe('figure: only the filters the measure lists'),
  over: z
    .enum(['day', 'month'])
    .optional()
    .describe('figure: counted over the day or the month so far; not for one that stands now'),
  is: z.enum(['atLeast', 'atMost']).optional().describe('figure'),
  value: z.number().int().optional().describe('figure: the value it reaches'),
  storeIds: storeIds.describe(
    'record and figure: only the stores they name now; leave out for every store, also when a store is open',
  ),
  corrects: z
    .boolean()
    .describe(
      'true only when this changes the reminder you filled in earlier in this conversation',
    ),
  instead: z
    .string()
    .optional()
    .describe('the id (my_reminders) of the reminder already on that this changes'),
});
type Args = z.infer<typeof Args>;

const missing = (what: string): never => {
  throw new ToolRefusal(`Pass ${what}.`);
};

/** What the person asked to be told by, or why it does not fit. */
function whenOf(args: Args): ReminderWhen {
  const at = /^([01]?\d|2[0-3])[:.]([0-5]\d)$/.exec(args.at ?? '08:00');
  if (at === null) throw new ToolRefusal('"at" is HH:MM.');
  const clock = `${at[1]!.padStart(2, '0')}:${at[2]!}`;
  switch (args.when) {
    case 'once':
      return { on: 'once', day: args.day ?? missing('"day"'), at: clock };
    case 'daily':
      return { on: 'day', at: clock };
    case 'weekly': {
      const days = [...new Set(args.weekdays ?? [])].map((one) => WEEKDAYS.indexOf(one)).sort();
      if (days.length === 0) missing('"weekdays"');
      return days.length === 7 ? { on: 'day', at: clock } : { on: 'week', days, at: clock };
    }
    case 'monthly':
      return { on: 'month', date: args.date ?? missing('"date"'), at: clock };
    case 'record': {
      const record = args.record ?? missing('"record"');
      const { fromRp } = args;
      if (fromRp === undefined || fromRp <= 1) return { on: 'record', record };
      if (!REMINDER_AMOUNTS.includes(record)) {
        throw new ToolRefusal(`${record} has no amount: leave "fromRp" out.`);
      }
      return { on: 'record', record, fromRp };
    }
    case 'figure': {
      const measure = args.measure ?? missing('"measure"');
      const snapshot = measureIsSnapshot(measure);
      const filter = Object.fromEntries(
        Object.entries(args.filter ?? {}).filter(([, words]) => words?.trim()),
      );
      const unfit = Object.keys(filter).filter(
        (name) => !measureFilters(measure).includes(name as AiFilter),
      );
      if (unfit.length > 0) {
        throw new ToolRefusal(`${measure} cannot be filtered by ${unfit.join(', ')}.`);
      }
      if (!measureBreakdowns(measure).includes('total')) {
        throw new ToolRefusal(`${measure} is not one figure.`);
      }
      return {
        on: 'figure',
        measure,
        ...(Object.keys(filter).length === 0 ? {} : { filter }),
        over: snapshot ? 'now' : (args.over ?? 'day'),
        is: args.is ?? missing('"is"'),
        value: args.value ?? missing('"value"'),
      };
    }
  }
}

/** A part nobody has reads as none left, and would be told at once. */
async function requireKnownPart({ db }: ToolRun, when: ReminderWhen): Promise<void> {
  const part = when.on === 'figure' ? when.filter?.part : undefined;
  if (part === undefined) return;
  const item = await db
    .selectFrom('inventoryItems as i')
    .select('i.id')
    .where(wordsIn(sql.ref('i.name'), part))
    .limit(1)
    .executeTakeFirst();
  if (item === undefined) {
    throw new ToolRefusal('No part is called so: find it with find_items and pass its words.');
  }
}

export const REMINDER_TOOLS = {
  draft_reminder: tool({
    description:
      'Fill in a reminder for the person to switch on: something you say or look up for them later, once or again and again ("ingatkan saya besok", "setiap Senin pagi kirim omset"), or as soon as something happens ("kabari kalau ada pengembalian dana di atas 500 ribu", "kalau stok LCD A15 tinggal 2"). It tells only this person and changes nothing.',
    args: Args,
    typed: false,
    look: () => ({ kind: 'draft' }),
    async run(args, on) {
      const { person, names } = on;
      const when = whenOf(args);
      const permission = reminderPermission(when);
      if (permission !== null) await storesFor(on, permission, args.storeIds);
      if (permission === null && nextReminderAt(when, on.now) === null) {
        throw new ToolRefusal('That time is already past.');
      }
      await requireKnownPart(on, when);
      const mine = await remindersOf(on.db, person.userId);
      const instead = mine.find((one) => one.id === args.instead);
      if (args.instead !== undefined && instead === undefined) {
        throw new ToolRefusal('They have no reminder with that id.');
      }
      const chosen = new Set(permission === null ? [] : (args.storeIds ?? []));
      const stores = person.stores.filter((one) => chosen.has(one.id));
      const question = args.question ?? '';
      const draft = ReminderDraft.safeParse({
        kind: 'assistant.reminder',
        title: names.reveal(args.title).slice(0, REMINDER_TITLE_MAX),
        when,
        ask: permission !== null || question === '' ? null : names.reveal(question).slice(0, 500),
        stores: stores.length === 0 || stores.length === person.stores.length ? null : stores,
        ...(instead === undefined ? {} : { instead: instead.id }),
      });
      if (!draft.success) throw new ToolRefusal('The reminder does not fit.');
      const { title, ask, ...rest } = draft.data;
      return {
        // As the model may read it, now and in what is asked after.
        result: {
          filledIn: {
            ...rest,
            title: names.hide(title),
            ask: ask === null ? null : names.hide(ask),
          },
        },
        draft: draft.data,
        corrects: args.corrects,
        ...(instead === undefined ? {} : { insteadOf: instead.turnId }),
      };
    },
  }),

  my_reminders: tool({
    description:
      'List the reminders (pengingat) the person has set, on or off. They switch one off or delete it under "Pengingat" on this page.',
    args: z.object({}),
    typed: false,
    look: () => null,
    async run(_args, { db, person, names }) {
      const all = await remindersOf(db, person.userId);
      for (const name of await namesInReminders(db, person.userId)) names.mark(name);
      return {
        result: {
          reminders: all.map((one) => ({
            id: one.id,
            title: names.hide(one.title),
            when: one.when,
            on: one.active,
            ...(one.stores === null ? {} : { stores: one.stores.map((store) => store.name) }),
          })),
        },
      };
    },
  }),
};
