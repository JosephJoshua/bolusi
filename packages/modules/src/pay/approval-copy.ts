// How pay's requests read to whoever decides them (approvals' `ApprovalDescription`). A kasbon: who
// it is for, how much, what they would owe with it, how much comes off each month, and what it is
// for. A forgotten clock: in or out, and the day and time it should have been. Leave: which kind,
// the days or hours of it, and that it stands in Absensi once approved.
import { formatDayInText, formatMoney, formatTime } from '@bolusi/i18n';

import type { ApprovalDescription } from '../approvals/copy.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { leaveLastDay, type AttendanceKind, type LeaveKind } from './attendance.js';
import { hoursText, leaveDaysText, leaveKindText } from './attendance-days.js';
import { PAY_APPROVAL_KIND } from './constants.js';
import { tpay } from './i18n.js';
import { besideClock, type ShiftClock } from './shifts.js';

/** Said when a kasbon's monthly cut leaves nothing of the salary; null when some is left. */
export function cutAboveSalary(cut: number | null, salary: number | null): string | null {
  if (cut === null || salary === null || salary <= 0 || cut < salary) return null;
  return tpay('pay.kasbon.cutAboveSalary', { salary: formatMoney(salary) });
}

export function isPayApproval(row: Pick<ApprovalRow, 'kind'>): boolean {
  return row.kind === PAY_APPROVAL_KIND.advance || isOwnDayApproval(row);
}

/** What people ask about their own days: a forgotten clock, or leave. Whose it is, it names itself. */
export function isOwnDayApproval(row: Pick<ApprovalRow, 'kind'>): boolean {
  return row.kind === PAY_APPROVAL_KIND.clockCorrection || row.kind === PAY_APPROVAL_KIND.leave;
}

/** The leave a request asks for: its kind, days and hours, in words. */
export function leaveAsked(input: Readonly<Record<string, unknown>>): {
  readonly kind: string;
  /** "24/12/2026 sampai 25/12/2026". */
  readonly dates: string;
  readonly toDay: string;
  /** "2 hari", or "10.00 sampai 12.00". */
  readonly length: string;
} {
  const fromDay = String(input['fromDay']);
  const days = Number(input['days'] ?? 1);
  const toDay = leaveLastDay({ fromDay, days });
  const from = input['fromMinutes'] as number | null | undefined;
  const to = input['toMinutes'] as number | null | undefined;
  return {
    kind: leaveKindText(input['kind'] as LeaveKind),
    dates: leaveDaysText({ fromDay, toDay }),
    toDay,
    length:
      from == null || to == null
        ? tpay('pay.leave.daysCount', { count: days })
        : hoursText({ from, to }),
  };
}

/** What a kasbon request reads beside itself where it is answered. */
export interface KasbonAsked {
  /** Where its money comes from, as a line ("Dari laci kas"): approving fails while that is short. */
  readonly from: string;
  /** What would come off pay each month with it, together with what they owe already. */
  readonly cut: number;
  /** Their salary, where the reader may see it: a cut that takes all of it is said. */
  readonly salary: number | null;
}

export function describePayApproval(
  row: ApprovalRow,
  asked: KasbonAsked | null = null,
): ApprovalDescription {
  const input = row.input;
  if (row.kind === PAY_APPROVAL_KIND.leave) {
    const leave = leaveAsked(input);
    return {
      title: tpay('pay.leave.askedTitle', {
        name: row.targetName ?? '–',
        kind: leave.kind,
        dates: leave.dates,
      }),
      amount: leave.length,
      notes: [tpay('pay.leave.approvalAfter')],
    };
  }
  if (row.kind === PAY_APPROVAL_KIND.clockCorrection) {
    const at = Number(input['at'] ?? 0);
    return {
      title: tpay(input['kind'] === 'out' ? 'pay.correction.askedOut' : 'pay.correction.askedIn', {
        name: row.targetName ?? '–',
        date: formatDayInText(at),
      }),
      // What is decided on: the time, where a request for money says how much.
      amount: formatTime(at),
      notes: [
        ...(row.subject === null ? [] : [row.subject.label]),
        tpay('pay.correction.approvalAfter'),
      ],
    };
  }
  return {
    title: tpay('pay.approval.title', { name: row.targetName ?? '–' }),
    amount: formatMoney(row.amount),
    notes: [
      // On top of what they owe already: read by whoever may decide it.
      ...(row.counted > row.amount
        ? [tpay('pay.approval.balanceAfter', { amount: formatMoney(row.counted) })]
        : []),
      tpay('pay.approval.installment', { amount: formatMoney(Number(input['installment'] ?? 0)) }),
      ...(row.counted > row.amount && asked !== null
        ? [tpay('pay.approval.cutAll', { amount: formatMoney(asked.cut) })]
        : []),
      ...(asked === null ? [] : [cutAboveSalary(asked.cut, asked.salary), asked.from]).filter(
        (note) => note !== null,
      ),
      // Asked from the kasbon form the two are the same words, which the request shows itself.
      ...(input['reason'] === row.reason
        ? []
        : [tpay('pay.approval.reason', { reason: String(input['reason'] ?? '') })]),
    ],
  };
}

/** "Sudah tercatat hari itu: Masuk 08.40.": the clocks beside the one asked for, or that there are none. */
export function clocksBeside(clocks: readonly ShiftClock[], asked: ShiftClock): string {
  const beside = besideClock(clocks, asked);
  return beside.length === 0
    ? tpay('pay.correction.besideNone')
    : tpay('pay.correction.beside', {
        clocks: beside
          .map((clock) =>
            tpay(clock.kind === 'in' ? 'pay.clock.inAt' : 'pay.clock.outAt', {
              time: formatTime(clock.at),
            }),
          )
          .join(' · '),
      });
}

/** "Pulang 23/12/2026 jam 17.05": a clock asked for or added, by its day and time. */
export function clockAsked(kind: AttendanceKind, at: number): string {
  return tpay(kind === 'in' ? 'pay.correction.inOn' : 'pay.correction.outOn', {
    date: formatDayInText(at),
    time: formatTime(at),
  });
}
