// Perlu dicek: what waits on an owner or Manajer across the store's places, read in one go. The
// requests they may answer come first, one row each, then the servisans holding a part in another
// Kualitas than agreed; the rest are counts that open the list where
// they are worked off (phones a check did not find, phones not collected, stock below zero, orders
// partly in, a stock opname waiting on this approver). Every part is read
// only for whoever may act on it, so nobody is shown a number they cannot do anything about.
import { APPROVAL_PERMISSION } from '../approvals/constants.js';
import type { ApprovalRow } from '../approvals/queries.js';
import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { readCountChanges, type CountChange } from '../money/count-changes.js';
import { waitsOnApprover } from '../inventory/opname/view.js';
import type { TakenFieldValueRow } from '../inventory/queries.js';
import { opensPurchasing } from '../purchasing/constants.js';
import type { OrderRow } from '../purchasing/queries.js';
import {
  APPROVALS_VIEW_MAX,
  boardFilter,
  flagsMissing,
  flagsUncollected,
  repairAbilities,
  uncollectedBefore,
} from './flows.js';
import { tn, type RepairKey } from './i18n.js';
import {
  GRADE_FIELD_LABEL,
  agreedTypes,
  gradeCheckSince,
  wrongGradeParts,
  type WrongGradePart,
} from './part-grade-check.js';
import type { RecordedRepairType } from './intake-options.js';
import { TICKET_GRADES_MAX, type TicketSummaryRow } from './queries.js';
import {
  useActionRunner,
  useBulkRunner,
  useDoneNote,
  type ActionRunner,
  type BulkRunner,
} from '../screen-kit/index.js';
import { tm } from '../money/i18n.js';
import { useRepairRuntime, type RepairRuntime } from './runtime.js';

/**
 * The approval requests a screen shows: a servisan's (`targetId`), or the ones waiting on this
 * user. None for someone without approvals, so their board and servisan still read.
 */
export async function readApprovals(
  runtime: RepairRuntime,
  targetId?: string,
): Promise<readonly ApprovalRow[]> {
  if (!runtime.approvals.hasPermission(APPROVAL_PERMISSION.use)) return [];
  const input = targetId === undefined ? {} : { targetId };
  return (await runtime.approvals.query('approvalRequests', input)).rows;
}

/** A request this person may answer, with the servisan it is on (null when it is not here yet). */
export interface AttentionRequest {
  readonly request: ApprovalRow;
  readonly ticket: TicketSummaryRow | null;
}

/** A servisan holding parts in another Kualitas than its customer agreed to. */
export interface WrongGradeTicket {
  readonly ticket: TicketSummaryRow;
  /** Its repair types that agreed a grade: what the customer was promised. */
  readonly agreed: readonly RecordedRepairType[];
  readonly parts: readonly WrongGradePart[];
}

export interface Attention {
  readonly requests: readonly AttentionRequest[];
  /** Null for whoever may not mark them checked: they could not act on it. */
  readonly wrongGrades: readonly WrongGradeTicket[] | null;
  /** Null where this person is not told: they could not act on it. */
  readonly uncollected: number | null;
  /** Phones still in the store that the latest check of them did not find. */
  readonly missing: number | null;
  readonly belowZero: number | null;
  readonly partlyReceived: number | null;
  /** The store's stock opname, when its counting ended and it waits on this person to approve it. */
  readonly opnameWaiting: number | null;
  /** Approved opnames whose stock changes did not all arrive, for whoever approves them. */
  readonly opnameUnapplied: number | null;
  /** Cash records the server got after a count they predate; null for whoever cannot check them. */
  readonly countChanges: readonly CountChange[] | null;
}

/** The pages of open orders read to count the partly received ones; enough for any real store. */
const ORDER_PAGE = 200;
const ORDER_PAGES_MAX = 5;

export async function readAttention(rt: RepairRuntime, now: number): Promise<Attention> {
  const waiting = (await readApprovals(rt)).filter((row) => row.canDecide);
  // Every servisan a request is on, read a page of ids at a time.
  const ids = [...new Set(waiting.map((row) => row.targetId))];
  const tickets: TicketSummaryRow[] = [];
  for (let at = 0; at < ids.length; at += APPROVALS_VIEW_MAX) {
    const page = await rt.query('listTickets', {
      filter: { ids: ids.slice(at, at + APPROVALS_VIEW_MAX) },
      sort: 'createdAt.desc',
      limit: APPROVALS_VIEW_MAX,
    });
    tickets.push(...page.rows);
  }
  const byId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
  // Oldest first: whoever asked first has waited longest.
  const requests = [...waiting]
    .sort((a, b) => a.requestedAt - b.requestedAt)
    .map((request) => ({ request, ticket: byId.get(request.targetId) ?? null }));

  const can = repairAbilities(rt.hasPermission);
  let uncollected: number | null = null;
  if (flagsUncollected(can)) {
    const days = (await rt.query('uncollectedDays', {})).rows[0]!.days;
    uncollected =
      (
        await rt.query('countTickets', {
          filter: boardFilter('uncollected', rt.userId, uncollectedBefore(days, now)),
        })
      ).rows[0]?.count ?? 0;
  }

  const missing = flagsMissing(can)
    ? ((
        await rt.query('countTickets', {
          filter: boardFilter('missing', rt.userId, 0),
        })
      ).rows[0]?.count ?? 0)
    : null;

  const inventory = rt.inventory;
  const belowZero =
    inventory?.hasPermission(INVENTORY_PERMISSION.manageItems) === true
      ? ((await inventory.query('countBelowZero', {})).rows[0]?.count ?? 0)
      : null;

  const purchasing = rt.purchasing;
  let partlyReceived: number | null = null;
  if (purchasing !== undefined && opensPurchasing(inventory, purchasing)) {
    let open: OrderRow[] = [];
    let offset = 0;
    for (let n = 0; n < ORDER_PAGES_MAX; n += 1) {
      const page = await purchasing.query('listOrders', {
        filter: 'open',
        limit: ORDER_PAGE,
        offset,
      });
      open = [...open, ...page.rows];
      if (page.nextCursor === null) break;
      offset = Number(page.nextCursor);
    }
    partlyReceived = open.filter((order) => order.stage === 'partial').length;
  }

  const approvesOpnames = inventory?.hasPermission(INVENTORY_PERMISSION.approveOpname) === true;
  const opnameWaiting =
    approvesOpnames && inventory !== undefined ? await readOpnameWaiting(inventory) : null;
  // Approved opnames whose stock changes did not all arrive: shown to whoever approves.
  const opnameUnapplied =
    approvesOpnames && inventory !== undefined
      ? (await inventory.query('listOpnames', {})).rows.filter((row) => row.unapplied > 0).length
      : null;

  const wrongGrades = can.warrantyException ? await readWrongGrades(rt, now) : null;
  const countChanges = await readCountChanges(rt.money, rt.conflicts);

  return {
    requests,
    wrongGrades,
    uncollected,
    missing,
    belowZero,
    partlyReceived,
    opnameWaiting,
    opnameUnapplied,
    countChanges,
  };
}

/** 1 when the store's open opname waits on this approver, else 0. */
async function readOpnameWaiting(
  inventory: NonNullable<RepairRuntime['inventory']>,
): Promise<number> {
  const opname = (await inventory.query('currentOpname', {})).rows[0];
  if (opname === undefined || opname.stage !== 'submitted') return 0;
  const limit = inventory.limitOf(INVENTORY_PERMISSION.approveOpname);
  // A limit counts the loss; whoever may not read it is still told, and the rules judge it.
  const loss =
    limit !== null && inventory.hasPermission(INVENTORY_PERMISSION.manageOpname)
      ? ((await inventory.query('opnameReview', { opnameId: opname.id })).rows[0]?.lossValue ??
        null)
      : null;
  return waitsOnApprover(opname, { userId: inventory.userId, limit }, loss) ? 1 : 0;
}

/**
 * The servisans holding a recent part whose Kualitas is none of their agreed grades, newest take
 * first. Only parts with a Kualitas are judged, and only their servisans are read.
 */
export async function readWrongGrades(rt: RepairRuntime, now: number): Promise<WrongGradeTicket[]> {
  const inventory = rt.inventory;
  if (inventory?.hasPermission(INVENTORY_PERMISSION.read) !== true) return [];
  const taken: readonly TakenFieldValueRow[] = (
    await inventory.query('takenFieldValues', {
      useKind: 'repair_ticket',
      fieldLabel: GRADE_FIELD_LABEL,
      since: gradeCheckSince(now),
    })
  ).rows.filter((row) => row.values.length > 0);
  const ids = [...new Set(taken.map((row) => row.useId))];
  const flagged = new Map<string, Omit<WrongGradeTicket, 'ticket'>>();
  for (let at = 0; at < ids.length; at += TICKET_GRADES_MAX) {
    const page = await rt.query('ticketGrades', { ids: ids.slice(at, at + TICKET_GRADES_MAX) });
    for (const ticket of page.rows) {
      const parts = wrongGradeParts(ticket, taken);
      if (parts.length > 0) flagged.set(ticket.id, { agreed: agreedTypes(ticket), parts });
    }
  }
  const lastTaken = (id: string): number =>
    Math.max(...taken.filter((row) => row.useId === id).map((row) => row.lastTakenAt));
  const flaggedIds = [...flagged.keys()].sort((a, b) => lastTaken(b) - lastTaken(a));
  const out: WrongGradeTicket[] = [];
  for (let at = 0; at < flaggedIds.length; at += APPROVALS_VIEW_MAX) {
    const page = await rt.query('listTickets', {
      filter: { ids: flaggedIds.slice(at, at + APPROVALS_VIEW_MAX) },
      sort: 'createdAt.desc',
      limit: APPROVALS_VIEW_MAX,
    });
    for (const ticket of page.rows) out.push({ ticket, ...flagged.get(ticket.id)! });
  }
  return out.sort((a, b) => lastTaken(b.ticket.id) - lastTaken(a.ticket.id));
}

/** The other things Perlu dicek counts, each opening where it is worked off. */
export const ATTENTION_COUNTS = [
  'missing',
  'uncollected',
  'belowZero',
  'partlyReceived',
  'opnameWaiting',
  'opnameUnapplied',
  'refused',
] as const;
export type AttentionCount = (typeof ATTENTION_COUNTS)[number];

export const ATTENTION_COUNT_KEY: Readonly<Record<AttentionCount, RepairKey>> = {
  missing: 'repair.attention.missing',
  uncollected: 'repair.attention.uncollected',
  belowZero: 'repair.attention.belowZero',
  partlyReceived: 'repair.attention.partlyReceived',
  opnameWaiting: 'repair.attention.opnameWaiting',
  opnameUnapplied: 'repair.attention.opnameUnapplied',
  refused: 'repair.attention.refused',
};

/** How many of `key` wait; `refused` is this person's own refused changes, which the shell knows. */
export function attentionCount(key: AttentionCount, attention: Attention, refused: number): number {
  switch (key) {
    case 'missing':
      return attention.missing ?? 0;
    case 'uncollected':
      return attention.uncollected ?? 0;
    case 'belowZero':
      return attention.belowZero ?? 0;
    case 'partlyReceived':
      return attention.partlyReceived ?? 0;
    case 'opnameWaiting':
      return attention.opnameWaiting ?? 0;
    case 'opnameUnapplied':
      return attention.opnameUnapplied ?? 0;
    case 'refused':
      return refused;
  }
}

/** Whether anything waits at all: an empty Perlu dicek says so instead of showing empty sections. */
export function attentionEmpty(attention: Attention, refused: number): boolean {
  return (
    attention.requests.length === 0 &&
    (attention.countChanges?.length ?? 0) === 0 &&
    (attention.wrongGrades ?? []).length === 0 &&
    ATTENTION_COUNTS.every((key) => attentionCount(key, attention, refused) === 0)
  );
}

/**
 * Marking a flagged cash record checked, for Perlu dicek on the phone and the PC: one at a time,
 * refused where the server would refuse it, and `onDone` once it is recorded so the list reads again.
 */
export function useMarkCountChecked(onDone: () => void): {
  readonly runner: ActionRunner;
  readonly mark: (change: CountChange) => Promise<void>;
} {
  const runtime = useRepairRuntime();
  const runner = useActionRunner();
  const mark = async (change: CountChange): Promise<void> => {
    const conflicts = runtime.conflicts;
    if (conflicts === undefined) return;
    const done = await runner.run(() =>
      conflicts.run('acknowledgeConflict', { conflictId: change.conflictId, note: null }),
    );
    if (done !== undefined) onDone();
  };
  return { runner, mark };
}

/**
 * Every flagged cash record marked checked at once, after the owner has looked down the list: each
 * its own acknowledgement the server checks, said in one toast. There is no Batalkan (a checked
 * record cannot be unchecked), so the screens ask first.
 */
export function useMarkAllCountsChecked(onDone: () => void): {
  readonly bulk: BulkRunner;
  readonly markAll: (changes: readonly CountChange[]) => void;
} {
  const runtime = useRepairRuntime();
  const bulk = useBulkRunner();
  const { say } = useDoneNote();
  const markAll = (changes: readonly CountChange[]): void => {
    const conflicts = runtime.conflicts;
    if (conflicts === undefined) return;
    void bulk
      .run(
        changes.map((change) => ({ id: change.conflictId, name: tm(change.line.label) })),
        (conflictId) => conflicts.run('acknowledgeConflict', { conflictId, note: null }),
      )
      .then((outcome) => {
        if (outcome === null) return;
        if (outcome.done.length > 0) {
          say(tn('repair.attention.countChanges.checkedAll', { count: outcome.done.length }));
        }
        onDone();
      });
  };
  return { bulk, markAll };
}
