// The part a servisan waits for (owner decision 2026-12-09): Tunggu sparepart may name a part from
// the store's Barang. It lives in the pause's history entry, so the servisan shows it while it waits
// and the server knows whose technician to tell when that part comes into the store's stock.
import type { ReadonlyProjectionDb } from '@bolusi/core';

import { INVENTORY_OP } from '../inventory/constants.js';
import type { InventoryDatabase } from '../inventory/schema.js';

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
export function awaitedPart(ticket: PausedTicket): AwaitedPart | null {
  const pause = standingPause(ticket);
  return pause === undefined ? null : partOf(pause.detail);
}

interface PausedTicket {
  readonly outcome: string;
  readonly events: readonly Pick<TicketEventRow, 'id' | 'kind' | 'detail'>[];
}

/** The Tunggu sparepart a servisan stands on: the latest not taken back, while it waits. */
function standingPause<T extends PausedTicket>(ticket: T): T['events'][number] | undefined {
  if (ticket.outcome !== 'waiting_for_parts') return undefined;
  const undone = new Set(
    ticket.events.flatMap((event) =>
      event.kind === REPAIR_OP.changeReverted
        ? ((event.detail['undoes'] as string[] | undefined) ?? [])
        : [],
    ),
  );
  return [...ticket.events]
    .reverse()
    .find((event) => event.kind === REPAIR_OP.workPaused && !undone.has(event.id));
}

export interface TicketAwaitingPart {
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly technicianId: string;
  readonly itemId: string;
}

/** A servisan in the store waiting for a part it named, held by someone or not yet. */
export interface WaitingTicket {
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly technicianId: string | null;
  readonly itemId: string;
}

/**
 * Every servisan of a store still in the store and waiting for a part it named, oldest first: what
 * Belanja orders and Minta barang asks for first, since a customer waits on each. One that has taken
 * the part since it paused waits for no other, though its technician has not pressed Lanjut yet.
 */
export async function ticketsWaitingForParts(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: { readonly tenantId: string; readonly storeId: string },
): Promise<WaitingTicket[]> {
  const waiting = await db
    .selectFrom('repairTickets')
    .select(['id', 'ticketNumber', 'technicianId', 'outcome'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('outcome', '=', 'waiting_for_parts')
    .where('location', '=', 'in_store')
    .orderBy('createdAt')
    .orderBy('id')
    .execute();
  if (waiting.length === 0) return [];
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'ticketId', 'kind', 'at', 'detailJson'])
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
  const named = waiting.flatMap((ticket) => {
    const pause = standingPause({
      outcome: ticket.outcome,
      events: events
        .filter((event) => event.ticketId === ticket.id)
        .map((event) => ({
          id: event.id,
          kind: event.kind,
          at: Number(event.at),
          detail: JSON.parse(event.detailJson) as Record<string, unknown>,
        })),
    });
    const part = pause === undefined ? null : partOf(pause.detail);
    return pause === undefined || part === null
      ? []
      : [
          {
            pausedAt: pause.at,
            row: {
              ticketId: ticket.id,
              ticketNumber: ticket.ticketNumber,
              technicianId: ticket.technicianId,
              itemId: part.itemId,
            },
          },
        ];
  });
  if (named.length === 0) return [];
  const moved = await (db as unknown as ReadonlyProjectionDb<InventoryDatabase>)
    .selectFrom('inventoryMovements')
    .select(['useId', 'itemId', 'kind', 'qty', 'at'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('kind', 'in', ['taken', 'put_back'])
    .where(
      'useId',
      'in',
      named.map(({ row }) => row.ticketId),
    )
    .execute();
  return named
    .filter(({ row, pausedAt }) => {
      const moves = moved.filter(
        (move) => move.useId === row.ticketId && move.itemId === row.itemId,
      );
      // It has one once it took one since the pause and still holds one. A dead piece from before
      // may go back before or after that, so what moved since the pause alone does not say.
      const took = moves.some((move) => move.kind === 'taken' && Number(move.at) >= pausedAt);
      return !took || moves.reduce((onShelf, move) => onShelf + Number(move.qty), 0) >= 0;
    })
    .map(({ row }) => row);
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
  const wanted = new Set(itemIds);
  return (await ticketsWaitingForParts(db, scope)).flatMap((ticket) =>
    ticket.technicianId === null || !wanted.has(ticket.itemId)
      ? []
      : [{ ...ticket, technicianId: ticket.technicianId }],
  );
}

/**
 * Where a part comes in that a waiting servisan is told about: a supplier's delivery, Titip jual or
 * replacement for a returned part, one taken out of a dead phone, and a Kiriman.
 */
const ARRIVALS: ReadonlySet<string> = new Set([
  'purchase_receipt',
  'consignment_receipt',
  'return_replacement',
  'donor_phone',
  'transfer_arrival',
]);

/**
 * The part an op brought into the store's stock from a supplier or a Kiriman (`ARRIVALS`),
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
