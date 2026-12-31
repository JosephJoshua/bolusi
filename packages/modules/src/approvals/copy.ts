// What every client says about a request, whatever draws it: how a module describes one, the tone
// of each status, and who asked or answered it.
import type { LimitRoom } from '@bolusi/core';
import { formatMoney } from '@bolusi/i18n';
import { approvalKindKey, ta, type ApprovalsKey } from './i18n.js';
import type { ApprovalRow } from './queries.js';

/** How the owning module says what a request is about. */
export interface ApprovalDescription {
  /** What it changes, e.g. the discount line's description. */
  readonly title: string;
  /** The record's own page lists it by its title, which says more there than its kind. */
  readonly namedByTitle?: true;
  /** The amount as it reads there ("–Rp 25.000"), or null when it has none. */
  readonly amount: string | null;
  /** Anything else the approver should know first, one short sentence each. */
  readonly notes: readonly string[];
}

export type ApprovalTone = 'neutral' | 'success' | 'warning' | 'danger';

export const APPROVAL_STATUS_TONE: Readonly<Record<ApprovalRow['status'], ApprovalTone>> = {
  waiting: 'warning',
  approved: 'success',
  rejected: 'danger',
  withdrawn: 'neutral',
  closed: 'neutral',
};

export function approvalStatusLabel(status: ApprovalRow['status']): string {
  return ta(`approvals.status.${status}` as ApprovalsKey);
}

/** How the record's own page lists a request: what is asked, and its amount. */
export function approvalHeading(row: ApprovalRow, description: ApprovalDescription): string {
  return [
    description.namedByTitle === true ? description.title : ta(approvalKindKey(row.kind)),
    description.amount,
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/** Who asked and why while it waits; who answered once it is answered. */
export function approvalByLine(row: ApprovalRow): string {
  if (row.status === 'waiting' || row.status === 'closed') {
    return ta('approvals.row.askedBy', { name: row.requestedByName ?? '–', reason: row.reason });
  }
  if (row.status === 'withdrawn') return ta('approvals.row.withdrawn');
  const answered = {
    status: approvalStatusLabel(row.status),
    name: row.decidedByName ?? '–',
  };
  // The approver's note goes back to whoever asked.
  return row.note === null
    ? ta('approvals.row.answeredBy', answered)
    : ta('approvals.row.answeredNote', { ...answered, note: row.note });
}

/** `ModulePort.roomOf`: how far the person may go on a record now, null when nothing limits them. */
export type RoomOf = (permissionId: string, record: string | null) => LimitRoom | null;

/**
 * How far the caller may still go when approving this request is beyond it (a manager), else null:
 * the rules would refuse it, so only rejecting is offered.
 */
export function approvalBeyondLimit(row: ApprovalRow, roomOf: RoomOf): LimitRoom | null {
  if (!row.canDecide || row.limitedBy === null) return null;
  const room = roomOf(row.limitedBy, row.targetId);
  if (room === null) return null;
  const reach = row.countsInDay ? room : { ...room, amount: room.perRecord, byDay: false };
  return row.counted > reach.amount ? reach : null;
}

/**
 * The line that says how far someone may go: `own` with their amount for one servisan or sale, or
 * what is left of their day once that is less.
 */
export function limitLine(room: LimitRoom, own: (amount: string) => string): string {
  return room.byDay ? dayLine(room, 'approvals.limit.leftToday') : own(formatMoney(room.amount));
}

/** `limitLine` past the limit: what the person may do, and who has to approve the rest. */
export function overLimitLine(room: LimitRoom, own: (amount: string) => string): string {
  return room.byDay ? dayLine(room, 'approvals.limit.overToday') : own(formatMoney(room.amount));
}

const dayLine = (
  { amount }: LimitRoom,
  left: 'approvals.limit.leftToday' | 'approvals.limit.overToday',
): string =>
  amount === 0 ? ta('approvals.limit.goneToday') : ta(left, { amount: formatMoney(amount) });

/** Whether the caller may take it back: theirs, waiting or an approved permit not used yet. */
export function approvalWithdrawable(
  row: Pick<ApprovalRow, 'mine' | 'status' | 'openPermit'>,
): boolean {
  return row.mine && (row.status === 'waiting' || row.openPermit);
}

/** A row opens when there is something to do with it: answer it, or take it back. */
export function approvalActionable(row: ApprovalRow): boolean {
  return (row.status === 'waiting' && row.canDecide) || approvalWithdrawable(row);
}
