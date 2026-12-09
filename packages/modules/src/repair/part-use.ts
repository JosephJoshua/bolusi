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
//   since the part did leave the shelf. Refusing it would only leave the stock wrong.
import type { Kysely } from 'kysely';

import { INVENTORY_OP, INVENTORY_PERMISSION } from '../inventory/constants.js';
import type { PartUseTarget } from '../inventory/part-use.js';
import { REPAIR_OP, REPAIR_PERMISSION, REPAIR_TICKET_ENTITY } from './constants.js';
import { partsInWork } from './flows.js';
import { REPAIR_REFUSALS } from './rules.js';
import type { RepairDatabase } from './schema.js';

const { refuse } = REPAIR_REFUSALS;

/** History entries that move a servisan into work or out of it (applier.ts `TICKET_CHANGES`). */
const WORK_STATE_EVENTS = [
  REPAIR_OP.ticketOpened,
  REPAIR_OP.workStarted,
  REPAIR_OP.workPaused,
  REPAIR_OP.markedRepaired,
  REPAIR_OP.ticketCancelled,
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
  const last = await db
    .selectFrom('repairTicketEvents')
    .select(['kind', 'detailJson'])
    .where('tenantId', '=', op.tenantId)
    .where('ticketId', '=', ticketId)
    .where('kind', 'in', WORK_STATE_EVENTS)
    .where('at', '<=', at)
    .orderBy('at', 'desc')
    .orderBy('id', 'desc')
    .executeTakeFirst();
  if (last === undefined) return false;
  if (last.kind === REPAIR_OP.workStarted || last.kind === REPAIR_OP.workPaused) return true;
  if (!OUTCOME_IN_DETAIL.has(last.kind)) return false;
  const outcome = (JSON.parse(last.detailJson) as { outcome?: unknown }).outcome;
  return outcome === 'in_repair' || outcome === 'waiting_for_parts';
}

export const repairPartUse: PartUseTarget = {
  async check({ op, useId, db, holdsPermission }) {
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
      (await inWorkAt(db as Kysely<RepairDatabase>, op, useId, op.timestamp));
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
      !(await holdsPermission(op.userId, INVENTORY_PERMISSION.correctUse, { uses: false }))
    ) {
      throw refuse('partsNotYours', {
        code: 'PERMISSION_DENIED',
        details: { entityType: REPAIR_TICKET_ENTITY, entityId: useId },
      });
    }
    return label;
  },
};
