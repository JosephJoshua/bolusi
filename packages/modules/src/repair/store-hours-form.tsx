// "Jam buka toko", the same on the phone and the PC (owner decision 2026-12-24): the weekdays the
// store is closed, its hours on the others, and the dates it is closed. Each app only draws it.
import { formatShortDate, t } from '@bolusi/i18n';
import {
  STORE_UTC_OFFSET_MS,
  addStoreDays,
  storeDayBounds,
  storeDayOf,
  type OpenHours,
  type StoreHours,
  type StoreWeek,
} from '@bolusi/schemas';
import { useRef, useState } from 'react';

import {
  rebaseForm,
  useActionRunner,
  useDoneNote,
  type ActionRunner,
} from '../screen-kit/index.js';
import { parseStartTime, startTimeText } from '../pay/attendance.js';
import { WEEKDAYS, type Weekday } from '../pay/schedule.js';

import { bookingExpected } from './booking-machine.js';
import { weekdayName } from './booking-message.js';
import { tn } from './i18n.js';
import { useRepairQuery, useRepairRuntime, useStoreHours } from './runtime.js';
import { useFollowSaved } from './settings-forms.js';
import { closedAlready, MAX_CLOSED_DAYS, openForHour, type StoreClosure } from './store-hours.js';

export { WEEKDAYS as STORE_WEEKDAYS, type Weekday };
export { MAX_CLOSED_NOTE } from './store-hours.js';

const DAY_MS = 86_400_000;
/** How far back a day the store was closed may still be told, and how far ahead one is planned. */
const CLOSED_BACK_DAYS = 31;
const CLOSED_AHEAD_DAYS = 365;

/** "Senin". */
export function storeWeekdayText(day: Weekday): string {
  return t(`auth.overview.weekday.${day}`);
}

/** Closing as typed: "24.00", or midnight said as "00.00", is the day's end. */
function parseClosing(text: string): number | null {
  if (/^\s*24[.:]?00\s*$/.test(text)) return 24 * 60;
  const minutes = parseStartTime(text);
  return minutes === 0 ? 24 * 60 : minutes;
}

/** Opening and closing as typed. */
export interface HoursText {
  readonly open: string;
  readonly close: string;
}

export type HoursMode = 'same' | 'perDay';
export const HOURS_MODES: readonly HoursMode[] = ['same', 'perDay'];

const NO_TEXT: HoursText = { open: '', close: '' };
const textOf = (day: OpenHours | null | undefined): HoursText =>
  day == null ? NO_TEXT : { open: startTimeText(day.open), close: startTimeText(day.close) };

const sameHours = (a: OpenHours | null | undefined, b: OpenHours | null | undefined): boolean =>
  a?.open === b?.open && a?.close === b?.close;

export interface WeekDraft {
  readonly closed: ReadonlySet<Weekday>;
  readonly mode: HoursMode;
  /** The hours of every open day, in `same`. */
  readonly shared: HoursText;
  readonly days: readonly HoursText[];
}

export function weekDraftOf(week: StoreWeek): WeekDraft {
  const open = week.filter((day) => day !== null);
  const shared = textOf(open[0]);
  return {
    closed: new Set(WEEKDAYS.filter((_, index) => week[index] === null)),
    mode: open.every((day) => sameHours(day, open[0])) ? 'same' : 'perDay',
    shared,
    // A day opened again starts from what the others keep.
    days: week.map((day) => (day === null ? shared : textOf(day))),
  };
}

/** A day's hours as typed, whichever way the draft asks for them. */
const dayText = (draft: WeekDraft, index: number): HoursText =>
  draft.mode === 'same' ? draft.shared : draft.days[index]!;

/**
 * The draft when the saved week changes from `before` to `after` underneath it (another device's
 * save): each day, opening and closing left as it was takes the new value, and what was typed stays.
 */
export function rebaseWeek(draft: WeekDraft, before: StoreWeek, after: StoreWeek): WeekDraft {
  const was = weekDraftOf(before);
  const now = weekDraftOf(after);
  const mine = readWeek(draft);
  // This draft's own save coming back, or the same week saved elsewhere.
  if (mine !== null && mine.every((day, index) => sameHours(day, after[index]))) return now;
  const days = WEEKDAYS.map((_, index) =>
    rebaseForm(dayText(draft, index), dayText(was, index), now.days[index]!),
  );
  const daysTyped =
    draft.mode === 'perDay' &&
    draft.days.some((day, i) => day.open !== was.days[i]!.open || day.close !== was.days[i]!.close);
  return {
    closed: new Set(
      WEEKDAYS.filter((day) =>
        (draft.closed.has(day) === was.closed.has(day) ? now : draft).closed.has(day),
      ),
    ),
    // Hours typed day by day stay in view.
    mode: draft.mode !== was.mode || daysTyped ? draft.mode : now.mode,
    shared: rebaseForm(draft.shared, was.shared, now.shared),
    days,
  };
}

/** What is wrong with a day's hours, said under the field to change. */
export type HoursErrors = Partial<HoursText>;

function readHours({ open, close }: HoursText): OpenHours | HoursErrors {
  const from = parseStartTime(open);
  const to = parseClosing(close);
  if (from === null || to === null) {
    const bad = tn('repair.storeHours.badTime');
    return { ...(from === null ? { open: bad } : null), ...(to === null ? { close: bad } : null) };
  }
  return to - from < 60 ? { close: tn('repair.storeHours.badOrder') } : { open: from, close: to };
}

const isHours = (read: OpenHours | HoursErrors): read is OpenHours =>
  typeof read.open === 'number' && typeof read.close === 'number';

/** The week a draft says; null while something is wrong with it. */
function readWeek({ closed, mode, shared, days }: WeekDraft): StoreWeek | null {
  if (closed.size === WEEKDAYS.length) return null;
  const week: (OpenHours | null)[] = [];
  for (const [index, day] of WEEKDAYS.entries()) {
    if (closed.has(day)) {
      week.push(null);
      continue;
    }
    const hours = readHours(mode === 'same' ? shared : days[index]!);
    if (!isHours(hours)) return null;
    week.push(hours);
  }
  return week;
}

export interface StoreHoursForm {
  readonly runner: ActionRunner;
  readonly isClosed: (day: Weekday) => boolean;
  readonly toggleClosed: (day: Weekday) => void;
  readonly mode: HoursMode;
  readonly setMode: (mode: HoursMode) => void;
  readonly shared: HoursText;
  readonly setShared: (typed: Partial<HoursText>) => void;
  readonly sharedErrors: HoursErrors;
  /** The open days with their own hours, in `perDay`. */
  readonly days: readonly {
    readonly day: Weekday;
    readonly text: HoursText;
    readonly errors: HoursErrors;
    readonly set: (typed: Partial<HoursText>) => void;
  }[];
  /** What still keeps it from saving, once a save was tried. */
  readonly problem: string | null;
  /** The week as filled in; the saved one while something is wrong with it. */
  readonly week: StoreWeek;
  readonly dirty: boolean;
  readonly notice: string | null;
  readonly clearNotice: () => void;
  readonly discard: () => void;
  readonly save: (onUnchanged?: () => void) => void;
}

/** `savedText`: what is said once the week is saved. */
export function useStoreHoursForm(
  saved: StoreWeek,
  savedText: () => string = () => tn('repair.storeHours.saved'),
): StoreHoursForm {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const { note: notice, say: setNotice } = useDoneNote();
  const [draft, setDraft] = useState(() => weekDraftOf(saved));
  // Half a time typed is not a mistake yet: what is wrong is said once they try to save it.
  const [tried, setTried] = useState(false);
  const week = readWeek(draft);
  const errorsOf = (text: HoursText): HoursErrors => {
    const read = readHours(text);
    return tried && !isHours(read) ? read : {};
  };
  const dirty = week === null || !week.every((day, index) => sameHours(day, saved[index]));
  const base = useRef(saved);
  useFollowSaved(JSON.stringify(saved), () => {
    const before = base.current;
    base.current = saved;
    setDraft((typed) => rebaseWeek(typed, before, saved));
  });
  const edit = (change: (before: WeekDraft) => WeekDraft): void => {
    setNotice(null);
    setDraft(change);
  };
  return {
    runner,
    isClosed: (day) => draft.closed.has(day),
    toggleClosed: (day) =>
      edit((before) => {
        const closed = new Set(before.closed);
        if (!closed.delete(day)) closed.add(day);
        return { ...before, closed };
      }),
    mode: draft.mode,
    setMode: (mode) =>
      edit((before) => ({
        ...before,
        mode,
        // The hours of every day are where each day's own start from.
        days:
          mode === 'perDay' && before.mode === 'same'
            ? WEEKDAYS.map(() => before.shared)
            : before.days,
      })),
    shared: draft.shared,
    sharedErrors: errorsOf(draft.shared),
    setShared: (typed) => edit((before) => ({ ...before, shared: { ...before.shared, ...typed } })),
    days: WEEKDAYS.flatMap((day, index) =>
      draft.closed.has(day)
        ? []
        : [
            {
              day,
              text: draft.days[index]!,
              errors: errorsOf(draft.days[index]!),
              set: (typed: Partial<HoursText>): void =>
                edit((before) => ({
                  ...before,
                  days: before.days.map((one, at) => (at === index ? { ...one, ...typed } : one)),
                })),
            },
          ],
    ),
    problem:
      !tried || week !== null
        ? null
        : tn(
            draft.closed.size === WEEKDAYS.length
              ? 'repair.storeHours.noDay'
              : 'repair.storeHours.fixTimes',
          ),
    week: week ?? saved,
    dirty,
    notice,
    clearNotice: () => setNotice(null),
    discard: () => {
      setTried(false);
      setDraft(weekDraftOf(saved));
    },
    save: (onUnchanged) => {
      if (runner.busy) return;
      if (week === null) {
        setTried(true);
        return;
      }
      if (!dirty) {
        onUnchanged?.();
        return;
      }
      void runner
        .run(() => runtime.run('setStoreHours', { week: [...week] }))
        .then((result) => {
          if (result === undefined) return;
          setTried(false);
          setNotice(savedText());
        });
    },
  };
}

/** A store day's moment, its noon on the store's clock. */
function dayAt(day: string): number {
  return Date.parse(`${day}T12:00:00Z`) - STORE_UTC_OFFSET_MS;
}

/** "Jumat, 25 Des": the weekday too, since "Besok" does not say which day is meant. */
export function closedDayText(at: number, now: number): string {
  return `${weekdayName(at)}, ${formatShortDate(at, now)}`;
}

/** "Jumat, 25 Des", or "25 Des sampai 27 Des". */
export function closedDaysText(
  { fromDay, toDay }: Pick<StoreClosure, 'fromDay' | 'toDay'>,
  now: number,
): string {
  return fromDay === toDay
    ? closedDayText(dayAt(fromDay), now)
    : tn('repair.storeHours.range', {
        from: formatShortDate(dayAt(fromDay), now),
        to: formatShortDate(dayAt(toDay), now),
      });
}

/** The closures that are not over yet, the next first. */
export function comingClosures(
  closures: readonly StoreClosure[],
  now: number,
): readonly StoreClosure[] {
  const today = storeDayOf(now);
  return closures.filter((closure) => closure.toDay >= today);
}

/** How many customers still to come were given an hour `hours` say the store is closed. */
export function useBookingsWhenClosed(hours: StoreHours, now: () => number): number {
  const read = useRepairQuery(async (rt) => {
    const at = now();
    return (await rt.query('listBookings', { from: storeDayBounds(at).start })).rows.filter(
      (row) => row.at > at && bookingExpected(row, at),
    );
  }, 'bookingsWhenClosed');
  return read.status === 'ready'
    ? read.data.filter((row) => !openForHour(hours, row.at)).length
    : 0;
}

/** What is said once the hours are saved: the customers to call too, where the page cannot show them. */
export function savedHoursText(booked: number): string {
  return booked === 0
    ? tn('repair.storeHours.saved')
    : tn('repair.storeHours.savedBooked', { count: booked });
}

/** "Tambah tanggal tutup": from which day to which, and why. */
export function useClosureForm(now: () => number, onDone: (notice: string) => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const [openedAt] = useState(now);
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const last = to ?? from;
  const days =
    from === null || last === null ? null : { fromDay: storeDayOf(from), toDay: storeDayOf(last) };
  const { closures } = useStoreHours();
  const already = days === null ? undefined : closedAlready(closures, days);
  const affected = useBookingsWhenClosed(
    {
      week: WEEKDAYS.map(() => ({ open: 0, close: 24 * 60 })),
      closures: days === null ? [] : [days],
    },
    now,
  );
  return {
    runner,
    openedAt,
    from,
    /** The last day follows until it is picked, and is never before the first or too far after. */
    setFrom: (day: number): void => {
      setFrom(day);
      if (to !== null && (to < day || to > day + (MAX_CLOSED_DAYS - 1) * DAY_MS)) setTo(null);
    },
    to: last,
    setTo,
    firstFrom: openedAt - CLOSED_BACK_DAYS * DAY_MS,
    lastFrom: openedAt + CLOSED_AHEAD_DAYS * DAY_MS,
    lastTo: from === null ? null : dayAt(addStoreDays(storeDayOf(from), MAX_CLOSED_DAYS - 1)),
    note,
    setNote,
    affected,
    problem:
      days === null
        ? tn('repair.storeHours.noDate')
        : already === undefined
          ? null
          : tn('repair.storeHours.closedAlready', { days: closedDaysText(already, openedAt) }),
    dirty: from !== null || note !== '',
    submit: (): void => {
      if (days === null || already !== undefined) return;
      void runner
        .run(() => runtime.run('addStoreClosure', { ...days, note: note.trim() || null }))
        .then((result) => {
          if (result !== undefined) {
            onDone(tn('repair.storeHours.added', { days: closedDaysText(days, openedAt) }));
          }
        });
    },
  };
}

/** Dates taken away: the store is open then after all. */
export function useClosureRemove(now: () => number, onDone: (notice: string) => void) {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  return {
    runner,
    remove: (closure: StoreClosure): void =>
      void runner
        .run(() => runtime.run('cancelStoreClosure', { closureId: closure.id }))
        .then((result) => {
          if (result !== undefined) {
            onDone(tn('repair.storeHours.removed', { days: closedDaysText(closure, now()) }));
          }
        }),
  };
}
