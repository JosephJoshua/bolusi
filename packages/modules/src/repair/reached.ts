// Servisan work that reached someone (shared/reached.ts), read from the servisan and its history as
// they stand: one given on, taken back or handed over since reaches nobody any more.
import type { QueryContext, QueryPage, ReadonlyProjectionDb } from '@bolusi/core';
import { z } from 'zod';

import type { Reached, ReachedPick } from '../shared/reached.js';
import { REPAIR_OP, REPAIR_PERMISSION } from './constants.js';
import type { RepairDatabase } from './schema.js';

type Db = ReadonlyProjectionDb<RepairDatabase>;

/** What decides who holds a servisan, and how it ended. */
const HOLDER_EVENTS: readonly string[] = [
  REPAIR_OP.technicianAssigned,
  REPAIR_OP.ticketClaimed,
  REPAIR_OP.workStarted,
];
const END_EVENTS: readonly string[] = [REPAIR_OP.unrepairableMarked, REPAIR_OP.ticketCancelled];

/** Servisan given to a technician, and those a counter took in that are finished or cannot be. */
export async function ticketsReached(
  db: Db,
  tenantId: string,
  pick: ReachedPick,
): Promise<Reached[]> {
  if ('ids' in pick && pick.ids.length === 0) return [];
  let query = db
    .selectFrom('repairTickets')
    .select(['id', 'storeId', 'technicianId', 'createdBy', 'outcome'])
    .where('tenantId', '=', tenantId)
    .where('location', '=', 'in_store');
  query =
    'ids' in pick
      ? query.where('id', 'in', pick.ids)
      : query.where('storeId', '=', pick.storeId).where('updatedAt', '>=', pick.since);
  const tickets = await query.execute();
  if (tickets.length === 0) return [];
  const events = await db
    .selectFrom('repairTicketEvents')
    .select(['id', 'ticketId', 'kind', 'actorId', 'at', 'detailJson'])
    .where('tenantId', '=', tenantId)
    .where(
      'ticketId',
      'in',
      tickets.map((ticket) => ticket.id),
    )
    .where('kind', 'in', [
      ...HOLDER_EVENTS,
      ...END_EVENTS,
      REPAIR_OP.markedRepaired,
      REPAIR_OP.changeReverted,
    ])
    .orderBy('at')
    .orderBy('id')
    .execute();
  const undone = new Set(
    events.flatMap((event) =>
      event.kind === REPAIR_OP.changeReverted
        ? ((JSON.parse(event.detailJson) as { undoes?: string[] }).undoes ?? [])
        : [],
    ),
  );
  const standing = events.filter((event) => !undone.has(event.id));
  const byTicket = new Map<string, typeof standing>();
  for (const event of standing) {
    const of = byTicket.get(event.ticketId);
    if (of === undefined) byTicket.set(event.ticketId, [event]);
    else of.push(event);
  }
  const latest = (ticketId: string, kinds: readonly string[]) =>
    byTicket
      .get(ticketId)
      ?.filter((event) => kinds.includes(event.kind))
      .at(-1);
  return tickets.flatMap((ticket): Reached[] => {
    const { id, storeId } = ticket;
    if (ticket.outcome === 'repaired' || ticket.outcome === 'cancelled') {
      const repaired = ticket.outcome === 'repaired';
      const end = latest(id, repaired ? [REPAIR_OP.markedRepaired] : END_EVENTS);
      if (end === undefined || end.kind === REPAIR_OP.ticketCancelled) return [];
      return [
        {
          kind: repaired ? 'finished' : 'unrepairable',
          id,
          storeId,
          userId: ticket.createdBy,
          permission: REPAIR_PERMISSION.read,
          by: end.actorId,
          at: Number(end.at),
          change: end.id,
        },
      ];
    }
    const held = latest(id, HOLDER_EVENTS);
    if (held?.kind !== REPAIR_OP.technicianAssigned || ticket.technicianId === null) return [];
    return [
      {
        kind: 'assigned',
        id,
        storeId,
        userId: ticket.technicianId,
        permission: REPAIR_PERMISSION.work,
        by: held.actorId,
        at: Number(held.at),
        change: held.id,
      },
    ];
  });
}

/** Phones another store sent here to repair, and those it gave back to the store that sent them. */
export async function phonesReached(
  db: Db,
  tenantId: string,
  pick: ReachedPick,
): Promise<Reached[]> {
  if ('ids' in pick && pick.ids.length === 0) return [];
  let query = db
    .selectFrom('repairStoreJobs')
    .select([
      'id',
      'storeId',
      'toStoreId',
      'ticketId',
      'sentBy',
      'sentAt',
      'takenAt',
      'returnedBy',
      'returnedAt',
    ])
    .where('tenantId', '=', tenantId)
    .where('sentAt', 'is not', null)
    .where('closedAt', 'is', null)
    .where('lostAt', 'is', null);
  if ('ids' in pick) query = query.where('id', 'in', pick.ids);
  else {
    const { storeId } = pick;
    query = query.where((eb) =>
      eb.or([eb('storeId', '=', storeId), eb('toStoreId', '=', storeId)]),
    );
  }
  const since = 'ids' in pick ? 0 : pick.since;
  return (await query.execute()).flatMap((job): Reached[] => {
    if (job.sentBy === null || job.ticketId === null) return [];
    const news: Reached[] = [];
    if (job.returnedAt !== null && job.returnedBy !== null) {
      news.push({
        kind: 'phoneDone',
        id: job.ticketId,
        storeId: job.storeId,
        userId: job.sentBy,
        permission: REPAIR_PERMISSION.read,
        by: job.returnedBy,
        at: Number(job.returnedAt),
      });
    } else if (job.takenAt === null) {
      news.push({
        kind: 'phoneSent',
        id: job.id,
        storeId: job.toStoreId,
        userId: null,
        permission: REPAIR_PERMISSION.intake,
        by: job.sentBy,
        at: Number(job.sentAt),
      });
    }
    return news.filter((one) => one.at >= since && ('ids' in pick || one.storeId === pick.storeId));
  });
}

export const workReachedInput = z.object({ since: z.number().int() }).strict();

/** What reached this store since a moment, for the installed PC app. */
export const workReachedQuery = {
  name: 'workReached',
  permission: REPAIR_PERMISSION.read,
  input: workReachedInput,
  handler: async (
    { since }: z.output<typeof workReachedInput>,
    qctx: QueryContext<RepairDatabase>,
  ): Promise<QueryPage<Reached>> => {
    const pick = { storeId: qctx.storeId ?? '', since };
    const news = [
      ...(await ticketsReached(qctx.db, qctx.tenantId, pick)),
      ...(await phonesReached(qctx.db, qctx.tenantId, pick)),
    ];
    return { rows: news.filter((one) => one.at >= since), nextCursor: null };
  },
} as const;
