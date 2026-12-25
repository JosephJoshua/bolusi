// The live servisan behind its page on the phone and the PC: the ticket, its sync statuses and the
// approvals asked on it, what the last action did, and running an action in place. The apps only
// draw it.
import { useMemo, useState } from 'react';

import type { ApprovalRow } from '../approvals/queries.js';
import { approvalBeyondLimit } from '../approvals/copy.js';
import { holdsStep } from '../approvals/standing.js';
import { useActionRunner, useDoneNote, type EntitySyncStatuses } from '../screen-kit/index.js';

import { REPAIR_APPROVAL_KIND } from './constants.js';
import { asksReplies } from './customer-replies.js';
import { readerAbilities, type TicketAction, type ticketMoneyActions } from './flows.js';
import { stepAllowed } from './machine.js';
import type { UndoChangeInput } from './commands.js';
import { tn } from './i18n.js';
import type { TicketDetailRow } from './queries.js';
import {
  moneyRuntimeOf,
  readApprovals,
  useCustomerReplies,
  useRepairQuery,
  useRepairRuntime,
  useSendsMessages,
} from './runtime.js';
import { TICKET_DONE_KEY } from './ticket-view.js';

export interface LoadedTicket {
  readonly ticket: TicketDetailRow | undefined;
  readonly statuses: EntitySyncStatuses;
  /** The approval requests on it (a discount or a cancel asked of an owner), newest first. */
  readonly approvals: readonly ApprovalRow[];
}

export function useTicketPage(ticketId: string, cacheKey: string) {
  const runtime = useRepairRuntime();
  const can = useMemo(() => readerAbilities(runtime), [runtime]);
  // Money back to the customer and a lowered bill are the ledger's steps, over repair's port.
  const money = useMemo(() => moneyRuntimeOf(runtime, () => null), [runtime]);
  const runner = useActionRunner();
  // What the last action did, already in words, in a toast: repair's own steps, the parts steps and
  // asking an owner. A request still waiting is the servisan's own state, drawn from its approvals.
  const { note: done, say } = useDoneNote();
  // Any later step on this servisan takes Batalkan off an earlier note about it.
  const setDone = (message: string | null): void => say(message, undefined, [ticketId]);
  const [reloadNonce, setReloadNonce] = useState(0);
  const query = useRepairQuery<LoadedTicket>(
    async (rt) => {
      const page = await rt.query('getTicket', { ticketId });
      return {
        ticket: page.rows[0],
        statuses: await rt.ticketSyncStatuses([ticketId]),
        approvals: await readApprovals(rt, Date.now(), ticketId),
      };
    },
    `${cacheKey}:${ticketId}:${String(reloadNonce)}`,
  );
  const ticket = query.status === 'ready' ? query.data.ticket : undefined;
  const sendsMessages = useSendsMessages();
  const replies = useCustomerReplies(
    ticketId,
    ticket !== undefined && asksReplies(ticket, sendsMessages, can.intake),
  );
  // A typed "setuju" approves nothing: while "Konfirmasi harga" is offered, the replies say so.
  const priceWaits =
    ticket !== undefined &&
    can.quoteChange &&
    ticket.pendingProposals > 0 &&
    stepAllowed('price', ticket);

  /**
   * Says what a status or technician change did, with Batalkan to take it back for a few seconds
   * (the server allows it only while nothing else changed on the servisan since).
   */
  const changed = (message: string, change: UndoChangeInput['change']): void => {
    say(message, async () => {
      await runtime.run('undoChange', { ticketId, change });
    }, [ticketId]);
  };

  /** Runs an action that needs no step (starting again, claiming) and says what it did. */
  const runInPlace = (action: TicketAction, command: 'startWork' | 'claimTicket'): void => {
    setDone(null);
    void runner
      .run(() => runtime.run(command, { ticketId }))
      .then((result) => {
        const key = TICKET_DONE_KEY[action];
        if (result === undefined || key === undefined) return;
        changed(
          tn(key),
          command === 'claimTicket' ? 'repair.ticket_claimed' : 'repair.work_started',
        );
      });
  };

  /** The phone a check did not find is in hand after all: one check of it alone. */
  const markFound = (): void => {
    setDone(null);
    void runner
      .run(() => runtime.run('checkPhones', { found: [ticketId], missing: [], shelf: false }))
      .then((result) => {
        if (result !== undefined) setDone(tn('repair.check.foundSaved'));
      });
  };

  /** The customer waits in the store, or has left: said with Batalkan, which says it back. */
  const setWaiting = (waiting: boolean): void => {
    setDone(null);
    void runner
      .run(() => runtime.run('setCustomerWaiting', { ticketId, waiting }))
      .then((result) => {
        if (result === undefined) return;
        say(
          tn(waiting ? 'repair.done.waiting' : 'repair.done.notWaiting'),
          async () => {
            await runtime.run('setCustomerWaiting', { ticketId, waiting: !waiting });
          },
          [ticketId],
        );
      });
  };

  /** The customer wants automatic WhatsApp messages about it, or not: said with Batalkan. */
  const setMessagesAgreed = (agreed: boolean): void => {
    setDone(null);
    void runner
      .run(() => runtime.run('setMessagesAgreed', { ticketId, agreed }))
      .then((result) => {
        if (result === undefined) return;
        say(
          tn(agreed ? 'repair.done.messagesOn' : 'repair.done.messagesOff'),
          async () => {
            await runtime.run('setMessagesAgreed', { ticketId, agreed: !agreed });
          },
          [ticketId],
        );
      });
  };

  return {
    runtime,
    can,
    money,
    runner,
    query,
    ticket,
    reload: () => setReloadNonce((n) => n + 1),
    done,
    setDone,
    changed,
    runInPlace,
    markFound,
    setWaiting,
    setMessagesAgreed,
    sendsMessages,
    replies,
    priceWaits,
  };
}

/**
 * The kinds asked about a servisan that still wait, the person's own asks and others' they cannot
 * answer: the page offers those steps again only to whoever may answer them.
 */
export function waitingKinds(
  approvals: readonly ApprovalRow[],
  limitOf: (permissionId: string) => number | null,
): readonly string[] {
  return approvals.filter((row) => holdsStep(row, limitOf)).map((row) => row.kind);
}

/**
 * The one step a servisan's page leads with, filled, on the phone and the PC: the answer to a
 * request this person may give, else the next step, else the money still to change hands after
 * pickup or a loss (paid in by the customer, or given back to them).
 */
export type TicketMainStep =
  | { readonly kind: 'answer'; readonly request: ApprovalRow }
  | { readonly kind: 'action'; readonly action: TicketAction }
  | { readonly kind: 'receive' }
  | { readonly kind: 'refund' };

export function ticketMainStep(
  approvals: readonly ApprovalRow[],
  next: TicketAction | null,
  money: ReturnType<typeof ticketMoneyActions>,
  limitOf: (permissionId: string) => number | null,
): TicketMainStep | null {
  const request = approvals.find(
    (row) =>
      !row.mine &&
      row.status === 'waiting' &&
      row.canDecide &&
      approvalBeyondLimit(row, limitOf) === null,
  );
  // One that cannot be approved yet (the phone is out) waits behind the step that frees it.
  if (request !== undefined && (request.held === null || next === null)) {
    return { kind: 'answer', request };
  }
  if (next !== null) return { kind: 'action', action: next };
  if (money.receive) return { kind: 'receive' };
  return money.refund === 'due' ? { kind: 'refund' } : null;
}

/** A cancel asked of an owner and not answered yet, which both apps show. */
export function waitingCancel(approvals: readonly ApprovalRow[]): ApprovalRow | undefined {
  return approvals.find(
    (row) => row.kind === REPAIR_APPROVAL_KIND.cancel && row.status === 'waiting',
  );
}

/**
 * The next step a waiting cancel leaves: none, as it holds the work, unless that step is what the
 * answer itself waits for (the phone is still out).
 */
export function stepBesideCancel(
  asked: ApprovalRow | undefined,
  next: TicketAction | null,
): TicketAction | null {
  return asked === undefined || asked.held !== null ? next : null;
}
