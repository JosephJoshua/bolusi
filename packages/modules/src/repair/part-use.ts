// Repair's say over parts taken for a servisan (owner decision, 2026-10-28). The stock rules call
// this on the device and on the server, so these are the only copy of the rule:
//
// - Parts come off the shelf only for a servisan being worked on (in repair or waiting for parts,
//   in the store), by its technician or by someone who assigns work (the counter, an owner). A take
//   names who and when. Waiting for parts counts as in work, so a wrong part can still go back, and
//   so does a received one whose start was taken back with parts still out.
// - A part goes back only while that servisan is still being worked on; the stock rule caps it at
//   what the servisan took.
// - Once the servisan is repaired, cancelled or handed back, only an owner (inventory.correct_use)
//   can take or put back parts on it, to correct it. Before work starts nobody draws parts for it.
// - A cancelled servisan takes no more parts, even an owner's: its work stopped. Parts still out on
//   it can go back.
// - A take is judged as the servisan stood when it was made on the phone: one made offline while
//   the servisan was in work still counts after another device marked it repaired or cancelled it,
//   since the part did leave the shelf. Refusing it would only leave the stock wrong. So does one
//   made after another device's cancel by the clock, when the phone had not heard of that cancel
//   yet; the server flags a take that lands on a cancelled servisan for the owner
//   (`partTakenAfterCancel`). The same goes for its technician: a part taken while the servisan was
//   theirs, or on a phone that had not heard it was given to someone else, stands.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { INVENTORY_OP, INVENTORY_PERMISSION } from '../inventory/constants.js';
import type { PartUseCheck, PartUseTarget } from '../inventory/part-use.js';
import { workStateAfter } from './applier.js';
import {
  REPAIR_OP,
  REPAIR_PERMISSION,
  REPAIR_TICKET_ENTITY,
  CANCEL_KINDS,
  WORK_START_KINDS,
} from './constants.js';
import { partsInWork } from './flows.js';
import { REPAIR_REFUSALS } from './rules.js';
import type { RepairDatabase } from './schema.js';

const { refuse } = REPAIR_REFUSALS;

/** History entries that move a servisan into work or out of it (applier.ts `TICKET_CHANGES`). */
const WORK_STATE_EVENTS = [
  REPAIR_OP.ticketOpened,
  REPAIR_OP.workStarted,
  REPAIR_OP.deviceSentOut,
  REPAIR_OP.workPaused,
  REPAIR_OP.markedRepaired,
  ...CANCEL_KINDS,
  REPAIR_OP.deviceReturned,
  REPAIR_OP.handoverReversed,
  REPAIR_OP.changeReverted,
  REPAIR_OP.ticketReopened,
  REPAIR_OP.deviceLost,
];

/** Entries that write the outcome they returned the servisan to in their detail. */
const OUTCOME_IN_DETAIL: ReadonlySet<string> = new Set([
  REPAIR_OP.changeReverted,
  REPAIR_OP.ticketReopened,
]);

/** The last history entry at or before `at` that moved the servisan into or out of work. */
async function lastWorkStateAt(
  db: Kysely<RepairDatabase>,
  op: { readonly tenantId: string },
  ticketId: string,
  at: number,
): Promise<{ readonly kind: string; readonly detailJson: string; readonly at: number } | null> {
  const last = await db
    .selectFrom('repairTicketEvents')
    .select(['kind', 'detailJson', 'at'])
    .where('tenantId', '=', op.tenantId)
    .where('ticketId', '=', ticketId)
    .where('kind', 'in', WORK_STATE_EVENTS)
    .where('at', '<=', at)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  return last === undefined ? null : { ...last, at: Number(last.at) };
}

/**
 * Whether the servisan was in work at `at` by its history: the last entry at or before it that moved
 * it into or out of work started or paused the work (or undid a slip, or reopened a cancel, back to
 * that). HP hilang ends it. Only asked when it is not in work now, so whatever took it out came later.
 */
async function inWorkAt(
  db: Kysely<RepairDatabase>,
  op: { readonly tenantId: string },
  ticketId: string,
  at: number,
): Promise<boolean> {
  const last = await lastWorkStateAt(db, op, ticketId, at);
  if (last === null) return false;
  if (WORK_START_KINDS.includes(last.kind) || last.kind === REPAIR_OP.workPaused) return true;
  if (!OUTCOME_IN_DETAIL.has(last.kind)) return false;
  const outcome = (JSON.parse(last.detailJson) as { outcome?: unknown }).outcome;
  return outcome === 'in_repair' || outcome === 'waiting_for_parts';
}

/** The server's op log, as far as these rules read it; a device has none. */
interface ReceivedOpsDatabase {
  readonly operations: {
    readonly type: string;
    readonly entityId: string;
    readonly deviceId: string;
    readonly receivedAt: string | number | bigint;
  };
}

/**
 * Whether the servisan was in work as the taking phone knew it: the cancel that ended its work came
 * from another device and reached the server after this phone last pulled (`knownFrom`), so the
 * phone still showed it in work. Only the server knows (`deviceSyncedAt`); a device judges by time.
 */
async function inWorkBeforeUnseenCancel(
  db: Kysely<RepairDatabase>,
  op: { readonly tenantId: string; readonly deviceId: string; readonly timestamp: number },
  ticketId: string,
  knownFrom: number | null,
): Promise<boolean> {
  if (knownFrom === null) return false;
  const last = await lastWorkStateAt(db, op, ticketId, op.timestamp);
  if (last === null || !CANCEL_KINDS.includes(last.kind)) return false;
  const unseen = await (db as unknown as Kysely<ReceivedOpsDatabase>)
    .selectFrom('operations')
    .select('entityId')
    .where('type', 'in', CANCEL_KINDS)
    .where('entityId', '=', ticketId)
    .where('deviceId', '!=', op.deviceId)
    .where('receivedAt', '>', knownFrom)
    .executeTakeFirst();
  return unseen !== undefined && inWorkAt(db, op, ticketId, last.at - 1);
}

/** Every step that gives the servisan to a technician, or back to the one before. */
const HOLDER_KINDS = [
  REPAIR_OP.ticketClaimed,
  REPAIR_OP.technicianAssigned,
  REPAIR_OP.changeReverted,
];

/**
 * Whether the author held the servisan when the part left the shelf, though someone else holds it
 * now: by the time of the op, or because their phone had not heard of the change that took it from
 * them, or gave a servisan nobody held to someone else first. The part is gone all the same, so
 * refusing it would only leave the stock wrong. The time is the phone's word, so one that had pulled
 * who holds it now is refused: it sends what it recorded before it pulls.
 */
async function heldWhenMade(
  db: Kysely<RepairDatabase>,
  op: {
    readonly tenantId: string;
    readonly storeId: string | null;
    readonly userId: string;
    readonly timestamp: number;
  },
  ticketId: string,
  { unheardFrom, pulled }: Pick<PartUseCheck, 'unheardFrom' | 'pulled'>,
): Promise<boolean> {
  if ((await pulled?.([ticketId], HOLDER_KINDS)) === true) return false;
  const steps = await db
    .selectFrom('repairTicketEvents')
    .select(['kind', 'actorId', 'at', 'detailJson'])
    .where('tenantId', '=', op.tenantId)
    .where('storeId', '=', op.storeId ?? '')
    .where('ticketId', '=', ticketId)
    .where('kind', 'in', HOLDER_KINDS)
    .orderBy('at')
    .orderBy('id')
    .execute();
  const holderAt = (at: number) =>
    workStateAfter(steps.filter((step) => Number(step.at) <= at)).technicianId ?? null;
  if (holderAt(op.timestamp) === op.userId) return true;
  const missed = (await unheardFrom?.(HOLDER_KINDS, [ticketId])) ?? null;
  if (missed === null) return false;
  const known = holderAt(Math.min(op.timestamp, missed - 1));
  return known === null || known === op.userId;
}

export const repairPartUse: PartUseTarget = {
  async check({ op, useId, db, holdsPermission, deviceSyncedAt, unheardFrom, pulled }) {
    const ticket = await (db as Kysely<RepairDatabase>)
      .selectFrom('repairTickets')
      .select(['ticketNumber', 'outcome', 'location', 'technicianId'])
      .where('id', '=', useId)
      .where('tenantId', '=', op.tenantId)
      .where('storeId', '=', op.storeId ?? '')
      .executeTakeFirst();
    if (ticket === undefined) {
      throw refuse('ticketNotFound', {
        code: 'ENTITY_NOT_FOUND',
        details: { entityType: REPAIR_TICKET_ENTITY, entityId: useId },
      });
    }
    const label = { label: ticket.ticketNumber };
    const notInWork = () =>
      refuse('partsNotInWork', {
        details: { entityType: REPAIR_TICKET_ENTITY, entityId: useId },
        message: `ticket ${ticket.ticketNumber} is ${ticket.outcome}/${ticket.location}`,
      });
    // In work when the phone made it, though not now: it stands, for whoever could take it then.
    const wasInWork =
      !partsInWork(ticket) &&
      ((await inWorkAt(db as Kysely<RepairDatabase>, op, useId, op.timestamp)) ||
        (ticket.outcome === 'cancelled' &&
          (await inWorkBeforeUnseenCancel(
            db as Kysely<RepairDatabase>,
            op,
            useId,
            deviceSyncedAt ?? null,
          ))));
    const received = ticket.outcome === 'received';
    if (
      (received || ticket.outcome === 'cancelled') &&
      op.type === INVENTORY_OP.itemTaken &&
      !wasInWork
    ) {
      throw notInWork();
    }
    // Correcting a servisan no longer in work is the owner's decision; within work their power only
    // stands in for the technician's, which decides nothing. A start taken back (Batalkan) leaves
    // the servisan received with what it took still out: that goes back as it would in work.
    if (!partsInWork(ticket) && !wasInWork && !received) {
      if (await holdsPermission(op.userId, INVENTORY_PERMISSION.correctUse)) return label;
      throw notInWork();
    }
    if (
      ticket.technicianId !== op.userId &&
      !(await holdsPermission(op.userId, REPAIR_PERMISSION.assign)) &&
      !(await holdsPermission(op.userId, INVENTORY_PERMISSION.correctUse, { uses: false })) &&
      !(await heldWhenMade(db as Kysely<RepairDatabase>, op, useId, { unheardFrom, pulled }))
    ) {
      throw refuse('partsNotYours', {
        code: 'PERMISSION_DENIED',
        details: { entityType: REPAIR_TICKET_ENTITY, entityId: useId },
      });
    }
    return label;
  },
};

/** The server's op log with when each op arrived, in arrival order. */
interface SequencedOpsDatabase {
  readonly operations: {
    readonly id: string;
    readonly type: string;
    readonly entityId: string;
    readonly serverSeq: string | number | bigint;
  };
}

/**
 * The servisan a part was taken for, when it reached the server after that servisan was cancelled
 * and the servisan still stands cancelled: the part left the shelf for work the owner had stopped
 * (taken on a phone that had not heard of the cancel). It stands, so the stock reads true; the
 * server flags it for the owner (`repair:part_after_cancel`), who puts it back or opens the servisan
 * again. Null otherwise. Server-only: a device has no op log.
 */
export async function partTakenAfterCancel(
  db: Kysely<RepairDatabase>,
  op: SignedOperation,
): Promise<string | null> {
  if (op.type !== INVENTORY_OP.itemTaken) return null;
  const use = (op.payload as { readonly use?: { kind?: string; id?: string } }).use;
  if (use?.kind !== 'repair_ticket' || typeof use.id !== 'string') return null;
  const ticket = await db
    .selectFrom('repairTickets')
    .select('outcome')
    .where('id', '=', use.id)
    .where('tenantId', '=', op.tenantId)
    .executeTakeFirst();
  if (ticket?.outcome !== 'cancelled') return null;
  const log = db as unknown as Kysely<SequencedOpsDatabase>;
  const take = await log
    .selectFrom('operations')
    .select('serverSeq')
    .where('id', '=', op.id)
    .executeTakeFirst();
  if (take === undefined) return null;
  const cancelledFirst = await log
    .selectFrom('operations')
    .select('id')
    .where('type', 'in', CANCEL_KINDS)
    .where('entityId', '=', use.id)
    .where('serverSeq', '<', take.serverSeq)
    .executeTakeFirst();
  return cancelledFirst === undefined ? null : use.id;
}
