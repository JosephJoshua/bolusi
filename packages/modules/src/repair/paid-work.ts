// Servisan a technician finished and handed over, for whatever pays them for it (the `pay`
// module's commission). Read here, from repair's own tables, so pay never reads them.
//
// A servisan counts when it was repaired and the phone has gone home, for whoever last marked it
// repaired: after "Ganti teknisi" that is whoever took it over and finished it, and taking or being
// given a phone already repaired, with no work done, takes nobody's commission. A warranty claim never counts (the
// customer pays nothing), nor does a cancelled one (its fee is not repair work). A handover taken
// back puts the phone in the store again, so it stops counting until it goes home again.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { REPAIR_OP } from './constants.js';
import type { RepairDatabase } from './schema.js';

export interface HandedOverRepair {
  readonly id: string;
  readonly ticketNumber: string;
  readonly technicianId: string;
  /** The phone as the board names it: `Samsung Galaxy A55`. */
  readonly device: string;
  /** The customer's name, or null when the record is not on this reader. */
  readonly customer: string | null;
  /** When the phone first went home. */
  readonly returnedAt: number;
}

export async function handedOverRepairs(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  options: { readonly until: number; readonly technicianId: string | null },
): Promise<HandedOverRepair[]> {
  const rows = await db
    .selectFrom('repairTickets as t')
    .leftJoin('repairCustomers as c', (join) =>
      join.onRef('c.id', '=', 't.customerId').onRef('c.tenantId', '=', 't.tenantId'),
    )
    .select((eb) => [
      't.id',
      't.ticketNumber',
      't.technicianId',
      't.returnedAt',
      't.deviceBrand',
      't.deviceModel',
      'c.name as customer',
      eb
        .selectFrom('repairTicketEvents as e')
        .select('e.actorId')
        .whereRef('e.ticketId', '=', 't.id')
        .whereRef('e.tenantId', '=', 't.tenantId')
        .where('e.kind', '=', REPAIR_OP.markedRepaired)
        .orderBy('e.at', 'desc')
        .orderBy('e.id', 'desc')
        .limit(1)
        .as('finishedBy'),
    ])
    .where('t.tenantId', '=', scope.tenantId)
    .where('t.storeId', '=', scope.storeId)
    .where('t.outcome', '=', 'repaired')
    .where('t.location', '=', 'returned')
    .where('t.claimOfTicketId', 'is', null)
    .where('t.returnedAt', '<=', options.until)
    .execute();
  return rows.flatMap((row) => {
    const technicianId = row.finishedBy ?? row.technicianId;
    if (technicianId === null) return [];
    if (options.technicianId !== null && technicianId !== options.technicianId) return [];
    return [
      {
        id: row.id,
        ticketNumber: row.ticketNumber,
        technicianId,
        device: `${row.deviceBrand} ${row.deviceModel}`.trim(),
        customer: row.customer,
        returnedAt: Number(row.returnedAt),
      },
    ];
  });
}
