// What the store pays outside technicians (product-scope.md, "Servis di luar"). A job is written each
// time a phone comes back from one, with the price they ask or none yet. Paying it is a store cost in
// Kas that names the job (money's `outsideJob`), so the drawer, its limit, the owner's approval and
// the receipt's photo apply as for any other cost. A cost cancelled in Kas brings the debt back.
//
// Nothing here is stored twice: what is still to pay is the price less the costs that stand.
//
// Platform-free: the queries and figures the server and both apps share.
import type { ReadonlyProjectionDb, QueryContext, QueryPage } from '@bolusi/core';
import type { Kysely } from 'kysely';
import { z } from 'zod';

import { MONEY_PERMISSION } from '../money/constants.js';
import type { OutsideJobSource } from '../money/outside-job.js';
import type { MoneyDatabase } from '../money/schema.js';
import { chunks } from '../shared/chunks.js';
import { REPAIR_OP } from './constants.js';
import type { RepairDatabase } from './schema.js';

/**
 * Where a job stands. `unpriced`: nobody said what it costs. `owed`: some of it is still to pay.
 * `settled`: paid in full, or free. `overpaid`: more went out than they asked, which an owner sees.
 */
export type OutsideJobStage = 'unpriced' | 'owed' | 'settled' | 'overpaid';

export function outsideJobStage(job: {
  readonly price: number | null;
  readonly paid: number;
}): OutsideJobStage {
  if (job.price === null) return 'unpriced';
  if (job.paid === job.price) return 'settled';
  return job.paid < job.price ? 'owed' : 'overpaid';
}

/** One outside repair, as the servisan's own page reads it. */
export interface OutsideJob {
  readonly id: string;
  readonly technician: string;
  readonly backAt: number;
  readonly price: number | null;
  /** The price is another of the business's stores' own bill, so nobody here changes it. */
  readonly theirBill: boolean;
  /** The phone was lost, so it never came back: `backAt` is when the other store handed it on. */
  readonly lost: boolean;
}

/** One outside repair with what was paid on it. */
export interface OutsideJobMoney extends OutsideJob {
  readonly ticketId: string;
  readonly ticketNumber: string;
  readonly deviceBrand: string;
  readonly deviceModel: string;
  readonly paid: number;
  readonly stage: OutsideJobStage;
}

/** A trip out or back in a servisan's history. */
export interface TripEvent {
  readonly id: string;
  readonly kind: string;
  readonly detail: Readonly<Record<string, unknown>>;
}

/**
 * The trip out (its history entry) a phone is still on, from every trip out and back oldest first,
 * whatever order they folded in; undefined when it is here. A return names the trip it ends, so one
 * said twice by two devices ends one trip; one from an app before that ends any one of them.
 */
export function openTrip<E extends TripEvent>(events: readonly E[]): E | undefined {
  const backs = events.filter((event) => event.kind === REPAIR_OP.deviceCameBack);
  const ended = new Set(backs.map((event) => event.detail['trip']));
  const unnamed = backs.filter((event) => event.detail['trip'] === undefined).length;
  const left = events.filter(
    (event) => event.kind === REPAIR_OP.deviceSentOut && !ended.has(event.id),
  );
  return left.length > unnamed ? left.at(-1) : undefined;
}

/**
 * Which outside repair each return of these servisan is about, where two devices recorded one
 * return: a cost or a price may name either return, and only the first keeps the repair's row.
 */
export async function sameOutsideJobs(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: Scope,
  ticketIds: readonly string[],
): Promise<ReadonlyMap<string, readonly string[]>> {
  const byTrip = new Map<string, string[]>();
  for (const ids of chunks([...new Set(ticketIds)])) {
    const backs = await db
      .selectFrom('repairTicketEvents')
      .select(['id', 'detailJson'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('kind', '=', REPAIR_OP.deviceCameBack)
      .where('ticketId', 'in', ids)
      .orderBy('at')
      .orderBy('id')
      .execute();
    for (const back of backs) {
      const { trip } = JSON.parse(back.detailJson) as { trip?: string };
      if (trip !== undefined) byTrip.set(trip, [...(byTrip.get(trip) ?? []), back.id]);
    }
  }
  return new Map([...byTrip.values()].flatMap((same) => same.map((id) => [id, same] as const)));
}

type Reader = ReadonlyProjectionDb<RepairDatabase & MoneyDatabase>;
interface Scope {
  readonly tenantId: string;
  readonly storeId: string;
}

/** What was paid on each job, from the store costs that name it and stand. */
async function paidOnJobs(
  db: ReadonlyProjectionDb<MoneyDatabase>,
  scope: Scope,
  jobIds: readonly string[],
): Promise<Map<string, number>> {
  const paid = new Map<string, number>();
  for (const ids of chunks([...jobIds])) {
    const rows = await db
      .selectFrom('moneyEntries')
      .select((eb) => ['relatedEntryId', eb.fn.sum<string | number>('amount').as('amount')])
      .where('storeId', '=', scope.storeId)
      .where('kind', '=', 'cash_moved')
      .where('voidedAt', 'is', null)
      .where('relatedEntryId', 'in', ids)
      .groupBy('relatedEntryId')
      .execute();
    for (const row of rows) paid.set(row.relatedEntryId!, Number(row.amount));
  }
  return paid;
}

/** The store's outside repairs with what was paid on each, the longest back first. */
export async function outsideJobsMoney(
  db: Reader,
  scope: Scope,
  ticketId: string | null = null,
): Promise<OutsideJobMoney[]> {
  let query = db
    .selectFrom('repairOutsideJobs as j')
    .innerJoin('repairTickets as t', 't.id', 'j.ticketId')
    .select([
      'j.id',
      'j.ticketId',
      'j.technician',
      'j.backAt',
      'j.price',
      'j.storeJobId',
      't.ticketNumber',
      't.deviceBrand',
      't.deviceModel',
    ])
    .where('j.tenantId', '=', scope.tenantId)
    .where('j.storeId', '=', scope.storeId);
  if (ticketId !== null) query = query.where('j.ticketId', '=', ticketId);
  const rows = await query.orderBy('j.backAt').orderBy('j.id').execute();
  const same = await sameOutsideJobs(
    db as unknown as ReadonlyProjectionDb<RepairDatabase>,
    scope,
    rows.map((row) => row.ticketId),
  );
  // Paid while the phone was recorded lost, a cost names the other store's job itself.
  const namesOf = ({ id, storeJobId }: (typeof rows)[number]) => [
    ...new Set([...(same.get(id) ?? [id]), ...(storeJobId === null ? [] : [storeJobId])]),
  ];
  const paid = await paidOnJobs(
    db as unknown as ReadonlyProjectionDb<MoneyDatabase>,
    scope,
    rows.flatMap(namesOf),
  );
  return rows.map((row) => {
    const price = row.price === null ? null : Number(row.price);
    const money = {
      price,
      paid: namesOf(row).reduce((sum, id) => sum + (paid.get(id) ?? 0), 0),
    };
    return {
      id: row.id,
      ticketId: row.ticketId,
      ticketNumber: row.ticketNumber,
      deviceBrand: row.deviceBrand,
      deviceModel: row.deviceModel,
      technician: row.technician,
      backAt: Number(row.backAt),
      ...money,
      stage: outsideJobStage(money),
      theirBill: row.storeJobId !== null,
      lost: row.storeJobId === row.id,
    };
  });
}

/**
 * What outside technicians ask for their repairs on each servisan, paid or not: 0 when it never went
 * out, null while a price is not said yet.
 */
export async function outsideCosts(
  db: ReadonlyProjectionDb<RepairDatabase>,
  scope: Scope,
  ticketIds: readonly string[],
): Promise<Map<string, number | null>> {
  const costs = new Map<string, number | null>();
  for (const ids of chunks([...new Set(ticketIds)])) {
    const rows = await db
      .selectFrom('repairOutsideJobs')
      .select(['ticketId', 'price'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('ticketId', 'in', ids)
      .execute();
    for (const { ticketId, price } of rows) {
      const before = costs.get(ticketId);
      costs.set(ticketId, before === null || price === null ? null : (before ?? 0) + Number(price));
    }
  }
  return costs;
}

export const outsideJobsInput = z
  .object({
    /** One servisan's; without it, every job of the store with something left to do. */
    ticketId: z.string().min(1).nullable().default(null),
  })
  .strict();

/** The outside repairs of one servisan, or the store's still to price, pay or look at. */
export const outsideJobsQuery = {
  name: 'outsideJobs',
  permission: MONEY_PERMISSION.read,
  input: outsideJobsInput,
  handler: async (
    input: z.output<typeof outsideJobsInput>,
    qctx: QueryContext<RepairDatabase>,
  ): Promise<QueryPage<OutsideJobMoney>> => {
    const rows = await outsideJobsMoney(
      qctx.db as unknown as Reader,
      { tenantId: qctx.tenantId, storeId: qctx.storeId ?? '' },
      input.ticketId,
    );
    return {
      rows: input.ticketId === null ? rows.filter((row) => row.stage !== 'settled') : rows,
      nextCursor: null,
    };
  },
} as const;

export const outsidePaymentsInput = z.object({ entryIds: z.array(z.string()).max(500) }).strict();

/** The outside repair a store cost paid: who did it, and the servisan it was for. */
export interface OutsidePaymentRow {
  readonly entryId: string;
  readonly technician: string;
  readonly ticketId: string;
  readonly ticketNumber: string;
}

/**
 * Which outside repair each store cost paid, for Kas, whose records name only the return it was paid
 * on: either one, where two devices recorded the same return.
 */
export const outsidePaymentsQuery = {
  name: 'outsidePayments',
  permission: MONEY_PERMISSION.read,
  input: outsidePaymentsInput,
  handler: async (
    { entryIds }: z.output<typeof outsidePaymentsInput>,
    qctx: QueryContext<RepairDatabase>,
  ): Promise<QueryPage<OutsidePaymentRow>> => {
    const paid =
      entryIds.length === 0
        ? []
        : await (qctx.db as unknown as Reader)
            .selectFrom('moneyEntries as e')
            .innerJoin('repairTicketEvents as back', 'back.id', 'e.relatedEntryId')
            .innerJoin('repairTickets as t', 't.id', 'back.ticketId')
            .select(['e.id as entryId', 'back.detailJson', 'back.ticketId', 't.ticketNumber'])
            .where('back.kind', '=', REPAIR_OP.deviceCameBack)
            .where('e.tenantId', '=', qctx.tenantId)
            .where('e.storeId', '=', qctx.storeId ?? '')
            .where('e.kind', '=', 'cash_moved')
            .where('e.id', 'in', entryIds)
            .execute();
    return {
      rows: paid.map(({ detailJson, ...row }) => ({
        ...row,
        technician: (JSON.parse(detailJson) as { from: string }).from,
      })),
      nextCursor: null,
    };
  },
} as const;

/**
 * Repair's word to the money ledger on the job a store cost pays (money outside-job.ts): any return
 * recorded with who had the phone, the second of one trip too, since its cash left the drawer; or a
 * job sent to another store, whose bill for a phone since lost names no return.
 */
export const repairOutsideJobSource: OutsideJobSource = {
  exists: async (db, { tenantId, storeId, jobId }) => {
    const repair = db as unknown as Kysely<RepairDatabase>;
    const back = await repair
      .selectFrom('repairTicketEvents')
      .select('detailJson')
      .where('id', '=', jobId)
      .where('kind', '=', REPAIR_OP.deviceCameBack)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .executeTakeFirst();
    if (back !== undefined) return 'from' in (JSON.parse(back.detailJson) as object);
    const sent = await repair
      .selectFrom('repairStoreJobs')
      .select('id')
      .where('id', '=', jobId)
      .where('tenantId', '=', tenantId)
      .where('storeId', '=', storeId)
      .where('ticketId', 'is not', null)
      .executeTakeFirst();
    return sent !== undefined;
  },
};
