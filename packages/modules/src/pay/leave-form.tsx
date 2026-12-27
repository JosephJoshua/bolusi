// Recording and removing leave ("Cuti", "Izin", "Sakit", "Libur"; owner decision 2026-12-16), the
// same on the phone and the PC: who, which kind, from which day and for how many days, and why.
// The same form changes a record, and asks for one's own leave, which whoever keeps Absensi approves.
// Each app only draws the form. Nothing here touches pay: a day away is only not counted missing.
import { formatDay } from '@bolusi/i18n';
import { STORE_UTC_OFFSET_MS, addStoreDays, storeDayOf } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';

import {
  LEAVE_KINDS,
  LEAVE_MAX_DAYS,
  leaveLastDay,
  parseStartTime,
  startTimeText,
  type LeaveKind,
} from './attendance.js';
import type { LeaveRow } from './attendance-queries.js';
import { leaveKindText } from './attendance-days.js';
import { MAX_PAY_NOTE, PAY_APPROVAL_KIND } from './constants.js';
import { tpay } from './i18n.js';
import { usePayRuntime, type PayPerson } from './runtime.js';

export { LEAVE_KINDS, LEAVE_MAX_DAYS, MAX_PAY_NOTE as MAX_LEAVE_NOTE };

/**
 * Where leave starts: today, a picked day, and beside them yesterday where it is recorded (a sick day
 * told the morning after) or tomorrow where it is asked for.
 */
export type LeaveStart = 'today' | 'yesterday' | 'tomorrow' | 'other';
const RECORD_STARTS: readonly LeaveStart[] = ['today', 'yesterday', 'other'];
const ASK_STARTS: readonly LeaveStart[] = ['today', 'tomorrow', 'other'];

export function leaveStartText(start: LeaveStart): string {
  return tpay(start === 'other' ? 'pay.leave.otherDay' : `pay.leave.${start}`);
}

/** Whether leave is for whole days or, for an izin, for some hours of one. */
export type LeaveSpan = 'days' | 'hours';
export const LEAVE_SPANS: readonly LeaveSpan[] = ['days', 'hours'];

/** A store day's moment, its noon on the store's clock. */
function dayAt(day: string): number {
  return Date.parse(`${day}T12:00:00Z`) - STORE_UTC_OFFSET_MS;
}

/** What a leave form opens with: a person and a day already known (a missing day opened), or none. */
export interface LeaveStartWith {
  readonly userId: string | null;
  readonly day: string | null;
  /** The record to change; absent for a new one. */
  readonly change?: LeaveRow;
}

/** How many days leave is for, its first and last included. */
function daysOf({ fromDay, toDay }: LeaveRow): number {
  return Math.round((dayAt(toDay) - dayAt(fromDay)) / 86_400_000) + 1;
}

export function useLeaveForm(
  start: LeaveStartWith,
  people: readonly PayPerson[],
  now: () => number,
  /** Gets what happened, in words. */
  onDone: (notice: string) => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const change = start.change ?? null;
  const own = start.userId === runtime.userId;
  const starts = own ? ASK_STARTS : RECORD_STARTS;
  const today = storeDayOf(now());
  const dayOf: Readonly<Record<Exclude<LeaveStart, 'other'>, string>> = {
    today,
    yesterday: addStoreDays(today, -1),
    tomorrow: addStoreDays(today, 1),
  };
  const firstDay = change?.fromDay ?? start.day ?? today;
  const initialStart = starts.find((one) => one !== 'other' && dayOf[one] === firstDay) ?? 'other';
  const initialOther = initialStart === 'other' ? dayAt(firstDay) : null;
  const initial = {
    kind: change?.kind ?? ('izin' as LeaveKind),
    days: change === null ? '1' : String(daysOf(change)),
    note: change?.note ?? '',
    span: (change?.hours == null ? 'days' : 'hours') as LeaveSpan,
    fromTime: change?.hours == null ? '' : startTimeText(change.hours.from),
    toTime: change?.hours == null ? '' : startTimeText(change.hours.to),
  };
  const [userId, setUserId] = useState<string | null>(start.userId);
  const [kind, setKind] = useState<LeaveKind>(initial.kind);
  const [from, setFrom] = useState<LeaveStart>(initialStart);
  const [fromOther, setFromOther] = useState<number | null>(initialOther);
  const [daysText, setDaysText] = useState(initial.days);
  const [note, setNote] = useState(initial.note);
  // "Beberapa jam": an izin of part of a day, from a time until a later one.
  const [span, setSpan] = useState<LeaveSpan>(initial.span);
  const [fromTime, setFromTime] = useState(initial.fromTime);
  const [toTime, setToTime] = useState(initial.toTime);
  const byHours = kind === 'izin' && span === 'hours';
  const fromMinutes = byHours ? parseStartTime(fromTime) : null;
  const toMinutes = byHours ? parseStartTime(toTime) : null;
  const badFrom = byHours && fromTime.trim() !== '' && fromMinutes === null;
  const badTo =
    byHours &&
    toTime.trim() !== '' &&
    (toMinutes === null || (fromMinutes !== null && toMinutes <= fromMinutes));
  const fromDay =
    from !== 'other' ? dayOf[from] : fromOther === null ? null : storeDayOf(fromOther);
  const typedDays = /^\s*\d{1,2}\s*$/.test(daysText) ? Number(daysText.trim()) : null;
  const days = typedDays === null || typedDays < 1 || typedDays > LEAVE_MAX_DAYS ? null : typedDays;
  const dirty =
    userId !== start.userId ||
    kind !== initial.kind ||
    from !== initialStart ||
    fromOther !== initialOther ||
    daysText !== initial.days ||
    span !== initial.span ||
    fromTime !== initial.fromTime ||
    toTime !== initial.toTime ||
    note !== initial.note;
  const unfilled =
    userId === null
      ? ('pay.leave.missingPerson' as const)
      : fromDay === null
        ? ('pay.leave.badDate' as const)
        : byHours
          ? badFrom || (badTo && toMinutes === null)
            ? ('pay.correction.badTime' as const)
            : badTo
              ? ('pay.leave.badHours' as const)
              : fromMinutes === null || toMinutes === null
                ? ('pay.leave.missingHours' as const)
                : null
          : days === null
            ? ('pay.leave.badDays' as const)
            : null;
  const missing =
    unfilled ??
    (own && note.trim() === ''
      ? ('pay.leave.missingReason' as const)
      : change !== null && !dirty
        ? ('pay.leave.notChanged' as const)
        : null);
  const name =
    userId === null
      ? null
      : (people.find((person) => person.id === userId)?.name ?? runtime.nameOf(userId));
  const submit = (): void => {
    if (missing !== null || userId === null || fromDay === null) return;
    const reason = note.trim();
    const input = {
      userId,
      kind,
      fromDay,
      days: byHours ? 1 : (days ?? 1),
      note: reason === '' ? null : reason,
      fromMinutes,
      toMinutes,
    };
    const said = { kind: leaveKindText(kind), name: name ?? '' };
    void runner
      .run(async () => {
        if (own) {
          await runtime.approvals.run('requestApproval', {
            kind: PAY_APPROVAL_KIND.leave,
            input,
            reason,
          });
          return tpay('pay.correction.asked');
        }
        if (change !== null) {
          await runtime.run('changeLeave', { id: change.id, leave: input });
          return tpay('pay.leave.changed', said);
        }
        await runtime.run('recordLeave', input);
        return tpay('pay.leave.done', said);
      })
      .then((notice) => {
        if (notice !== undefined) onDone(notice);
      });
  };
  return {
    runner,
    /** Their own: sent to whoever keeps Absensi. A colleague's: recorded at once. */
    own,
    title: own
      ? tpay('pay.leave.ask')
      : change !== null
        ? tpay('pay.leave.editTitle', { kind: leaveKindText(change.kind), name: name ?? '' })
        : start.userId === null || name === null
          ? tpay('pay.leave.title')
          : tpay('pay.leave.titleFor', { name }),
    submitLabel: tpay(own ? 'pay.correction.ask' : 'pay.leave.save'),
    noteLabel: tpay(own ? 'pay.leave.askReason' : 'pay.leave.note'),
    starts,
    people,
    userId,
    setUserId,
    name,
    kind,
    setKind,
    from,
    setFrom,
    /** The day picked for `other` (its start), null until one is. */
    fromOther,
    setFromOther,
    /** Only an izin may be for some hours; anything else is for whole days. */
    offersHours: kind === 'izin',
    span,
    setSpan,
    byHours,
    fromTime,
    setFromTime,
    badFrom,
    toTime,
    setToTime,
    badTo,
    /** The days typed (on the PC) or stepped (on the phone, where they stay a number). */
    daysText,
    setDaysText,
    days: days ?? 1,
    setDays: (next: number) => setDaysText(String(Math.min(LEAVE_MAX_DAYS, Math.max(1, next)))),
    note,
    setNote,
    /** "Sampai 18 Des" (or "Besok") once it covers more than a day and its first day is known. */
    until:
      fromDay === null || days === null || days === 1
        ? null
        : formatDay(dayAt(leaveLastDay({ fromDay, days }))),
    missing,
    dirty,
    submit,
  };
}

/** Leave recorded by mistake, taken away; `onDone` once it is. */
export function useLeaveRemove(onDone: (leave: LeaveRow) => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  return {
    runner,
    remove: (leave: LeaveRow): void =>
      void runner
        .run(() => runtime.run('voidLeave', { id: leave.id }))
        .then((result) => {
          if (result !== undefined) onDone(leave);
        }),
  };
}
