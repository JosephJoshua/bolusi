// A forgotten clock in or out, the same on the phone and the PC (owner decision 2026-12-24): whoever
// forgot it asks from Absen, with the day, the time and why, and whoever keeps Absensi approves.
// They may also add one for a colleague themselves, from that person's day. Each app only draws it.
import { formatTime } from '@bolusi/i18n';
import { STORE_UTC_OFFSET_MS, addStoreDays, storeDayOf } from '@bolusi/schemas';
import { useState } from 'react';

import { approvalByLine } from '../approvals/copy.js';
import { useWithdrawRequest } from '../approvals/decide.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { useActionRunner } from '../screen-kit/index.js';

import { clockAsked } from './approval-copy.js';
import { correctableAt, parseStartTime, type AttendanceKind } from './attendance.js';
import type { ClockRow } from './attendance-queries.js';
import { MAX_PAY_NOTE, PAY_APPROVAL_KIND } from './constants.js';
import { setsAttendance } from './access.js';
import { tpay } from './i18n.js';
import { usePayQuery, usePayRuntime } from './runtime.js';

export { MAX_PAY_NOTE as MAX_CORRECTION_NOTE };

const DAY_MS = 86_400_000;

/** Which day the clock belongs to. */
export type CorrectionDay = 'today' | 'yesterday' | 'other';
export const CORRECTION_DAYS: readonly CorrectionDay[] = ['today', 'yesterday', 'other'];

/** What the form opens with: whose clock, and the day and clock where they are known. */
export interface CorrectionStart {
  readonly userId: string;
  readonly name: string;
  readonly kind: AttendanceKind;
  /** A store day (`2026-12-23`); null: today, theirs to change. */
  readonly day: string | null;
  /** When they came in on that day, which going home comes after; null when not known. */
  readonly inAt: number | null;
}

function dayAt(day: string): number {
  return Date.parse(`${day}T12:00:00Z`) - STORE_UTC_OFFSET_MS;
}

/** Asks for one's own clock, or adds a colleague's. `onDone` gets what happened, in words. */
export function useCorrectionForm(
  start: CorrectionStart,
  now: () => number,
  onDone: (notice: string) => void,
) {
  const runtime = usePayRuntime();
  const runner = useActionRunner();
  const own = start.userId === runtime.userId;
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
  const minutes = parseStartTime(time);
  const at =
    day === null || minutes === null
      ? null
      : Date.parse(`${day}T00:00:00Z`) - STORE_UTC_OFFSET_MS + minutes * 60_000;
  const problem =
    day === null
      ? tpay('pay.correction.badDate')
      : minutes === null || at === null
        ? tpay(time.trim() === '' ? 'pay.correction.missingTime' : 'pay.correction.badTime')
        : at > now()
          ? tpay('pay.correction.ahead')
          : !correctableAt(at, now())
            ? tpay('pay.correction.tooOld')
            : kind === 'out' &&
                start.inAt !== null &&
                storeDayOf(start.inAt) === day &&
                at <= start.inAt
              ? tpay('pay.correction.beforeIn', { time: formatTime(start.inAt) })
              : note.trim() === ''
                ? tpay('pay.correction.missingNote')
                : null;
  const submit = (): void => {
    if (problem !== null || at === null) return;
    const reason = note.trim();
    const input = { userId: start.userId, kind, at, note: reason };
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
        return tpay('pay.correction.done', { name: start.name });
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
      : tpay('pay.correction.titleFor', { name: start.name }),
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
    problem,
    dirty: kind !== start.kind || on !== initialDay || time.trim() !== '' || note.trim() !== '',
    submit,
  };
}

/** One ask of the reader's own, as Absen lists it. */
export interface OwnCorrection {
  readonly id: string;
  /** "Pulang 23/12/2026, jam 17.05". */
  readonly title: string;
  /** Where it stands, or who answered and what they wrote. */
  readonly standing: string;
  readonly waiting: boolean;
}

/** How long an answered ask still shows on Absen. */
const SHOWN_MS = 7 * DAY_MS;

/**
 * What Absen knows of the reader's forgotten clocks: a last day left open, which it asks about until
 * they answered it, and their asks of the last week. Nothing for whoever sets the attendance rules:
 * they run payroll, not a shift.
 */
export function useOwnCorrections(now: () => number) {
  const runtime = usePayRuntime();
  const at = now();
  const offered = !setsAttendance(runtime);
  const read = usePayQuery(
    async (rt) => {
      if (!offered) return { unclosed: null, asks: [] };
      const [unclosed, mine] = await Promise.all([
        rt.query('unclosedDay', { at }),
        rt.approvals.query('approvalRequests', { mine: true, now: at }),
      ]);
      return {
        unclosed: unclosed.rows[0] ?? null,
        asks: mine.rows.filter(
          (row) =>
            row.kind === PAY_APPROVAL_KIND.clockCorrection &&
            row.status !== 'withdrawn' &&
            row.status !== 'closed',
        ),
      };
    },
    `pay.ownCorrections.${storeDayOf(at)}`,
  );
  const withdraw = useWithdrawRequest(runtime.approvals, PAY_APPROVAL_KIND.clockCorrection);
  const asks = read.status === 'ready' ? read.data.asks : [];
  const unclosed = read.status === 'ready' ? read.data.unclosed : null;
  const answered = asks.some(
    (row) =>
      row.input['kind'] === 'out' &&
      unclosed !== null &&
      storeDayOf(Number(row.input['at'])) === storeDayOf(unclosed.inAt),
  );
  return {
    offered,
    /** When they came in on the day they never clocked out of; null once asked about. */
    unclosed: unclosed === null || answered ? null : unclosed,
    asks: asks.filter((row) => row.requestedAt > at - SHOWN_MS).map(ownCorrection),
    withdraw,
    startWith: (from: { readonly inAt: number } | null): CorrectionStart => ({
      userId: runtime.userId,
      name: runtime.nameOf(runtime.userId) ?? '',
      kind: from === null ? 'in' : 'out',
      day: from === null ? null : storeDayOf(from.inAt),
      inAt: from?.inAt ?? null,
    }),
  };
}

function ownCorrection(row: ApprovalRow): OwnCorrection {
  return {
    id: row.id,
    title: clockAsked(row.input['kind'] === 'out' ? 'out' : 'in', Number(row.input['at'])),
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
