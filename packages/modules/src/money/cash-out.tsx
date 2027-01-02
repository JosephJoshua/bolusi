// A store cost above what one person may spend in a day, the same on the phone and the PC. Whoever is
// not a store owner asks first; once the owner approves, the asker records exactly that cost from
// Kas, under the id the owner approved (rules.ts `requireCashOutAllowed`). The screens ask exactly
// when saving would be refused, by the same limit the rule reads.
import { formatDayTime, formatMoney, formatTime, keepNumbersWhole } from '@bolusi/i18n';
import { storeDayOf, type MediaRef } from '@bolusi/schemas';
import { useMemo, useState } from 'react';

import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import { useWithdrawRequest } from '../approvals/decide.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { useActionRunner } from '../screen-kit/index.js';

import { CASH_ACCOUNT, isCashOut, MONEY_APPROVAL_KIND, MONEY_PERMISSION } from './constants.js';
import { zCostMonths, type CostMonths } from './cost-months.js';
import type { CashEntryKind, CashMoveKind } from './constants.js';
import { tm, type MoneyKey } from './i18n.js';
import { CASH_MOVE_LABEL } from './kas.js';
import type { CostDay } from './queries.js';
import { useMoneyQuery, useMoneyRuntime, type MoneyRuntime } from './runtime.js';

/** Whether this cash-out goes to a store owner first, and the store's limit that decides it. */
export interface CashOutAsk {
  readonly asking: boolean;
  /** Asking is open to this person (they use approvals). */
  readonly mayAsk: boolean;
  readonly limit: number | null;
  /** What this person already spent today. */
  readonly today: number;
}

/**
 * What the limit holds: store costs, and the owner's money out of a bank account. Drawer cash for the
 * owner is confirmed by them afterwards instead.
 */
export function hasDayLimit(move: {
  readonly kind: CashEntryKind;
  readonly throughBank: boolean;
}): boolean {
  return move.kind === 'expense' || (move.kind === 'withdrawal' && move.throughBank);
}

/**
 * A store owner takes any amount (proven by their approval PIN); everyone else spends up to the
 * store's limit for the day, with what they already spent (`day`, null while it is read).
 */
export function cashOutAsk(
  runtime: Pick<MoneyRuntime, 'hasPermission'> & {
    readonly approvals: Pick<MoneyRuntime['approvals'], 'hasPermission'>;
  },
  move: {
    readonly kind: CashEntryKind;
    readonly amount: number | null;
    /** Out of a bank account, not a drawer. */
    readonly throughBank: boolean;
  },
  day: CostDay | null,
): CashOutAsk {
  if (!hasDayLimit(move) || day === null)
    return { asking: false, mayAsk: false, limit: null, today: 0 };
  const owner = runtime.hasPermission(MONEY_PERMISSION.manageAccounts);
  return {
    asking: !owner && move.amount !== null && day.total + move.amount > day.limit,
    mayAsk: runtime.approvals.hasPermission(APPROVAL_PERMISSION.use),
    limit: day.limit,
    today: day.total,
  };
}

/** What still stops a cash move, or that it goes to a store owner: one line under its button. */
export function cashMoveHint(move: {
  readonly kind: CashEntryKind;
  readonly amount: number | null;
  readonly missing: MoneyKey | null;
  readonly missingValues?: { readonly amount: string } | undefined;
  readonly ask: CashOutAsk;
  readonly blocked: boolean;
  /** Out of a bank account with a charge: what leaves it in all. */
  readonly leaves: string | null;
}): string | undefined {
  if (move.missing !== null) return tm(move.missing, move.missingValues);
  if (!move.ask.asking) return move.leaves ?? undefined;
  // The day's running total with this one, against the store's limit.
  return tm(move.blocked ? 'money.move.askBlocked' : 'money.move.askHint', {
    total: formatMoney(move.ask.today + (move.amount ?? 0)),
    amount: formatMoney(move.ask.limit ?? 0),
  });
}

/** What a cash-out request asks for, as its approval names it. */
export interface CashOutRequest {
  readonly id: string;
  readonly entryId: string;
  readonly kind: CashMoveKind;
  readonly amount: number;
  readonly reason: string;
  readonly drawer: string;
  /** A deposit's bank account; null for any other kind. */
  readonly account: string | null;
  readonly category: string | null;
  /** The month of a monthly cost ("Biaya rutin") it pays; null for none. */
  readonly recurring: { readonly id: string; readonly month: string } | null;
  /** The outside technician's repair it pays; null for none. */
  readonly outsideJob: string | null;
  /** The technician who takes the cash for repair supplies; null for anything else. */
  readonly takenBy: string | null;
  /** The months it pays for, when several. */
  readonly months: CostMonths | null;
  readonly status: ApprovalRow['status'];
  readonly decidedByName: string | null;
  readonly requestedAt: number;
  /** Asked from a cost Tanya AI filled in. */
  readonly aiDrafted: boolean;
}

/** The month of a monthly cost an asked store cost pays, as asked; null when none. */
function recurringOf(value: unknown): { readonly id: string; readonly month: string } | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, month } = value as { id?: unknown; month?: unknown };
  return typeof id === 'string' && typeof month === 'string' ? { id, month } : null;
}

export function requestOf(row: ApprovalRow): CashOutRequest | null {
  const input = row.input as {
    entryId?: unknown;
    kind?: unknown;
    amount?: unknown;
    reason?: unknown;
    drawer?: unknown;
    account?: unknown;
    category?: unknown;
    recurring?: unknown;
    outsideJob?: unknown;
    takenBy?: unknown;
    months?: unknown;
  };
  if (
    typeof input.entryId !== 'string' ||
    typeof input.kind !== 'string' ||
    !isCashOut(input.kind) ||
    typeof input.amount !== 'number' ||
    typeof input.reason !== 'string'
  ) {
    return null;
  }
  return {
    id: row.id,
    entryId: input.entryId,
    kind: input.kind as CashMoveKind,
    amount: input.amount,
    reason: input.reason,
    drawer: typeof input.drawer === 'string' ? input.drawer : CASH_ACCOUNT,
    account: typeof input.account === 'string' ? input.account : null,
    category: typeof input.category === 'string' ? input.category : null,
    recurring: recurringOf(input.recurring),
    outsideJob: typeof input.outsideJob === 'string' ? input.outsideJob : null,
    takenBy: typeof input.takenBy === 'string' ? input.takenBy : null,
    months: zCostMonths.safeParse(input.months).data ?? null,
    status: row.status,
    decidedByName: row.decidedByName,
    requestedAt: row.requestedAt,
    aiDrafted: row.aiDrafted,
  };
}

/**
 * This person's cash-out requests still to act on: the approved ones not yet recorded, and the
 * ones waiting for the owner. Turned-down ones are told on the board with the other money asks.
 */
export function useOpenCashOuts(): {
  readonly approved: readonly CashOutRequest[];
  readonly waiting: readonly CashOutRequest[];
} {
  const runtime = useMoneyRuntime();
  const mayAsk = runtime.approvals.hasPermission(APPROVAL_PERMISSION.use);
  const read = useMoneyQuery(
    async (rt) => {
      if (!mayAsk) return [];
      const mine = await rt.approvals.query('approvalRequests', { mine: true });
      return (
        mine.rows
          .filter((row) => row.kind === MONEY_APPROVAL_KIND.cashOut)
          // An approved one is done once recorded under its id.
          .filter((row) => row.status === 'waiting' || row.openPermit)
          .map(requestOf)
          .filter((row): row is CashOutRequest => row !== null)
      );
    },
    `cashOuts:${String(mayAsk)}`,
  );
  const rows = read.status === 'ready' ? read.data : [];
  return useMemo(
    () => ({
      approved: rows.filter((row) => row.status === 'approved'),
      waiting: rows.filter((row) => row.status === 'waiting'),
    }),
    [rows],
  );
}

/** The approval request a cash-out above the limit asks for: the record it will be. */
export function cashOutRequest(
  runtime: Pick<MoneyRuntime, 'newId'>,
  move: {
    readonly kind: CashMoveKind;
    readonly amount: number;
    readonly reason: string;
    readonly drawer: string;
    readonly account: string | null;
    readonly category: string | null;
    readonly recurring: { readonly id: string; readonly month: string } | null;
    readonly outsideJob: string | null;
    readonly takenBy: string | null;
    readonly months: CostMonths | null;
    /** The id it is recorded under once approved; a new one when absent. */
    readonly entryId?: string | undefined;
  },
) {
  return {
    kind: MONEY_APPROVAL_KIND.cashOut,
    input: {
      entryId: move.entryId ?? runtime.newId(),
      kind: move.kind,
      amount: move.amount,
      reason: move.reason,
      drawer: move.drawer,
      account: move.account,
      category: move.category,
      ...(move.recurring === null ? {} : { recurring: move.recurring }),
      ...(move.outsideJob === null ? {} : { outsideJob: move.outsideJob }),
      ...(move.takenBy === null ? {} : { takenBy: move.takenBy }),
      ...(move.months === null ? {} : { months: move.months }),
    },
    reason: move.reason,
  };
}

/**
 * Recording approved cash-outs as approved, once the cash is out: `confirming` is the one asked
 * about, recorded on `confirm`. A store cost is photographed first, its receipt saved with it.
 */
export function useRecordCashOut() {
  const runtime = useMoneyRuntime();
  const runner = useActionRunner();
  const [confirming, setConfirming] = useState<CashOutRequest | null>(null);
  const confirm = (): void => {
    const request = confirming;
    if (request === null) return;
    setConfirming(null);
    void runner.run(async () => {
      let receipt: MediaRef | null = null;
      if (request.kind === 'expense') {
        const captured = await runtime.capturePhoto({ title: tm('money.move.receipt') });
        // Backed out of the camera: nothing is recorded, and the request stays to record.
        if (captured === null) return null;
        receipt = captured.mediaRef;
      }
      const move = {
        kind: request.kind,
        amount: request.amount,
        reason: request.reason,
        account: request.account,
        drawer: request.drawer,
        category: request.category,
        entryId: request.entryId,
        receipt,
        recurring: request.kind === 'expense' ? request.recurring : null,
        outsideJob: request.kind === 'expense' ? request.outsideJob : null,
        takenBy: request.takenBy,
        months: request.kind === 'expense' ? request.months : null,
      };
      // One Tanya AI filled in is asked for under its answer's id, so that is the draft it came from.
      return runtime.run(
        'moveCash',
        move,
        request.aiDrafted ? { aiTurnId: request.entryId } : undefined,
      );
    });
  };
  /** What the confirmation says: the amount, and that a store cost is photographed to record it. */
  const title = tm('money.cashOut.recordTitle', { amount: formatMoney(confirming?.amount ?? 0) });
  const copy =
    confirming?.kind === 'expense'
      ? {
          title,
          body: tm('money.cashOut.recordReceiptBody'),
          confirm: tm('money.cashOut.recordReceipt'),
        }
      : { title, body: tm('money.cashOut.recordBody'), confirm: tm('money.cashOut.record') };
  return {
    runner,
    confirming,
    copy,
    ask: setConfirming,
    cancel: () => setConfirming(null),
    confirm,
  };
}

/** Taking back a cash-out this person asked for, waiting or approved and not recorded yet. */
export function useWithdrawCashOut() {
  return useWithdrawRequest(useMoneyRuntime().approvals, MONEY_APPROVAL_KIND.cashOut);
}

/** How a cash-out request reads in a list: what it is, and its reason. */
export function cashOutLine(request: CashOutRequest): { label: MoneyKey; detail: string } {
  // An approved one names who approved it; a waiting one says since when it has waited. Each fact
  // stays whole ("Disetujui Andi Pratama", "21/07/2026 03.00"): a narrow row wraps between facts.
  const status =
    request.status === 'approved'
      ? request.decidedByName === null
        ? null
        : tm('money.cashOut.approvedBy', { name: request.decidedByName })
      : sameDay(request.requestedAt, Date.now())
        ? formatTime(request.requestedAt)
        : formatDayTime(request.requestedAt);
  return {
    label: CASH_MOVE_LABEL[request.kind],
    // The separator stays with the reason before it, so no line starts on a "·".
    detail: [request.reason, status === null ? null : wholeFact(status)]
      .filter((part) => part !== null)
      .join('\u00A0· '),
  };
}

/** A fact that never wraps inside itself: its spaces do not break, its numbers stay whole. */
function wholeFact(fact: string): string {
  return keepNumbersWhole(fact).replace(/ /g, '\u00A0');
}

/** Whether two moments fall on the same day in the store. */
function sameDay(a: number, b: number): boolean {
  return storeDayOf(a) === storeDayOf(b);
}
