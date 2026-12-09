// The part a servisan waits for (owner decision 2026-12-09): Tunggu sparepart may name a part from
// the store's Barang. It lives in the pause's history entry, so the servisan shows it while it waits
// and the server knows whose technician to tell when that part comes into the store's stock.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { INVENTORY_OP } from '../inventory/constants.js';

import { REPAIR_OP } from './constants.js';
import type { TicketEventRow } from './queries.js';
import type { RepairDatabase } from './schema.js';

export interface AwaitedPart {
  readonly itemId: string;
  /** The part's name as it showed when it was picked. */
  readonly name: string;
}

/** The part named by an event's detail, if it names one. */
function partOf(detail: Readonly<Record<string, unknown>>): AwaitedPart | null {
  const part = detail['part'] as { itemId?: unknown; name?: unknown } | undefined;
  return typeof part?.itemId === 'string' && typeof part.name === 'string'
    ? { itemId: part.itemId, name: part.name }
    : null;
}

/**
 * The part a servisan waiting for parts waits for: the latest Tunggu sparepart not taken back. Null
 * once it is no longer waiting, or when that pause named none.
 */
export function awaitedPart(ticket: {
  readonly outcome: string;
  readonly events: readonly Pick<TicketEventRow, 'id' | 'kind' | 'detail'>[];
}): AwaitedPart | null {
  if (ticket.outcome !== 'waiting_for_parts') return null;
  const undone = new Set(
    ticket.events.flatMap((event) =>
      event.kind === REPAIR_OP.changeReverted
        ? ((event.detail['undoes'] as string[] | undefined) ?? [])
        : [],
    ),
  );
  const pause = [...ticket.events]
    .reverse()
    .find((event) => event.kind === REPAIR_OP.workPaused && !undone.has(event.id));
  return pause === undefined ? null : partOf(pause.detail);
}

export interface TicketAwaitingPart {
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly technicianId: string;
  readonly itemId: string;
}

/**
 * The servisan of a store still waiting for one of `itemIds`, each with whoever holds it: those to
 * tell when the part comes into the store's stock. One held by nobody tells nobody.
 */
export async function ticketsAwaitingParts(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
  itemIds: readonly string[],
): Promise<TicketAwaitingPart[]> {
  if (itemIds.length === 0) return [];
  const waiting = await db
    .selectFrom('repairTickets')
    .select(['id', 'ticketNumber', 'technicianId', 'outcome'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('outcome', '=', 'waiting_for_parts')
    .where('location', '=', 'in_store')
    .where('technicianId', 'is not', null)
    .execute();
  if (waiting.length === 0) return [];
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'ticketId', 'kind', 'detailJson'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where(
      'ticketId',
      'in',
      waiting.map((ticket) => ticket.id),
    )
    .where('kind', 'in', [REPAIR_OP.workPaused, REPAIR_OP.changeReverted])
    .orderBy('at')
    .orderBy('id')
    .execute();
  const wanted = new Set(itemIds);
  return waiting.flatMap((ticket) => {
    const part = awaitedPart({
      outcome: ticket.outcome,
      events: events
        .filter((event) => event.ticketId === ticket.id)
        .map((event) => ({
          id: event.id,
          kind: event.kind,
          detail: JSON.parse(event.detailJson) as Record<string, unknown>,
        })),
    });
    return part === null || !wanted.has(part.itemId) || ticket.technicianId === null
      ? []
      : [
          {
            ticketId: ticket.id,
            ticketNumber: ticket.ticketNumber,
            technicianId: ticket.technicianId,
            itemId: part.itemId,
          },
        ];
  });
}

/** Where a part comes in that a waiting servisan is told about: a supplier delivery, a Kiriman. */
const ARRIVALS: ReadonlySet<string> = new Set(['purchase_receipt', 'transfer_arrival']);

/**
 * The part an op brought into the store's stock from a supplier's delivery or a Kiriman's arrival,
 * which a servisan waiting for it is told about; null for every other op (Rusak, a cancel, a count).
 */
export function arrivedPart(op: {
  readonly type: string;
  readonly payload: unknown;
}): string | null {
  if (op.type !== INVENTORY_OP.stockReceived) return null;
  const payload = op.payload as {
    itemId?: unknown;
    place?: unknown;
    source?: { kind?: unknown };
  };
  return typeof payload.itemId === 'string' &&
    payload.place === undefined &&
    typeof payload.source?.kind === 'string' &&
    ARRIVALS.has(payload.source.kind)
    ? payload.itemId
    : null;
}
