// Recording and removing leave ("Cuti", "Izin", "Sakit", "Libur"; owner decision 2026-12-16), the
// same on the phone and the PC: who, which kind, from which day and for how many days, and why.
// Each app only draws the form. Nothing here touches pay: a day away is only not counted missing.
import { formatDay } from '@bolusi/i18n';
import { STORE_UTC_OFFSET_MS, storeDayOf } from '@bolusi/schemas';
import { useState } from 'react';

import { useActionRunner } from '../screen-kit/index.js';
import { paperDate } from '../screen-kit/paper-dates.js';
import { parseDay } from '../purchasing/bills/bill-form.js';

import {
  LEAVE_KINDS,
  LEAVE_MAX_DAYS,
  addStoreDays,
  leaveLastDay,
  type LeaveKind,
} from './attendance.js';
import type { LeaveRow } from './attendance-queries.js';
import { MAX_PAY_NOTE } from './constants.js';
import { usePayRuntime, type PayPerson } from './runtime.js';

export { LEAVE_KINDS, LEAVE_MAX_DAYS, MAX_PAY_NOTE as MAX_LEAVE_NOTE };

/** Where leave starts: today, yesterday (a sick day told the morning after), or a typed day. */
export type LeaveStart = 'today' | 'yesterday' | 'other';
export const LEAVE_STARTS: readonly LeaveStart[] = ['today', 'yesterday', 'other'];

/** A store day's moment, its noon on the store's clock. */
function dayAt(day: string): number {
  return Date.parse(`${day}T12:00:00Z`) - STORE_UTC_OFFSET_MS;
}

/** "14/12/2026" for a store day, as the date field takes it. */
function dayText(day: string): string {
  return paperDate(dayAt(day));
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
  const initialText = start.day === null || initialStart !== 'other' ? '' : dayText(start.day);
  const [userId, setUserId] = useState<string | null>(start.userId);
  const [kind, setKind] = useState<LeaveKind>('izin');
  const [from, setFrom] = useState<LeaveStart>(initialStart);
  const [fromText, setFromText] = useState(initialText);
  const [daysText, setDaysText] = useState('1');
  const [note, setNote] = useState('');
  const typed = from === 'other' ? parseDay(fromText) : null;
  const fromDay =
    from === 'today'
      ? today
      : from === 'yesterday'
        ? addStoreDays(today, -1)
        : typed === null
          ? null
          : storeDayOf(typed);
  const typedDays = /^\s*\d{1,2}\s*$/.test(daysText) ? Number(daysText.trim()) : null;
  const days = typedDays === null || typedDays < 1 || typedDays > LEAVE_MAX_DAYS ? null : typedDays;
  const missing =
    userId === null
      ? ('pay.leave.missingPerson' as const)
      : fromDay === null
        ? ('pay.leave.badDate' as const)
        : days === null
          ? ('pay.leave.badDays' as const)
          : null;
  const name =
    userId === null
      ? null
      : (people.find((person) => person.id === userId)?.name ?? runtime.nameOf(userId));
  const submit = (): void => {
    if (userId === null || fromDay === null || days === null) return;
    void runner
      .run(() =>
        runtime.run('recordLeave', { userId, kind, fromDay, days, note: note.trim() || null }),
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
    fromText,
    setFromText,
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
      fromText !== initialText ||
      daysText !== '1' ||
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
