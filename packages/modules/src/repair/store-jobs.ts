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

import { REPAIR_PERMISSION, REPAIR_STORE_JOB_ENTITY } from './constants.js';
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
    taken_ticket_id: 'text',
    taken_by: 'text',
    taken_at: 'integer',
    price: 'integer',
    repaired: 'integer',
    returned_by: 'text',
    returned_at: 'integer',
    closed_by: 'text',
    closed_at: 'integer',
  },
  primaryKey: ['id'],
  entityType: REPAIR_STORE_JOB_ENTITY,
  entityIdColumn: 'id',
  projectionVersion: 1,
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
      sentBy: op.userId,
      sentAt: op.timestamp,
    },
  );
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
    })
    .where('id', '=', op.entityId)
    .where((eb) => eb.or([eb('returnedAt', 'is', null), eb('returnedAt', '<=', op.timestamp)]))
    .execute();
  const said = await storeJobPrice(db, op.entityId);
  await db
    .updateTable('repairOutsideJobs')
    .set({ price: said })
    .where('storeJobId', '=', op.entityId)
    .execute();
};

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

/** The job of a servisan whose phone is at another store now; null when it is at none. */
export async function openStoreJob(
  db: ReadonlyProjectionDb<RepairDatabase>,
  { tenantId, storeId, ticketId }: TicketAt,
): Promise<StoreJobOut | null> {
  const row = await db
    .selectFrom('repairStoreJobs')
    .select(['id', 'toStoreId', 'takenAt', 'returnedAt', 'price', 'repaired'])
    .where('ticketId', '=', ticketId)
    .where('tenantId', '=', tenantId)
    .where('storeId', '=', storeId)
    .where('closedAt', 'is', null)
    .orderBy('sentAt', 'desc')
    .executeTakeFirst();
  if (row === undefined) return null;
  return {
    id: row.id,
    toStoreId: row.toStoreId,
    takenAt: row.takenAt === null ? null : Number(row.takenAt),
    returnedAt: row.returnedAt === null ? null : Number(row.returnedAt),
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
      })),
      nextCursor: null,
    };
  },
} as const;
