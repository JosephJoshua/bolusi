// A repair done by another of the business's stores (product-scope.md, "Servis di luar"). The first
// store sends the phone and keeps its customer; the other takes it in as a servisan of its own, whose
// customer is the first store, so its queue, parts, technician's commission and payment are the usual
// ones. What that servisan comes to is what the first store owes for the repair.
//
// Both stores hold the row. Each op fills in only its own columns, on a row either may have started,
// so the order the two stores' devices sync in changes nothing.
import type {
  ProjectionApplier,
  ProjectionOperation,
  ProjectionTableManifest,
  QueryContext,
  QueryPage,
  ReadonlyProjectionDb,
} from '@bolusi/core';
import { z } from 'zod';

import { REPAIR_OP, REPAIR_PERMISSION, REPAIR_STORE_JOB_ENTITY } from './constants.js';
import { warrantyUntil, type RecordedRepairType } from './intake-options.js';
import type { RepairDatabase, RepairStoreJobsTable } from './schema.js';

export const repairStoreJobsTable: ProjectionTableManifest = {
  columns: {
    id: 'text',
    tenant_id: 'text',
    store_id: 'text',
    to_store_id: 'text',
    ticket_id: 'text',
    ticket_number: 'text',
    device_brand: 'text',
    device_model: 'text',
    device_color: 'text',
    device_imei: 'text',
    device_passcode: 'text',
    complaint: 'text',
    note: 'text',
    sent_by: 'text',
    sent_at: 'integer',
    claim_of: 'text',
    taken_ticket_id: 'text',
    taken_by: 'text',
    taken_at: 'integer',
    price: 'integer',
    repaired: 'integer',
    returned_by: 'text',
    returned_at: 'integer',
    lost_at: 'integer',
    closed_by: 'text',
    closed_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: REPAIR_STORE_JOB_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 2,
};

type Db = Parameters<ProjectionApplier<RepairDatabase>>[0];
type Says = Partial<
  Omit<RepairStoreJobsTable, 'id' | 'tenantId' | 'storeId' | 'toStoreId' | 'price' | 'repaired'>
>;

/** The two stores of a job an op of either is about. */
interface JobStores {
  readonly storeId: string;
  readonly toStoreId: string;
}

async function say(db: Db, op: ProjectionOperation, stores: JobStores, says: Says): Promise<void> {
  await db
    .insertInto('repairStoreJobs')
    .values({ id: op.entityId, tenantId: op.tenantId, ...stores, ...says })
    .onConflict((oc) => oc.column('id').doUpdateSet({ id: op.entityId, ...says }))
    .execute();
}

function payloadOf<T>(op: ProjectionOperation): T {
  return op.payload as unknown as T;
}

export const storeJobSentApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const payload = payloadOf<{
    toStoreId: string;
    ticketId: string;
    ticketNumber: string;
    device: {
      brand: string;
      model: string;
      color: string;
      imei: string | null;
      passcode: string | null;
    };
    complaint: string;
    note: string;
    claimOf?: string | null;
  }>(op);
  await say(
    db,
    op,
    { storeId: op.storeId ?? '', toStoreId: payload.toStoreId },
    {
      ticketId: payload.ticketId,
      ticketNumber: payload.ticketNumber,
      deviceBrand: payload.device.brand,
      deviceModel: payload.device.model,
      deviceColor: payload.device.color,
      deviceImei: payload.device.imei,
      devicePasscode: payload.device.passcode,
      complaint: payload.complaint,
      note: payload.note,
      claimOf: payload.claimOf ?? null,
      sentBy: op.userId,
      sentAt: op.timestamp,
    },
  );
  await billOutsideJob(db, op.entityId);
};

export const storeJobTakenApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { fromStoreId, ticketId } = payloadOf<{ fromStoreId: string; ticketId: string }>(op);
  await say(
    db,
    op,
    { storeId: fromStoreId, toStoreId: op.storeId ?? '' },
    { takenTicketId: ticketId, takenBy: op.userId, takenAt: op.timestamp },
  );
};

/** What the other store charges, from the latest time it gave the phone back. */
export const storeJobReturnedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { fromStoreId, price, repaired } = payloadOf<{
    fromStoreId: string;
    price: number;
    repaired: boolean;
  }>(op);
  await say(db, op, { storeId: fromStoreId, toStoreId: op.storeId ?? '' }, {});
  await db
    .updateTable('repairStoreJobs')
    .set({
      price,
      repaired: repaired ? 1 : 0,
      returnedBy: op.userId,
      returnedAt: op.timestamp,
      lostAt: null,
    })
    .where('id', '=', op.entityId)
    .where((eb) => eb.or([eb('returnedAt', 'is', null), eb('returnedAt', '<=', op.timestamp)]))
    .execute();
  await billOutsideJob(db, op.entityId);
};

/** The other store has the phone again after giving it back, or lost it: it bills nothing. */
export const storeJobWithdrawnApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { fromStoreId, lost } = payloadOf<{ fromStoreId: string; lost: boolean }>(op);
  await say(db, op, { storeId: fromStoreId, toStoreId: op.storeId ?? '' }, {});
  await db
    .updateTable('repairStoreJobs')
    .set({
      price: null,
      repaired: null,
      returnedBy: null,
      returnedAt: null,
      lostAt: lost ? op.timestamp : null,
    })
    .where('id', '=', op.entityId)
    .where((eb) => eb.or([eb('returnedAt', 'is', null), eb('returnedAt', '<=', op.timestamp)]))
    .execute();
  await billOutsideJob(db, op.entityId);
};

/** The first store owes what the other bills, on its repair of that trip once the phone is back. */
async function billOutsideJob(db: Db, storeJobId: string): Promise<void> {
  const trips = await db
    .selectFrom('repairOutsideJobs')
    .select('id')
    .where('storeJobId', '=', storeJobId)
    .execute();
  for (const { id } of trips) await settleOutsidePrice(db, id);
  const job = await db
    .selectFrom('repairStoreJobs')
    .select(['storeId', 'ticketId'])
    .where('id', '=', storeJobId)
    .executeTakeFirst();
  if (job !== undefined && job.ticketId !== null) {
    await settleLostBills(db, job.ticketId, job.storeId);
  }
}

/**
 * A phone recorded lost (HP hilang) while another store had it never comes back, so no return says
 * what that store's work costs: its bill alone does. The repair then has the store job's own id. A
 * return another device recorded of the same trip says it instead.
 */
export async function settleLostBills(db: Db, ticketId: string, storeId: string): Promise<void> {
  const jobs = await db
    .selectFrom('repairStoreJobs')
    .select(['id', 'tenantId', 'sentAt', 'price', 'returnedBy', 'returnedAt'])
    .where('ticketId', '=', ticketId)
    .where('storeId', '=', storeId)
    .execute();
  if (jobs.length === 0) return;
  const ticket = await db
    .selectFrom('repairTickets')
    .select('location')
    .where('id', '=', ticketId)
    .where('storeId', '=', storeId)
    .executeTakeFirst();
  const trips = (
    await db
      .selectFrom('repairTicketEvents')
      .select(['id', 'kind', 'at', 'detailJson'])
      .where('ticketId', '=', ticketId)
      .where('storeId', '=', storeId)
      .where('kind', 'in', [REPAIR_OP.deviceSentOut, REPAIR_OP.deviceCameBack])
      .orderBy('at')
      .orderBy('id')
      .execute()
  ).map((event) => ({
    ...event,
    detail: JSON.parse(event.detailJson) as { sentTo?: string; trip?: string },
  }));
  // A return says which trip it ended; one an older app signed does not, and ended the earliest left.
  const backs = trips.filter((event) => event.kind === REPAIR_OP.deviceCameBack);
  const named = new Set(backs.map((back) => back.detail.trip));
  const unnamed = backs.filter((back) => back.detail.trip === undefined).length;
  const open = trips
    .filter((event) => event.kind === REPAIR_OP.deviceSentOut && !named.has(event.id))
    .slice(unnamed);
  await db
    .deleteFrom('repairOutsideJobs')
    .where('ticketId', '=', ticketId)
    .where('storeId', '=', storeId)
    .where(
      'id',
      'in',
      jobs.map((job) => job.id),
    )
    .execute();
  if (ticket?.location !== 'lost') return;
  for (const job of jobs) {
    const out = open.find((trip) => Number(trip.at) === Number(job.sentAt));
    if (out === undefined) continue;
    if (job.price === null || job.returnedBy === null || job.returnedAt === null) continue;
    await db
      .insertInto('repairOutsideJobs')
      .values({
        id: job.id,
        tenantId: job.tenantId,
        storeId,
        ticketId,
        technician: out.detail.sentTo ?? '',
        backBy: job.returnedBy,
        backAt: job.returnedAt,
        price: job.price,
        storeJobId: job.id,
      })
      .execute();
  }
}

/** The returns that say what return `id` says: itself, and others of the trip it names, by time. */
export async function returnsLike(db: Db, ticketId: string, storeId: string, id: string) {
  const backs = (
    await db
      .selectFrom('repairTicketEvents')
      .select(['id', 'actorId', 'at', 'detailJson'])
      .where('ticketId', '=', ticketId)
      .where('storeId', '=', storeId)
      .where('kind', '=', REPAIR_OP.deviceCameBack)
      .orderBy('at')
      .orderBy('id')
      .execute()
  ).map((back) => ({
    id: back.id,
    actorId: back.actorId,
    at: Number(back.at),
    ...(JSON.parse(back.detailJson) as { from: string; amount?: number; trip?: string }),
  }));
  const trip = backs.find((back) => back.id === id)?.trip;
  return backs.filter((back) => back.id === id || (trip !== undefined && back.trip === trip));
}

/**
 * What one outside repair costs, from everything said of it and of the returns that say the same:
 * another store's own bill, else the latest price typed, else the one it came back with. A phone
 * whose clock runs behind signs its price before the trip it is about, so that may fold first.
 */
export async function settleOutsidePrice(db: Db, jobId: string): Promise<void> {
  const back = await db
    .selectFrom('repairTicketEvents')
    .select(['ticketId', 'storeId'])
    .where('id', '=', jobId)
    .executeTakeFirst();
  if (back === undefined) return;
  const { ticketId, storeId } = back;
  const backs = await returnsLike(db, ticketId, storeId, jobId);
  const ids = backs.map(({ id }) => id);
  if (ids.length === 0) return;
  const typed = (
    await db
      .selectFrom('repairTicketEvents')
      .select('detailJson')
      .where('ticketId', '=', ticketId)
      .where('storeId', '=', storeId)
      .where('kind', '=', REPAIR_OP.outsidePriced)
      .orderBy('at')
      .orderBy('id')
      .execute()
  )
    .map((event) => JSON.parse(event.detailJson) as { jobId: string; amount: number })
    .filter((said) => ids.includes(said.jobId))
    .at(-1);
  const job = await db
    .selectFrom('repairOutsideJobs')
    .select('storeJobId')
    .where('id', 'in', ids)
    .executeTakeFirst();
  const billed = job?.storeJobId == null ? null : await storeJobPrice(db, job.storeJobId);
  const cameWith = backs.filter(({ amount }) => amount !== undefined).at(-1)?.amount;
  await db
    .updateTable('repairOutsideJobs')
    .set({ price: billed ?? typed?.amount ?? cameWith ?? null })
    .where('id', 'in', ids)
    .where('ticketId', '=', ticketId)
    .where('storeId', '=', storeId)
    .execute();
}

export const storeJobClosedApplier: ProjectionApplier<RepairDatabase> = async (db, op) => {
  const { toStoreId } = payloadOf<{ toStoreId: string }>(op);
  await say(db, op, { storeId: op.storeId ?? '', toStoreId }, {});
  // Two devices may both have recorded the phone back: the first of them closed it.
  await db
    .updateTable('repairStoreJobs')
    .set({ closedBy: op.userId, closedAt: op.timestamp })
    .where('id', '=', op.entityId)
    .where((eb) => eb.or([eb('closedAt', 'is', null), eb('closedAt', '>', op.timestamp)]))
    .execute();
};

/** What the other store charged for a job; null until it gives the phone back. */
export async function storeJobPrice(
  db: ReadonlyProjectionDb<RepairDatabase>,
  jobId: string,
): Promise<number | null> {
  const row = await db
    .selectFrom('repairStoreJobs')
    .select('price')
    .where('id', '=', jobId)
    .executeTakeFirst();
  return row?.price == null ? null : Number(row.price);
}

interface TicketAt {
  readonly tenantId: string;
  readonly storeId: string;
  readonly ticketId: string;
}

/** Where a phone this store sent to another of its stores stands. */
export interface StoreJobOut {
  readonly id: string;
  readonly toStoreId: string;
  readonly takenAt: number | null;
  readonly returnedAt: number | null;
  /** When the other store recorded the phone lost; null while it did not. */
  readonly lostAt: number | null;
  /** What the other store charges; null until it gives the phone back. */
  readonly price: number | null;
  readonly repaired: boolean | null;
}

/**
 * What a phone taken back costs: what the outside technician asks (`asked`). Another store's price is
 * its own bill, never typed here: none yet while it repairs, and nothing for a phone it never took
 * in, until a bill of theirs says otherwise.
 */
export function takenBackPrice(
  storeJob: Pick<StoreJobOut, 'takenAt' | 'returnedAt'> | null,
  asked: number | null,
): number | null {
  if (storeJob === null) return asked;
  return storeJob.takenAt === null && storeJob.returnedAt === null ? 0 : null;
}

/**
 * The job of a servisan whose phone is at another store now; null when it is at none. With `sentAt`,
 * only the job of the trip that left then (both are recorded at one time): one another device's trip
 * overtook says nothing of who has the phone.
 */
export async function openStoreJob(
  db: ReadonlyProjectionDb<RepairDatabase>,
  { tenantId, storeId, ticketId }: TicketAt,
  sentAt?: number | null,
): Promise<StoreJobOut | null> {
  if (sentAt === null) return null;
  let query = db
    .selectFrom('repairStoreJobs')
    .select(['id', 'toStoreId', 'takenAt', 'returnedAt', 'lostAt', 'price', 'repaired'])
    .where('ticketId', '=', ticketId)
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('closedAt', 'is', null);
  if (sentAt !== undefined) query = query.where('sentAt', '=', sentAt);
  const row = await query.orderBy('sentAt', 'desc').executeTakeFirst();
  if (row === undefined) return null;
  return {
    id: row.id,
    toStoreId: row.toStoreId,
    takenAt: row.takenAt === null ? null : Number(row.takenAt),
    returnedAt: row.returnedAt === null ? null : Number(row.returnedAt),
    lostAt: row.lostAt === null ? null : Number(row.lostAt),
    price: row.price === null ? null : Number(row.price),
    repaired: row.repaired === null ? null : Number(row.repaired) === 1,
  };
}

/** The other store's phone a servisan of this store is about. */
export interface StoreJobHere {
  readonly id: string;
  readonly fromStoreId: string;
  /** The first store's own number for it; null until its record of sending it is here. */
  readonly ticketNumber: string | null;
  /** When the first store closed it: its phone is back there, or recorded as lost. */
  readonly closedAt: number | null;
}

/** The job a servisan of this store was opened for; null for a customer's own phone. */
export async function storeJobHere(
  db: ReadonlyProjectionDb<RepairDatabase>,
  { tenantId, storeId, ticketId }: TicketAt,
): Promise<StoreJobHere | null> {
  const row = await db
    .selectFrom('repairStoreJobs')
    .select(['id', 'storeId', 'ticketNumber', 'closedAt'])
    .where('takenTicketId', '=', ticketId)
    .where('tenantId', '=', tenantId)
    .where('toStoreId', '=', storeId)
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        id: row.id,
        fromStoreId: row.storeId,
        ticketNumber: row.ticketNumber,
        closedAt: row.closedAt === null ? null : Number(row.closedAt),
      };
}

/** A phone another store sent here, not taken in yet. */
export interface StoreJobRow {
  readonly id: string;
  readonly fromStoreId: string;
  readonly ticketNumber: string;
  readonly deviceBrand: string;
  readonly deviceModel: string;
  readonly deviceColor: string;
  readonly deviceImei: string | null;
  readonly devicePasscode: string | null;
  readonly complaint: string;
  readonly note: string;
  readonly sentAt: number;
  /** That store as this store's customer, from an earlier phone of theirs; null the first time. */
  readonly customerId: string | null;
  /** This store's own repair the phone comes back from, with its warranty's end; null for none. */
  readonly claimOf: {
    readonly ticketId: string;
    readonly customerId: string;
    readonly ticketNumber: string;
    readonly warrantyUntil: number;
  } | null;
}

/** What the job of a servisan opened for another store says of it so far; null for any other. */
export async function storeJobSaid(
  db: ReadonlyProjectionDb<RepairDatabase>,
  { tenantId, storeId, ticketId }: TicketAt,
) {
  const row = await db
    .selectFrom('repairStoreJobs')
    .select(['id', 'storeId', 'price', 'repaired', 'returnedAt', 'lostAt'])
    .where('takenTicketId', '=', ticketId)
    .where('tenantId', '=', tenantId)
    .where('toStoreId', '=', storeId)
    .where('sentAt', 'is not', null)
    .executeTakeFirst();
  return row === undefined
    ? null
    : {
        id: row.id,
        fromStoreId: row.storeId,
        price: row.price === null ? null : Number(row.price),
        repaired: row.repaired === null ? null : Number(row.repaired) === 1,
        returned: row.returnedAt !== null,
        lost: row.lostAt !== null,
      };
}

export const storeJobsInput = z.object({}).strict();

/** The phones other stores sent here that nobody took in yet, the longest on their way first. */
export const storeJobsQuery = {
  name: 'storeJobs',
  permission: REPAIR_PERMISSION.read,
  input: storeJobsInput,
  handler: async (
    _input: z.output<typeof storeJobsInput>,
    qctx: QueryContext<RepairDatabase>,
  ): Promise<QueryPage<StoreJobRow>> => {
    const storeId = qctx.storeId ?? '';
    const rows = await qctx.db
      .selectFrom('repairStoreJobs')
      .selectAll()
      .where('tenantId', '=', qctx.tenantId)
      .where('toStoreId', '=', storeId)
      .where('sentAt', 'is not', null)
      .where('takenAt', 'is', null)
      .where('closedAt', 'is', null)
      .orderBy('sentAt')
      .orderBy('id')
      .execute();
    const customers = new Map<string, string>();
    if (rows.length > 0) {
      const earlier = await qctx.db
        .selectFrom('repairStoreJobs as j')
        .innerJoin('repairTickets as t', 't.id', 'j.takenTicketId')
        .select(['j.storeId', 't.customerId'])
        .where('j.tenantId', '=', qctx.tenantId)
        .where('j.toStoreId', '=', storeId)
        .where('t.storeId', '=', storeId)
        .orderBy('j.takenAt')
        .execute();
      for (const row of earlier) customers.set(row.storeId, row.customerId);
    }
    const claims = await claimsUnderWarranty(qctx, storeId, rows);
    return {
      rows: rows.map((row) => ({
        id: row.id,
        fromStoreId: row.storeId,
        ticketNumber: row.ticketNumber ?? '',
        deviceBrand: row.deviceBrand ?? '',
        deviceModel: row.deviceModel ?? '',
        deviceColor: row.deviceColor ?? '',
        deviceImei: row.deviceImei,
        devicePasscode: row.devicePasscode,
        complaint: row.complaint ?? '',
        note: row.note ?? '',
        sentAt: Number(row.sentAt),
        customerId: customers.get(row.storeId) ?? null,
        claimOf: claims.get(row.id) ?? null,
      })),
      nextCursor: null,
    };
  },
} as const;

/** The servisan opened here for another store's phone, by the job it was taken in for. */
export interface TakenStoreJob {
  readonly id: string;
  readonly ticketId: string;
  /** When its own store recorded the phone back or lost; null while it has not. */
  readonly closedAt: number | null;
}

export const takenStoreJobsInput = z.object({ ids: z.array(z.string().min(1)).max(200) }).strict();

/** The servisan of the jobs named, for the flags an owner reads by job. */
export const takenStoreJobsQuery = {
  name: 'takenStoreJobs',
  permission: REPAIR_PERMISSION.read,
  input: takenStoreJobsInput,
  handler: async (
    { ids }: z.output<typeof takenStoreJobsInput>,
    qctx: QueryContext<RepairDatabase>,
  ): Promise<QueryPage<TakenStoreJob>> => {
    const rows =
      ids.length === 0
        ? []
        : await qctx.db
            .selectFrom('repairStoreJobs')
            .select(['id', 'takenTicketId', 'closedAt'])
            .where('tenantId', '=', qctx.tenantId)
            .where('toStoreId', '=', qctx.storeId ?? '')
            .where('id', 'in', ids)
            .execute();
    return {
      rows: rows.flatMap((row) =>
        row.takenTicketId === null
          ? []
          : [
              {
                id: row.id,
                ticketId: row.takenTicketId,
                closedAt: row.closedAt === null ? null : Number(row.closedAt),
              },
            ],
      ),
      nextCursor: null,
    };
  },
} as const;

/**
 * This store's own finished repairs that phones on their way here come back from: the first store's
 * claim names its earlier servisan, whose repair this store did. Only one with a warranty that no
 * claim holds in the store; whoever takes it in sees whether the warranty still runs.
 */
async function claimsUnderWarranty(
  { db, tenantId }: QueryContext<RepairDatabase>,
  storeId: string,
  jobs: readonly { readonly id: string; readonly claimOf: string | null }[],
): Promise<Map<string, NonNullable<StoreJobRow['claimOf']>>> {
  const claims = new Map<string, NonNullable<StoreJobRow['claimOf']>>();
  for (const job of jobs) {
    if (job.claimOf === null) continue;
    const repaired = await db
      .selectFrom('repairStoreJobs as j')
      .innerJoin('repairTickets as t', 't.id', 'j.takenTicketId')
      .select(['t.id', 't.customerId', 't.ticketNumber', 't.repairTypesJson', 't.returnedAt'])
      .where('j.tenantId', '=', tenantId)
      .where('j.toStoreId', '=', storeId)
      .where('j.ticketId', '=', job.claimOf)
      .where('t.storeId', '=', storeId)
      .where('t.outcome', '=', 'repaired')
      .where('t.location', '=', 'returned')
      .where('t.claimOfTicketId', 'is', null)
      .orderBy('t.returnedAt', 'desc')
      .executeTakeFirst();
    if (repaired === undefined) continue;
    const until = warrantyUntil(
      JSON.parse(repaired.repairTypesJson) as RecordedRepairType[],
      repaired.returnedAt === null ? null : Number(repaired.returnedAt),
    );
    const claimed = await db
      .selectFrom('repairTickets')
      .select('id')
      .where('claimOfTicketId', '=', repaired.id)
      .where('location', '=', 'in_store')
      .executeTakeFirst();
    if (until === null || claimed !== undefined) continue;
    claims.set(job.id, {
      ticketId: repaired.id,
      customerId: repaired.customerId,
      ticketNumber: repaired.ticketNumber,
      warrantyUntil: until,
    });
  }
  return claims;
}
