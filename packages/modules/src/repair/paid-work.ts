// Servisan a technician finished and handed over, for whatever pays them for it (the `pay`
// module's commission). Read here, from repair's own tables, so pay never reads them.
//
// A servisan counts when it was repaired and the phone has gone home, for whoever first marked it
// repaired (owner decision 2026-12-09): after "Ganti teknisi" that is whoever took it over and
// finished it, while reopening a finished repair and finishing it again, or taking or being given a
// phone already repaired, takes nobody's commission. A Selesai taken back (Batalkan) never finished it. A warranty claim never counts (the
// customer pays nothing), nor does a cancelled one (its fee is not repair work). A handover taken
// back puts the phone in the store again, so it stops counting until it goes home again.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { chunks } from '../shared/chunks.js';
import { REPAIR_OP } from './constants.js';
import { isInstallJob, type RecordedRepairType } from './intake-options.js';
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
  /** "Beli + pasang sparepart": what its labour lines come to; null for any other servisan. */
  readonly installFee: number | null;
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
    .select([
      't.id',
      't.ticketNumber',
      't.technicianId',
      't.returnedAt',
      't.deviceBrand',
      't.deviceModel',
      't.repairTypesJson',
      'c.name as customer',
    ])
    .where('t.tenantId', '=', scope.tenantId)
    .where('t.storeId', '=', scope.storeId)
    .where('t.outcome', '=', 'repaired')
    .where('t.location', '=', 'returned')
    .where('t.claimOfTicketId', 'is', null)
    .where('t.returnedAt', '<=', options.until)
    .execute();
  const finishedBy = await firstFinishers(db, scope, options.until);
  const fees = await installFees(
    db,
    rows
      .filter((row) => isInstallJob(JSON.parse(row.repairTypesJson) as RecordedRepairType[]))
      .map((row) => row.id),
  );
  return rows.flatMap((row) => {
    const technicianId = finishedBy.get(row.id) ?? row.technicianId;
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
        installFee: fees.get(row.id) ?? null,
      },
    ];
  });
}

/** What the standing labour lines of each of these installations come to, 0 where it has none. */
async function installFees(
  db: ReadonlyProjectionDb<RepairDatabase>,
  ticketIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const fees = new Map(ticketIds.map((id) => [id, 0]));
  for (const ids of chunks([...ticketIds])) {
    const lines = await db
      .selectFrom('repairQuoteLines')
      .select(['ticketId', 'amount'])
      .where('ticketId', 'in', ids)
      .where('kind', '=', 'labour')
      .where('status', 'in', ['intake', 'applied'])
      .execute();
    for (const line of lines) {
      fees.set(line.ticketId, fees.get(line.ticketId)! + Number(line.amount));
    }
  }
  return fees;
}

/**
 * Who first marked each handed-over servisan repaired, by its id: the earliest Selesai that was not
 * taken back. Read from the history in the order the fold keeps it, so the device and the server
 * name the same person.
 */
async function firstFinishers(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  until: number,
): Promise<Map<string, string>> {
  const events = await db
    .selectFrom('repairTicketEvents as e')
    .innerJoin('repairTickets as t', (join) =>
      join.onRef('t.id', '=', 'e.ticketId').onRef('t.tenantId', '=', 'e.tenantId'),
    )
    .select(['e.id', 'e.ticketId', 'e.kind', 'e.actorId', 'e.detailJson'])
    .where('t.tenantId', '=', scope.tenantId)
    .where('t.storeId', '=', scope.storeId)
    .where('t.outcome', '=', 'repaired')
    .where('t.location', '=', 'returned')
    .where('t.claimOfTicketId', 'is', null)
    .where('t.returnedAt', '<=', until)
    .where('e.kind', 'in', [REPAIR_OP.markedRepaired, REPAIR_OP.changeReverted])
    .orderBy('e.at')
    .orderBy('e.id')
    .execute();
  return firstOf(events);
}

interface FinishEvent {
  readonly id: string;
  readonly ticketId: string;
  readonly kind: string;
  readonly actorId: string;
  readonly detailJson: string;
}

/** Whose Selesai was the first not taken back on each servisan, from their history oldest first. */
function firstOf(events: readonly FinishEvent[]): Map<string, string> {
  const undone = new Set(
    events
      .filter((event) => event.kind === REPAIR_OP.changeReverted)
      .flatMap((event) => (JSON.parse(event.detailJson) as { undoes?: string[] }).undoes ?? []),
  );
  const first = new Map<string, string>();
  for (const event of events) {
    if (event.kind !== REPAIR_OP.markedRepaired || undone.has(event.id)) continue;
    if (!first.has(event.ticketId)) first.set(event.ticketId, event.actorId);
  }
  return first;
}

/** Who first finished each of these servisan, wherever its phone is, as commission counts it. */
export async function finishersOf(
  db: ReadonlyProjectionDb<RepairDatabase>,
  ticketIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const finishers = new Map<string, string>();
  for (const ids of chunks([...new Set(ticketIds)])) {
    const events = await db
      .selectFrom('repairTicketEvents')
      .select(['id', 'ticketId', 'kind', 'actorId', 'detailJson'])
      .where('ticketId', 'in', ids)
      .where('kind', 'in', [REPAIR_OP.markedRepaired, REPAIR_OP.changeReverted])
      .orderBy('at')
      .orderBy('id')
      .execute();
    for (const [id, by] of firstOf(events)) finishers.set(id, by);
  }
  return finishers;
}

/** A servisan `technicianId` may be paid for, wherever its phone is now. */
export interface FinishedRepair {
  readonly id: string;
  /** When the phone went home; null while it is in the store. */
  readonly returnedAt: number | null;
}

/**
 * Every servisan a technician ever marked repaired or has in hand: all that `handedOverRepairs` can
 * have named as theirs at any moment, before a handover taken back or another's Selesai.
 */
export async function finishedRepairs(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  technicianId: string,
): Promise<FinishedRepair[]> {
  const rows = await db
    .selectFrom('repairTickets as t')
    .select(['t.id', 't.returnedAt'])
    .where('t.tenantId', '=', scope.tenantId)
    .where('t.storeId', '=', scope.storeId)
    .where('t.claimOfTicketId', 'is', null)
    .where((eb) =>
      eb.or([
        eb('t.technicianId', '=', technicianId),
        eb(
          't.id',
          'in',
          eb
            .selectFrom('repairTicketEvents as e')
            .select('e.ticketId')
            .where('e.tenantId', '=', scope.tenantId)
            .where('e.storeId', '=', scope.storeId)
            .where('e.kind', '=', REPAIR_OP.markedRepaired)
            .where('e.actorId', '=', technicianId),
        ),
      ]),
    )
    .execute();
  return rows.map((row) => ({
    id: row.id,
    returnedAt: row.returnedAt === null ? null : Number(row.returnedAt),
  }));
}
