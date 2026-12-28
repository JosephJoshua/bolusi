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
  type Reminder,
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
    'record and figure: only the stores they name now; leave out when they name none, also when a store is open',
  ),
  everyStore: z
    .boolean()
    .optional()
    .describe(
      'figure inventory.stock: true only when they say every store ("semua toko"); otherwise it watches the store they are in',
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

/** Words by which a person has a reminder stop, or go on again. */
const STOPS =
  /matikan|matiin|non-?aktif|\bstop\b|\b(?:ber)?henti|\bjangan\b|\b(?:tidak|nggak|gak|ga|tak|ndak|tra) (?:usah|perlu)\b|\bjeda|turn off|pause/i;
const GOES_ON =
  /(?<!non-?)aktif(?:kan|in)|nyala(?:kan|in)|hidup(?:kan|in)|(?:ingatkan|kabari|kirim)\b.*\blagi\b|turn on/i;
const ABOUT_REMINDERS = /ingat|kabar|kirim|notif|\b(?:kasih|beri) ?tahu/i;

/** Whether the person's own words ask for this reminder to be switched so. */
function asksToSwitch(
  { words, said }: Pick<ToolRun, 'words' | 'said'>,
  title: string,
  on: boolean,
): boolean {
  const named = (title.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).some((word) =>
    said.toLowerCase().includes(word),
  );
  return (on ? GOES_ON : STOPS).test(words) && (named || ABOUT_REMINDERS.test(said));
}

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

const isStock = (when: ReminderWhen): boolean =>
  when.on === 'figure' && when.measure === 'inventory.stock';

/**
 * Where what is left of a part is watched when they name no store: here, since every store's
 * together hides that one store has none. One that is changed keeps watching where it did.
 */
function watched(
  { earlier, person }: ToolRun,
  corrects: boolean,
  instead: Reminder | undefined,
): readonly string[] | undefined {
  const drafted = corrects
    ? earlier.flatMap((one) =>
        one.kind === 'assistant.reminder' && isStock(one.when) ? [one] : [],
      )[0]
    : undefined;
  const before = instead ?? drafted;
  return before === undefined ? [person.storeId] : before.stores?.map(({ id }) => id);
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
      if (permission === null && nextReminderAt(when, on.now) === null) {
        throw new ToolRefusal('That time is already past.');
      }
      await requireKnownPart(on, when);
      const mine = await remindersOf(on.db, person.userId);
      const instead = mine.find((one) => one.id === args.instead);
      if (args.instead !== undefined && instead === undefined) {
        throw new ToolRefusal('They have no reminder with that id.');
      }
      const where = args.storeIds?.length
        ? args.storeIds
        : isStock(when) && args.everyStore !== true
          ? watched(on, args.corrects, instead)
          : undefined;
      if (permission !== null) await storesFor(on, permission, where);
      const chosen = new Set(permission === null ? [] : where);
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
      'List the reminders (pengingat) the person has set, on or off. They delete one under "Pengingat" on this page.',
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

  switch_reminder: tool({
    description:
      'Switch a reminder of the person off or on again, when they ask for it now ("matikan pengingat listrik", "jangan kirim omset lagi"). Its id is from my_reminders. When more than one could be meant, ask which. It is off once you answer, with its switch under your answer: say which one in one short sentence.',
    args: z.object({ id: z.string().describe('from my_reminders'), on: z.boolean() }),
    typed: false,
    look: () => null,
    async run({ id, on }, run) {
      const { db, person, names, now } = run;
      const one = (await remindersOf(db, person.userId)).find((each) => each.id === id);
      if (one === undefined) throw new ToolRefusal('They have no reminder with that id.');
      // What it reads may hold somebody else's words, which switch nothing.
      if (!asksToSwitch(run, one.title, on)) {
        throw new ToolRefusal(
          'The person did not ask for that. Leave it, and do not say it is switched.',
        );
      }
      if (on && one.when.on === 'once' && nextReminderAt(one.when, now) === null) {
        throw new ToolRefusal('Its time is past: fill in a new one with draft_reminder.');
      }
      for (const name of await namesInReminders(db, person.userId)) names.mark(name);
      return { result: { switched: { id, on }, title: names.hide(one.title) } };
    },
  }),
};
