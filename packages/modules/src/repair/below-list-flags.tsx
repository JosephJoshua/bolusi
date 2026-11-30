// "Harga di bawah daftar": servisan taken in at Rp 0 whose first price came in below the price
// list's (server sync/repair-conflicts.ts). Each is a price an owner did not set, so the owner looks
// at it and marks it checked. Shared by Perlu dicek on the phone and the PC.
import {
  PLATFORM_PERMISSION,
  mayCheckConflict,
  type ModulePort,
  type platformModule,
} from '@bolusi/core';

import { APPROVALS_VIEW_MAX } from './flows.js';
import { repairTypeLabel } from './labels.js';
import { listFloor, listedLines } from './listed-quote.js';
import { REPAIR_CONFLICT_KEY, REPAIR_PERMISSION } from './constants.js';
import type { TicketSummaryRow } from './queries.js';
import type { RepairRuntime } from './runtime.js';

export interface BelowListTicket {
  readonly conflictId: string;
  readonly ticket: TicketSummaryRow;
  /** Its repairs, as the counter picked them. */
  readonly repairs: string;
  /** What the list asks for them now; null when it no longer prices them. */
  readonly listed: number | null;
}

/**
 * The flagged servisan still to be checked, newest first, but for one this person priced, which
 * someone else checks. Null for someone who cannot check them: their Perlu dicek leaves it out.
 */
export async function readBelowList(
  rt: RepairRuntime,
  conflicts: ModulePort<typeof platformModule> | undefined,
): Promise<readonly BelowListTicket[] | null> {
  if (
    conflicts === undefined ||
    !conflicts.hasPermission(PLATFORM_PERMISSION.conflictAcknowledge) ||
    !rt.hasPermission(REPAIR_PERMISSION.read)
  ) {
    return null;
  }
  const flagged = (
    await conflicts.query('listConflicts', {
      conflictKey: REPAIR_CONFLICT_KEY.belowList,
      status: 'surfaced',
      limit: APPROVALS_VIEW_MAX,
    })
  ).rows.filter((row) => mayCheckConflict(row, conflicts));
  if (flagged.length === 0) return [];
  const byTicket = new Map(flagged.map((row) => [row.entityId, row.id]));
  const page = await rt.query('listTickets', {
    filter: { ids: [...byTicket.keys()] },
    sort: 'createdAt.desc',
    limit: APPROVALS_VIEW_MAX,
  });
  const rows = await Promise.all(
    page.rows.map(async (ticket): Promise<BelowListTicket | null> => {
      const conflictId = byTicket.get(ticket.id);
      if (conflictId === undefined) return null;
      // What it was for and what the list asks, so the owner judges the price without opening it.
      const types =
        (await rt.query('getTicket', { ticketId: ticket.id })).rows[0]?.repairTypes ?? [];
      const prices = await rt.query('pricesForModels', {
        models: [{ brand: ticket.deviceBrand, model: ticket.deviceModel }],
      });
      const lines = listedLines(
        prices.rows,
        types.map((type) => ({
          repairType: type.item,
          grade: type.grade?.item ?? null,
          title: repairTypeLabel(type),
          graded: type.grade !== null,
        })),
      );
      return {
        conflictId,
        ticket,
        repairs: types.map((type) => repairTypeLabel(type)).join(', '),
        listed: lines.length === 0 ? null : listFloor(lines),
      };
    }),
  );
  return rows.filter((row): row is BelowListTicket => row !== null);
}
