// A forgotten clock in or out, the same on the phone and the PC (owner decision 2026-12-24): whoever
// forgot it asks from Absen, with the day, the time and why, and whoever keeps Absensi approves.
// They may also add one for a colleague themselves, from that person's day or from Absensi for
// anyone. Each app only draws it.
import { formatTime } from '@bolusi/i18n';
import { STORE_UTC_OFFSET_MS, addStoreDays, storeDayBounds, storeDayOf } from '@bolusi/schemas';
import { useState } from 'react';

import { approvalByLine } from '../approvals/copy.js';
import { useWithdrawRequest } from '../approvals/decide.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { useActionRunner } from '../screen-kit/index.js';

import { clockAsked, isOwnDayApproval, leaveAsked } from './approval-copy.js';
import { correctableAt, parseStartTime, type AttendanceKind } from './attendance.js';
import type { ClockRow } from './attendance-queries.js';
import { MAX_PAY_NOTE, PAY_APPROVAL_KIND } from './constants.js';
import { setsAttendance } from './access.js';
import { tpay } from './i18n.js';
import type { LeaveStartWith } from './leave-form.js';
import { usePayQuery, usePayRuntime, type PayPerson } from './runtime.js';
import { clockMoment, clockProblem, closesShift, shiftRunning } from './shifts.js';

export { MAX_PAY_NOTE as MAX_CORRECTION_NOTE };

const DAY_MS = 86_400_000;

/** Which day the clock belongs to. */
export type CorrectionDay = 'today' | 'yesterday' | 'other';
export const CORRECTION_DAYS: readonly CorrectionDay[] = ['today', 'yesterday', 'other'];

/** What the form opens with: whose clock, and the day and clock where they are known. */
export interface CorrectionStart {
  /** Null: picked on the form, for someone without a row that day. */
  readonly userId: string | null;
  readonly name: string;
  readonly kind: AttendanceKind;
  /** A store day (`2026-12-23`); null: today, theirs to change. */
  readonly day: string | null;
}

/** The form opened for anyone, their name still to be picked. */
export const CORRECTION_FOR_ANYONE: CorrectionStart = {
  userId: null,
  name: '',
  kind: 'in',
  day: null,
};

function dayAt(day: string): number {
  return Date.parse(`${day}T12:00:00Z`) - STORE_UTC_OFFSET_MS;
}

/** A part of the form that can still be missing or wrong. */
export type CorrectionPart = 'person' | 'day' | 'time' | 'note';

/** Asks for one's own clock, or adds a colleague's. `onDone` gets what happened, in words. */
export function useCorrectionForm(
  start: CorrectionStart,
  now: () => number,
  onDone: (notice: string) => void,
  /** Whom a form opened for anyone may pick. */
  people: readonly PayPerson[] = [],
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const [userId, setUserId] = useState<string | null>(start.userId);
  const own = userId === runtime.userId;
  const picked =
    userId === null || start.userId !== null
      ? null
      : (people.find((person) => person.id === userId)?.name ?? runtime.nameOf(userId));
  const name = start.userId !== null ? start.name : (picked ?? '');
  const today = storeDayOf(now());
  const initialDay: CorrectionDay =
    start.day === null || start.day === today
      ? 'today'
      : start.day === addStoreDays(today, -1)
        ? 'yesterday'
        : 'other';
  const [kind, setKind] = useState<AttendanceKind>(start.kind);
  const [on, setOn] = useState<CorrectionDay>(initialDay);
  const [other, setOther] = useState<number | null>(
    start.day === null || initialDay !== 'other' ? null : dayAt(start.day),
  );
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const day =
    on === 'today'
      ? today
      : on === 'yesterday'
        ? addStoreDays(today, -1)
        : other === null
          ? null
          : storeDayOf(other);
  // Their clocks around that day, which the added one has to fit; the op's rule reads the same.
  const clocksRead = usePayQuery(
    async (rt) =>
      day === null || userId === null
        ? []
        : (await rt.query('personClocks', { userId, at: dayAt(day) })).rows,
    `pay.correctionDay.${String(userId)}.${String(day)}`,
  );
  const clocks = clocksRead.status === 'ready' ? clocksRead.data : [];
  const minutes = parseStartTime(time);
  const at =
    day === null || minutes === null
      ? null
      : clockMoment(storeDayBounds(dayAt(day)).start, minutes, kind, clocks, now());
  const misfit = at === null ? null : clockProblem(clocks, { kind, at });
  const firstIn =
    kind === 'in' || at === null
      ? undefined
      : clocks.find((clock) => clock.kind === 'in' && storeDayOf(clock.at) === storeDayOf(at));
  const blocked = ((): { readonly asks: CorrectionPart; readonly says: string } | null => {
    if (userId === null) return { asks: 'person', says: tpay('pay.leave.missingPerson') };
    if (day === null) return { asks: 'day', says: tpay('pay.correction.badDate') };
    if (minutes === null || at === null) {
      const key = time.trim() === '' ? 'pay.correction.missingTime' : 'pay.correction.badTime';
      return { asks: 'time', says: tpay(key) };
    }
    if (at > now()) return { asks: 'time', says: tpay('pay.correction.ahead') };
    if (!correctableAt(at, now())) return { asks: 'day', says: tpay('pay.correction.tooOld') };
    if (misfit === 'clockBeforeIn' && firstIn !== undefined) {
      const before = formatTime(firstIn.at);
      return { asks: 'time', says: tpay('pay.correction.beforeIn', { time: before }) };
    }
    if (misfit !== null) return { asks: 'time', says: tpay(`pay.refusal.${misfit}`) };
    if (note.trim() === '') return { asks: 'note', says: tpay('pay.correction.missingNote') };
    return null;
  })();
  const submit = (): void => {
    if (blocked !== null || at === null || userId === null) return;
    const reason = note.trim();
    const input = { userId, kind, at, note: reason };
    void runner
      .run(async () => {
        if (own) {
          await runtime.approvals.run('requestApproval', {
            kind: PAY_APPROVAL_KIND.clockCorrection,
            input,
            reason,
          });
          return tpay('pay.correction.asked');
        }
        await runtime.run('correctClock', input);
        return tpay('pay.correction.done', { name });
      })
      .then((notice) => {
        if (notice !== undefined) onDone(notice);
      });
  };
  return {
    runner,
    /** Their own: sent to whoever keeps Absensi. A colleague's: added at once. */
    own,
    title: own
      ? tpay('pay.correction.title')
      : start.userId === null
        ? tpay('pay.correction.add')
        : tpay('pay.correction.titleFor', { name }),
    /** The people to pick from, for a form opened for anyone; null when whose clock is known. */
    people: start.userId === null ? people : null,
    userId,
    setUserId,
    pickedName: picked,
    submitLabel: tpay(own ? 'pay.correction.ask' : 'pay.correction.save'),
    kind,
    setKind,
    on,
    setOn,
    other,
    setOther,
    /** The earliest day a clock may still be added for, and today. */
    from: now() - 61 * DAY_MS,
    to: now(),
    time,
    setTime,
    note,
    setNote,
    problem: blocked?.says ?? null,
    /** The part of the form that line is about. */
    asks: blocked?.asks ?? null,
    dirty:
      userId !== start.userId ||
      kind !== start.kind ||
      on !== initialDay ||
      time.trim() !== '' ||
      note.trim() !== '',
    submit,
  };
}

/** One ask of the reader's own, a forgotten clock or leave, as Absen lists it. */
export interface OwnAsk {
  readonly id: string;
  readonly kind: string;
  /** "Pulang 23/12/2026, jam 17.05", "Izin 1 hari · 24/12/2026". */
  readonly title: string;
  /** Where it stands, or who answered and what they wrote. */
  readonly standing: string;
  readonly waiting: boolean;
}

/** How long an ask still shows on Absen; one for leave stays until the leave is over. */
const SHOWN_MS = 7 * DAY_MS;

/**
 * What Absen knows of the reader's own days: the days of the last week left open, asked about
 * oldest first until they are closed or an ask for it waits, and what they asked for lately, leave among it. Nothing for whoever sets the attendance rules:
 * they run payroll, not a shift.
 */
export function useOwnAsks(now: () => number) {
  const runtime = usePayRuntime();
  const at = now();
  const offered = !setsAttendance(runtime);
  const read = usePayQuery(
    async (rt) => {
      if (!offered) return { unclosed: [], asks: [] };
      const [unclosed, mine] = await Promise.all([
        rt.query('unclosedDay', { at }),
        rt.approvals.query('approvalRequests', { mine: true, now: at }),
      ]);
      return {
        unclosed: unclosed.rows,
        asks: mine.rows.filter(
          (row) => isOwnDayApproval(row) && row.status !== 'withdrawn' && row.status !== 'closed',
        ),
      };
    },
    `pay.ownAsks.${storeDayOf(at)}`,
  );
  const withdraw = useWithdrawRequest(runtime.approvals, PAY_APPROVAL_KIND.clockCorrection);
  const asks = read.status === 'ready' ? read.data.asks : [];
  const unclosed = read.status === 'ready' ? read.data.unclosed : [];
  // A refused ask leaves the day open, so it is asked about again.
  const asked = (inAt: number): boolean =>
    asks.some(
      (row) =>
        row.kind === PAY_APPROVAL_KIND.clockCorrection &&
        row.status === 'waiting' &&
        row.input['kind'] === 'out' &&
        closesShift(inAt, Number(row.input['at'])),
    );
  return {
    offered,
    /** When they came in on the oldest day they never clocked out of; null once all are asked for. */
    unclosed: unclosed.find(({ inAt }) => !asked(inAt)) ?? null,
    asks: asks.filter((row) => row.requestedAt > at - SHOWN_MS || ahead(row, at)).map(ownAsk),
    withdraw,
    /** The form that asks for their own leave, from today. */
    startLeave: (): LeaveStartWith => ({ userId: runtime.userId, day: null }),
    startWith: (from: { readonly inAt: number } | null): CorrectionStart => ({
      userId: runtime.userId,
      name: runtime.nameOf(runtime.userId) ?? '',
      kind: from === null ? 'in' : 'out',
      day: from === null ? null : storeDayOf(from.inAt),
    }),
  };
}

/**
 * When the reader says they came in on the shift running at `at`, while that ask waits: the next
 * clock is going home, and nobody is late by a clock made after it. Null without such an ask.
 */
export function useAskedIn(at: number): {
  readonly inAt: number | null;
  readonly loading: boolean;
} {
  const offered = !setsAttendance(usePayRuntime());
  const read = usePayQuery(
    async (rt) =>
      offered ? (await rt.approvals.query('approvalRequests', { mine: true })).rows : [],
    'pay.askedIn',
  );
  const times =
    read.status === 'ready'
      ? read.data
          .filter(
            (row) =>
              row.kind === PAY_APPROVAL_KIND.clockCorrection &&
              row.status === 'waiting' &&
              row.input['kind'] === 'in',
          )
          .map((row) => Number(row.input['at']))
          .filter((inAt) => shiftRunning({ kind: 'in', at: inAt }, at))
      : [];
  return {
    inAt: times.length === 0 ? null : Math.min(...times),
    loading: read.status === 'loading',
  };
}

/** Leave asked for that is not over yet. */
function ahead(row: ApprovalRow, at: number): boolean {
  return row.kind === PAY_APPROVAL_KIND.leave && leaveAsked(row.input).toDay >= storeDayOf(at);
}

function askedText(row: ApprovalRow): string {
  if (row.kind === PAY_APPROVAL_KIND.leave) {
    const leave = leaveAsked(row.input);
    return `${leave.kind} ${leave.length} · ${leave.dates}`;
  }
  return clockAsked(row.input['kind'] === 'out' ? 'out' : 'in', Number(row.input['at']));
}

function ownAsk(row: ApprovalRow): OwnAsk {
  return {
    id: row.id,
    kind: row.kind,
    title: askedText(row),
    standing: row.status === 'waiting' ? tpay('pay.correction.waiting') : approvalByLine(row),
    waiting: row.status === 'waiting',
  };
}

/** An added clock taken away again; `onDone` once it is. */
export function useCorrectionRemove(onDone: () => void) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  return {
    runner,
    remove: (clock: ClockRow): void =>
      void runner
        .run(() => runtime.run('voidClockCorrection', { id: clock.id }))
        .then((result) => {
          if (result !== undefined) onDone();
        }),
  };
}
