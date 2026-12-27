// Recording and removing leave ("Cuti", "Izin", "Sakit", "Libur"; owner decision 2026-12-16), the
// same on the phone and the PC: who, which kind, from which day and for how many days, and why.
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
  type LeaveKind,
} from './attendance.js';
import type { LeaveRow } from './attendance-queries.js';
import { MAX_PAY_NOTE } from './constants.js';
import { usePayRuntime, type PayPerson } from './runtime.js';

export { LEAVE_KINDS, LEAVE_MAX_DAYS, MAX_PAY_NOTE as MAX_LEAVE_NOTE };

/** Where leave starts: today, yesterday (a sick day told the morning after), or a picked day. */
export type LeaveStart = 'today' | 'yesterday' | 'other';
export const LEAVE_STARTS: readonly LeaveStart[] = ['today', 'yesterday', 'other'];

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
}

export function useLeaveForm(
  start: LeaveStartWith,
  people: readonly PayPerson[],
  now: () => number,
  onDone: (leave: { readonly kind: LeaveKind; readonly name: string }) => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const today = storeDayOf(now());
  const initialStart: LeaveStart =
    start.day === null || start.day === today
      ? 'today'
      : start.day === addStoreDays(today, -1)
        ? 'yesterday'
        : 'other';
  const initialOther = start.day === null || initialStart !== 'other' ? null : dayAt(start.day);
  const [userId, setUserId] = useState<string | null>(start.userId);
  const [kind, setKind] = useState<LeaveKind>('izin');
  const [from, setFrom] = useState<LeaveStart>(initialStart);
  const [fromOther, setFromOther] = useState<number | null>(initialOther);
  const [daysText, setDaysText] = useState('1');
  const [note, setNote] = useState('');
  // "Beberapa jam": an izin of part of a day, from a time until a later one.
  const [span, setSpan] = useState<LeaveSpan>('days');
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const byHours = kind === 'izin' && span === 'hours';
  const fromMinutes = byHours ? parseStartTime(fromTime) : null;
  const toMinutes = byHours ? parseStartTime(toTime) : null;
  const badFrom = byHours && fromTime.trim() !== '' && fromMinutes === null;
  const badTo =
    byHours &&
    toTime.trim() !== '' &&
    (toMinutes === null || (fromMinutes !== null && toMinutes <= fromMinutes));
  const fromDay =
    from === 'today'
      ? today
      : from === 'yesterday'
        ? addStoreDays(today, -1)
        : fromOther === null
          ? null
          : storeDayOf(fromOther);
  const typedDays = /^\s*\d{1,2}\s*$/.test(daysText) ? Number(daysText.trim()) : null;
  const days = typedDays === null || typedDays < 1 || typedDays > LEAVE_MAX_DAYS ? null : typedDays;
  const missing =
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
  const name =
    userId === null
      ? null
      : (people.find((person) => person.id === userId)?.name ?? runtime.nameOf(userId));
  const submit = (): void => {
    if (missing !== null || userId === null || fromDay === null) return;
    void runner
      .run(() =>
        runtime.run('recordLeave', {
          userId,
          kind,
          fromDay,
          days: byHours ? 1 : (days ?? 1),
          note: note.trim() || null,
          fromMinutes,
          toMinutes,
        }),
      )
      .then((result) => {
        if (result !== undefined) onDone({ kind, name: name ?? '' });
      });
  };
  return {
    runner,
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
    dirty:
      userId !== start.userId ||
      kind !== 'izin' ||
      from !== initialStart ||
      fromOther !== initialOther ||
      daysText !== '1' ||
      byHours ||
      note !== '',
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
