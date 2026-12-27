// The reminders of Tanya AI in words (docs/ai.md, "Reminders"): when each is told, what comes next,
// and how one filled in under an answer stands. NODE-SAFE.
import { formatDayTime, formatDayTimeInText, formatMoney, formatNumber, t } from '@bolusi/i18n';
import { draftEndSaid, type DraftEnd } from '@bolusi/modules/screen-kit';
import {
  AI_MEASURE_UNITS,
  nextReminderAt,
  type ReminderDraft,
  type RemindersRes,
  type ReminderWhen,
} from '@bolusi/schemas';

import { aiDayName } from '../ai-limits/model.js';

import { measureName } from './figure.js';

/** One reminder of the person's, as "Pengingat" lists it. */
export interface AssistantReminder {
  readonly id: string;
  /** The answer that filled it in. */
  readonly turnId: string;
  /** The answers whose reminders this one took the place of. */
  readonly replaces: readonly string[];
  readonly title: string;
  /** "Setiap Senin pukul 08.00". */
  readonly when: string;
  /** When it is told next, or between which hours; null while it is off. */
  readonly next: string | null;
  /** The stores it is about; null where its question says them. */
  readonly place: string | null;
  readonly active: boolean;
  /** Its one time is past: it cannot be switched on again. */
  readonly over: boolean;
  /** Where it was told last. */
  readonly last: {
    readonly conversationId: string;
    readonly at: number;
    /** "Kabar terakhir hari ini 08.00". */
    readonly said: string;
    /** "Hari ini 08.00". */
    readonly when: string;
    readonly unseen: boolean;
  } | null;
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const weekday = (day: number): string => t(`auth.overview.weekday.${WEEKDAYS[day] ?? 'sun'}`);

/** "Senin", "Senin dan Kamis", "Senin, Rabu, dan Jumat", from Monday on. */
function weekdays(days: readonly number[]): string {
  const names = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(weekday);
  const last = names.pop() ?? '';
  if (names.length === 0) return last;
  return names.length === 1
    ? t('auth.assistant.reminder.two', { first: names[0] ?? '', last })
    : t('auth.assistant.reminder.many', { first: names.join(', '), last });
}

const clock = (at: string): string => at.replace(':', '.');

/** When it is told: "Setiap Senin pukul 08.00", "Setiap ada biaya toko Rp 500.000 atau lebih". */
export function reminderWhen(when: ReminderWhen): string {
  switch (when.on) {
    case 'once': {
      const day = new Date(`${when.day}T00:00:00Z`).getUTCDay();
      return t('auth.assistant.reminder.once', {
        day: `${weekday(day)}, ${aiDayName(when.day)}`,
        at: clock(when.at),
      });
    }
    case 'day':
      return t('auth.assistant.reminder.day', { at: clock(when.at) });
    case 'week': {
      const off = WEEKDAYS.flatMap((_, day) => (when.days.includes(day) ? [] : [day]));
      return off.length === 1
        ? t('auth.assistant.reminder.weekBut', { day: weekday(off[0] ?? 0), at: clock(when.at) })
        : t('auth.assistant.reminder.week', { days: weekdays(when.days), at: clock(when.at) });
    }
    case 'month':
      return when.date === 31
        ? t('auth.assistant.reminder.monthEnd', { at: clock(when.at) })
        : t('auth.assistant.reminder.month', { date: when.date, at: clock(when.at) });
    case 'record': {
      const each = t(`auth.assistant.reminder.record.${when.record}`);
      return when.fromRp === undefined
        ? each
        : t('auth.assistant.reminder.from', { each, amount: formatMoney(when.fromRp) });
    }
    case 'figure': {
      const name = measureName(when.measure);
      const what = [
        `${name.charAt(0).toLowerCase()}${name.slice(1)}`,
        ...Object.values(when.filter ?? {}).filter((words) => words !== undefined),
      ].join(' ');
      const value =
        AI_MEASURE_UNITS[when.measure] === 'rupiah'
          ? formatMoney(when.value)
          : formatNumber(when.value);
      return t(`auth.assistant.reminder.figure.${when.over}.${when.is}`, { what, value });
    }
  }
}

const byClock = (when: ReminderWhen): boolean => when.on !== 'record' && when.on !== 'figure';

/** What a person can expect of one that is on: its next time, or the hours news is told in. */
function nextSaid(when: ReminderWhen, nextAt: number | null, now: number): string | null {
  if (!byClock(when)) return t('auth.assistant.reminder.hours');
  return nextAt === null
    ? null
    : t('auth.assistant.reminder.next', { time: formatDayTimeInText(nextAt, now) });
}

/** The stores it is about; one set by the clock says them in its question. */
const placeOf = (when: ReminderWhen, stores: ReminderDraft['stores']): string | null =>
  stores === null
    ? byClock(when)
      ? null
      : t('auth.assistant.reminder.everyStore')
    : stores.map((one) => one.name).join(', ');

export function assistantReminders(res: RemindersRes, now: number): readonly AssistantReminder[] {
  return res.reminders.map((one) => ({
    id: one.id,
    turnId: one.turnId,
    replaces: one.replaces,
    title: one.title,
    when: reminderWhen(one.when),
    next: one.active ? nextSaid(one.when, one.nextAt, now) : null,
    place: placeOf(one.when, one.stores),
    active: one.active,
    over: !one.active && one.when.on === 'once' && nextReminderAt(one.when, now) === null,
    last:
      one.last === null
        ? null
        : {
            conversationId: one.last.conversationId,
            at: one.last.at,
            said: t('auth.assistant.reminder.toldAt', {
              time: formatDayTimeInText(one.last.at, now),
            }),
            when: formatDayTime(one.last.at, now),
            unseen: one.last.unseen,
          },
  }));
}

/** A reminder filled in under an answer, as its card shows it. */
export interface ReminderCard {
  /** "Pengingat · belum aktif". */
  readonly title: string;
  readonly headline: string;
  /** When, about what, for which stores, and what comes next. */
  readonly lines: readonly string[];
  /** Who is told. */
  readonly place: string;
  /** The label of the button that switches it on; null where that is done or cannot be. */
  readonly action: string | null;
  /** What became of it. */
  readonly outcome: {
    readonly said: string;
    readonly tone: 'success' | 'muted';
    /** It stands in "Pengingat". */
    readonly listed: boolean;
  } | null;
}

/**
 * `became`: the reminder this draft became, once it was switched on, that another took its place, or
 * that the list is on its way or could not be read. Then nobody knows whether it is on; pressing its
 * button again is safe, so it is there unless the list is about to say.
 */
export function reminderCard(
  draft: ReminderDraft,
  became:
    | Pick<AssistantReminder, 'active' | 'over' | 'next' | 'last'>
    | 'replaced'
    | 'reading'
    | 'unread'
    | null,
  corrected: DraftEnd | undefined,
  now: number,
): ReminderCard {
  const past = byClock(draft.when) && nextReminderAt(draft.when, now) === null;
  const changes = draft.instead !== undefined;
  const kept = typeof became === 'string' ? null : became;
  const known = became !== 'reading' && became !== 'unread';
  const outcome = ((): ReminderCard['outcome'] => {
    if (kept !== null && kept.active) {
      return {
        said: t('auth.assistant.reminder.on'),
        tone: 'success',
        listed: true,
      };
    }
    if (kept !== null) {
      const over = kept.last === null ? 'past' : 'told';
      return {
        said: t(`auth.assistant.reminder.${kept.over ? over : 'off'}`),
        tone: 'muted',
        listed: true,
      };
    }
    if (corrected !== undefined) {
      return {
        said: draftEndSaid(corrected, t('auth.assistant.reminder.corrected')),
        tone: 'muted',
        listed: false,
      };
    }
    if (became === 'replaced') {
      return { said: t('auth.assistant.reminder.replaced'), tone: 'muted', listed: true };
    }
    return past ? { said: t('auth.assistant.reminder.past'), tone: 'muted', listed: false } : null;
  })();
  return {
    title: t(
      outcome !== null || !known
        ? 'auth.assistant.reminder.one'
        : changes
          ? 'auth.assistant.reminder.changing'
          : 'auth.assistant.reminder.waiting',
    ),
    headline: draft.title,
    lines: [
      reminderWhen(draft.when),
      draft.ask === null ? null : t('auth.assistant.reminder.asks', { question: draft.ask }),
      placeOf(draft.when, draft.stores),
      kept?.active === true
        ? kept.next
        : byClock(draft.when) || outcome !== null
          ? null
          : t('auth.assistant.reminder.hours'),
    ].filter((one) => one !== null),
    place: t('auth.assistant.reminder.onlyYou'),
    action:
      outcome === null && became !== 'reading'
        ? t(changes ? 'auth.assistant.reminder.change' : 'auth.assistant.reminder.start')
        : null,
    outcome,
  };
}

/** Why a reminder was not switched on, switched off or deleted. */
export function reminderFailure(
  why: 'over' | 'full' | 'offline' | 'denied' | 'unavailable',
): string {
  return t(`auth.assistant.reminder.failure.${why}`);
}

/** Two to start from, for someone who has none yet. */
export const REMINDER_EXAMPLES = [
  { id: 'week', question: () => t('auth.assistant.example.reminder') },
  { id: 'refund', question: () => t('auth.assistant.example.reminderRefund') },
] as const;
