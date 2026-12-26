// The answer to a request, told to whoever asked for it wherever they are in the app, with a press
// that opens what it was about: a customer waits at the counter for it.
import { useEffect, useRef } from 'react';

import { APPROVAL_PERMISSION, type ApprovalRow } from '../approvals/index.js';
import { PAY_EMPLOYEE_ENTITY } from '../pay/constants.js';
import { SALES_APPROVAL_KIND, SALES_DOCUMENT_KIND, SALES_SALE_ENTITY } from '../sales/constants.js';
import { useLiveQuery, useToast, type LiveSource } from '../screen-kit/index.js';
import { opensRecord, PERSON_RECORD_KIND, type RecordOpener } from '../screen-kit/record-opener.js';
import { describeRepairApproval } from './approval-copy.js';
import { REPAIR_TICKET_ENTITY } from './constants.js';
import { tn } from './i18n.js';
import { REPAIR_DOCUMENT_KIND } from './money-document.js';
import type { RepairRuntime } from './runtime.js';

/**
 * Requests seen waiting for an answer since the app started. Kept past signing out, so on a shared
 * PC an answer that came while a colleague was signed in is told when the asker is back.
 */
const waiting = new Set<string>();

/**
 * Those of the person's own `requests` that were answered since they were last seen waiting. An
 * approval taken back before it was told (a cancelled servisan opened again) is not told as one.
 */
export function newlyAnswered(
  requests: readonly ApprovalRow[],
  seen: Set<string>,
): readonly ApprovalRow[] {
  const answered: ApprovalRow[] = [];
  for (const row of requests) {
    if (row.status === 'waiting') seen.add(row.id);
    else if (
      seen.delete(row.id) &&
      row.subject?.undone !== true &&
      (row.status === 'approved' || row.status === 'rejected')
    ) {
      answered.push(row);
    }
  }
  return answered;
}

/** The record a request is about, as the apps open it; null where it has none yet. */
export function answeredRecord(
  row: ApprovalRow,
): { readonly kind: string; readonly id: string } | null {
  // A discount is asked before its sale is recorded: the cart it is for is still on Jual.
  if (row.kind === SALES_APPROVAL_KIND.discount) return null;
  const kinds: Readonly<Record<string, string>> = {
    [REPAIR_TICKET_ENTITY]: REPAIR_DOCUMENT_KIND,
    [SALES_SALE_ENTITY]: SALES_DOCUMENT_KIND,
    [PAY_EMPLOYEE_ENTITY]: PERSON_RECORD_KIND,
  };
  return { kind: kinds[row.targetType] ?? row.targetType, id: row.targetId };
}

/** "Disetujui: Potongan tagihan Rp 50.000", over "Andi · K7Q-0001" and what the approver wrote. */
export function answerWords(
  row: ApprovalRow,
  ticketNumber: string | null,
): { readonly message: string; readonly detail: string } {
  const { title, amount } = describeRepairApproval(row);
  const what = amount === null || title.includes(amount) ? title : `${title} ${amount}`;
  const who = [row.decidedByName, ticketNumber].filter((part) => part !== null).join(' · ');
  return {
    message: tn(
      row.status === 'approved' ? 'repair.answered.approved' : 'repair.answered.rejected',
      {
        what,
      },
    ),
    // What they wrote starts a line of its own.
    detail: row.note === null || row.note === '' ? who : `${who}\n“${row.note}”`,
  };
}

/** How long a tap waits for its request to come in: a phone's first sync after opening the app. */
const TAP_KEPT_MS = 60_000;

/** A tapped notification of an answer; a new object for each tap. */
export interface AnswerTap {
  readonly requestId: string;
}

export interface AnsweredRequestsProps {
  readonly runtime: RepairRuntime;
  /** Who is signed in. As people switch, the runtime answers for the next one first. */
  readonly userId: string;
  readonly opener: RecordOpener;
  /** A tapped notification's request: its record opens and its answer shows. */
  readonly tapped?: AnswerTap | null | undefined;
  readonly onTapped?: (() => void) | undefined;
  /** An answer was just told: the PC has Windows say so when its window is behind another. */
  readonly onTold?: ((requestId: string) => void) | undefined;
}

/** Tells the person here of each answer to a request of theirs. Draws nothing itself. */
export function AnsweredRequests({
  runtime,
  userId,
  opener,
  tapped = null,
  onTapped,
  onTold,
}: AnsweredRequestsProps): null {
  const state = useLiveQuery<LiveSource, readonly ApprovalRow[]>(
    runtime,
    async () =>
      runtime.approvals.hasPermission(APPROVAL_PERMISSION.use)
        ? (await runtime.approvals.query('approvalRequests', { mine: true })).rows
        : [],
    'answeredRequests',
  );
  const toast = useToast();
  const mine = state.status === 'ready' ? state.data : null;

  const opens = (row: ApprovalRow): (() => void) | undefined => {
    const record = answeredRecord(row);
    if (record === null || !opensRecord(record.kind, record.id, opener)) return undefined;
    return () => void open(record);
  };
  const open = async (record: { readonly kind: string; readonly id: string }): Promise<void> => {
    // Riwayat opens on the sale's own day.
    const { sales } = runtime;
    const sale =
      record.kind === SALES_DOCUMENT_KIND && sales !== undefined
        ? await sales.query('sale', { saleId: record.id }).then(
            (page) => page.rows[0] ?? null,
            () => null,
          )
        : null;
    if (record.kind === SALES_DOCUMENT_KIND && sale === null) return;
    latest.current.opener.open({ ...record, at: sale?.soldAt ?? 0 });
  };
  const tell = async (answered: readonly ApprovalRow[]): Promise<void> => {
    const [row] = answered;
    if (row === undefined) return;
    if (answered.length > 1) {
      toast?.({ message: tn('repair.answered.several', { count: answered.length }), news: {} });
      return;
    }
    const numbers =
      row.targetType === REPAIR_TICKET_ENTITY || row.targetType === REPAIR_DOCUMENT_KIND
        ? await runtime.query('listTickets', { filter: { ids: [row.targetId] }, limit: 1 }).then(
            (page) => page.rows.map((ticket) => ticket.ticketNumber),
            () => [],
          )
        : [];
    const { message, detail } = answerWords(row, numbers[0] ?? null);
    toast?.({
      message,
      tone: row.status === 'approved' ? 'success' : 'danger',
      news: { detail, open: opens(row) },
    });
  };
  const latest = useRef({ opener, opens, tell, onTapped, onTold });
  latest.current = { opener, opens, tell, onTapped, onTold };

  useEffect(() => {
    if (mine === null) return;
    const rows = mine.filter((row) => row.requestedBy === userId);
    const now = latest.current;
    const opened = tapped === null ? undefined : rows.find((row) => row.id === tapped.requestId);
    const answered = newlyAnswered(rows, waiting).filter((row) => row !== opened);
    // A tap whose request has not come in here yet is kept until it does.
    if (opened !== undefined) {
      now.onTapped?.();
      now.opens(opened)?.();
      // One whose answer has not come in yet is told as it does, and one undone since is not.
      if (opened.status !== 'waiting' && opened.subject?.undone !== true) void now.tell([opened]);
    }
    void now.tell(answered);
    const [newest] = answered;
    if (newest !== undefined) now.onTold?.(newest.id);
  }, [mine, tapped, userId]);

  // One that never comes in is let go of, rather than opening long after the tap.
  useEffect(() => {
    if (tapped === null) return;
    const timer = setTimeout(() => latest.current.onTapped?.(), TAP_KEPT_MS);
    return () => clearTimeout(timer);
  }, [tapped]);
  return null;
}
