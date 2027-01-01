// The least and most commission a paying device can have read as owed (rules.ts `paidRule`).
//
// A payout made on a device that had not heard of a change elsewhere stands at what that device
// showed, because the cash is handed over. Any other figure is one nobody was shown, so a changed
// app sent it. The server cannot see what the device showed, only which changes it may have missed:
// those of other devices that arrived after it last heard. Everything they did not touch it read as
// the server does. What they touched it may have read either way:
//
// - a servisan or sale: earning nothing, or at most the highest rate ever set, on all the money that
//   came in on it (it earns only once paid in full, so its profit is never more than that);
// - a change by hand, or a payout made or cancelled: there or not.
//
// Work the server refused counts for nothing here (Joseph 2026-12-24): a changed app could send
// refused work to raise its own limit.
import type { Kysely } from 'kysely';

import type { SignedOperation } from '@bolusi/schemas';

import { PART_USE_KINDS } from '../inventory/constants.js';
import { byTime, type ConsignmentTerm } from '../inventory/cost.js';
import { costedItems, type CostedMovement } from '../inventory/use-costs.js';
import { SYSTEM_ACCOUNT } from '../money/constants.js';
import { REPAIR_DOCUMENT_KIND } from '../repair/money-document.js';
import { percentStored } from './constants.js';
import { REPAIR_OP } from '../repair/constants.js';
import { finishedRepairs } from '../repair/paid-work.js';
import { SALE_SINK_KIND, SALES_DOCUMENT_KIND } from '../sales/constants.js';
import { chunks } from '../shared/chunks.js';
import {
  commissionOn,
  earnedSales,
  earnedServisan,
  type CommissionDb,
  type PayScope,
} from './commission.js';

export interface CommissionRange {
  readonly least: number;
  readonly most: number;
}

/** The server's op log, as far as the limit reads it. */
interface ArrivalDatabase {
  readonly operations: {
    readonly id: string;
    readonly tenantId: string;
    readonly storeId: string | null;
    readonly deviceId: string;
    readonly entityId: string;
    readonly type: string;
    readonly receivedAt: string | number | bigint;
  };
}

/** The changes a device may have missed, by their own ids and by the records they are about. */
interface Missed {
  readonly ops: ReadonlySet<string>;
  readonly records: ReadonlySet<string>;
}

async function missedBy(
  db: CommissionDb,
  op: SignedOperation,
  deviceSyncedAt: number,
): Promise<Missed> {
  const rows = await (db as unknown as Kysely<ArrivalDatabase>)
    .selectFrom('operations')
    .select(['id', 'entityId'])
    .where('tenantId', '=', op.tenantId)
    .where((eb) =>
      eb.or([
        eb('storeId', 'is', null),
        eb('storeId', '=', op.storeId ?? ''),
        // What another store of the business charges for a phone this one sent it, or took back.
        eb('type', 'in', [REPAIR_OP.storeJobReturned, REPAIR_OP.storeJobWithdrawn]),
      ]),
    )
    .where('deviceId', '!=', op.deviceId)
    .where('receivedAt', '>', deviceSyncedAt)
    .execute();
  return {
    ops: new Set(rows.map((row) => row.id)),
    records: new Set(rows.map((row) => row.entityId)),
  };
}

/** One servisan or sale that may earn the person commission. */
interface Job {
  readonly id: string;
  /** When it was done: the handover (null while the phone is here), or the sale. */
  readonly doneAt: number | null;
  /** The commission the server counts for it now. */
  readonly now: number;
}

/** The jobs of one kind, and what names them in Kas and in stock. */
interface JobKind {
  readonly documentKind: string;
  readonly useKind: string;
  readonly jobs: readonly Job[];
  readonly rates: readonly RateSet[];
}

interface RateSet {
  readonly id: string;
  readonly at: number;
  readonly percent: number | null;
}

interface JobMoney {
  /** All that came in on it, whatever was given back or cancelled since. */
  paidIn: number;
  lastPaidAt: number;
  missed: boolean;
}

const REVENUE_ACCOUNTS: readonly string[] = [
  SYSTEM_ACCOUNT.serviceRevenue,
  SYSTEM_ACCOUNT.salesRevenue,
  SYSTEM_ACCOUNT.revenueAdjustment,
];

/** What came in on each job. A reduction also credits the bill, but debits revenue as much. */
async function moneyOf(
  db: CommissionDb,
  scope: PayScope,
  kind: JobKind,
  missed: Missed,
): Promise<Map<string, JobMoney>> {
  const out = new Map<string, JobMoney>();
  for (const ids of chunks(kind.jobs.map((job) => job.id))) {
    const lines = await db
      .selectFrom('moneyLines')
      .select(['documentId', 'entryId', 'account', 'debit', 'credit', 'at'])
      .where('storeId', '=', scope.storeId)
      .where('documentKind', '=', kind.documentKind)
      .where('documentId', 'in', ids)
      .execute();
    for (const line of lines) {
      const money = out.get(line.documentId!) ?? { paidIn: 0, lastPaidAt: 0, missed: false };
      if (line.account === SYSTEM_ACCOUNT.receivable && Number(line.credit) > 0) {
        money.paidIn += Number(line.credit);
        money.lastPaidAt = Math.max(money.lastPaidAt, Number(line.at));
      }
      if (REVENUE_ACCOUNTS.includes(line.account)) money.paidIn -= Number(line.debit);
      money.missed ||= missed.records.has(line.entryId);
      out.set(line.documentId!, money);
    }
  }
  return out;
}

/**
 * From when on a part's cost may have read otherwise: the earliest movement a missed change made,
 * priced or took back; from the start for a change of its Titip jual terms. Infinity when none did.
 */
function costMovedFrom(
  rows: readonly CostedMovement[],
  terms: readonly ConsignmentTerm[],
  missed: Missed,
): number {
  if (terms.some((term) => missed.ops.has(term.id))) return -Infinity;
  const touched = rows.filter((row) => missed.records.has(row.id));
  // A receipt taken back never moved the average, so its reversal counts from the receipt.
  const uses = new Set(touched.flatMap((row) => (row.useId === null ? [] : [row.useId])));
  const [first] = [
    ...touched,
    ...rows.filter((row) => row.useId !== null && uses.has(row.useId)),
  ].sort(byTime);
  return first?.at ?? Infinity;
}

/** The jobs whose parts or goods may have cost otherwise on the paying device. */
async function costMoved(
  db: CommissionDb,
  scope: PayScope,
  kind: JobKind,
  missed: Missed,
): Promise<Set<string>> {
  const jobs = new Set(kind.jobs.map((job) => job.id));
  const itemIds = new Set<string>();
  for (const ids of chunks([...jobs])) {
    const used = await db
      .selectFrom('inventoryMovements')
      .select('itemId')
      .distinct()
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('useKind', '=', kind.useKind)
      .where('useId', 'in', ids)
      .execute();
    for (const row of used) itemIds.add(row.itemId);
  }
  const out = new Set<string>();
  for (const { rows, terms } of (await costedItems(db, scope, [...itemIds])).values()) {
    const from = costMovedFrom(rows, terms, missed);
    for (const row of rows) {
      if (row.at >= from && row.useKind === kind.useKind && jobs.has(row.useId ?? '')) {
        out.add(row.useId!);
      }
    }
  }
  return out;
}

/** The jobs another store repaired whose bill the paying device may not have heard of. */
async function billMissed(
  db: CommissionDb,
  scope: PayScope,
  kind: JobKind,
  missed: Missed,
): Promise<Set<string>> {
  if (kind.documentKind !== REPAIR_DOCUMENT_KIND) return new Set();
  const out = new Set<string>();
  for (const ids of chunks(kind.jobs.map((job) => job.id))) {
    const rows = await db
      .selectFrom('repairOutsideJobs')
      .select(['ticketId', 'storeJobId'])
      .where('tenantId', '=', scope.tenantId)
      .where('storeId', '=', scope.storeId)
      .where('ticketId', 'in', ids)
      .execute();
    for (const row of rows) if (missed.records.has(row.storeJobId ?? '')) out.add(row.ticketId);
  }
  return out;
}

/** How far each job a missed change touched may have read from what it earns now. */
async function jobSwings(
  db: CommissionDb,
  scope: PayScope,
  kind: JobKind,
  missed: Missed,
): Promise<Swing[]> {
  const highest = Math.max(0, ...kind.rates.map((rate) => rate.percent ?? 0));
  if (highest === 0 || kind.jobs.length === 0) return [];
  const rateFrom = Math.min(
    ...kind.rates.filter((rate) => missed.ops.has(rate.id)).map((rate) => rate.at),
    Infinity,
  );
  const money = await moneyOf(db, scope, kind, missed);
  const cost = await costMoved(db, scope, kind, missed);
  const billed = await billMissed(db, scope, kind, missed);
  return kind.jobs.flatMap((job) => {
    const { paidIn, lastPaidAt, missed: moneyMissed } = money.get(job.id) ?? NO_MONEY;
    const touched =
      missed.records.has(job.id) ||
      moneyMissed ||
      cost.has(job.id) ||
      billed.has(job.id) ||
      Math.max(job.doneAt ?? 0, lastPaidAt) >= rateFrom;
    if (!touched) return [];
    return [{ now: job.now, either: [0, commissionOn(paidIn, highest)] }];
  });
}

const NO_MONEY: JobMoney = { paidIn: 0, lastPaidAt: 0, missed: false };

/** One part of the balance: what it is now, and what else the device may have read it as. */
interface Swing {
  readonly now: number;
  readonly either: readonly number[];
}

async function jobKinds(
  db: CommissionDb,
  scope: PayScope,
  userId: string,
  until: number,
): Promise<JobKind[]> {
  const servisan = new Map(
    (await earnedServisan(db, scope, { until, technicianId: userId })).map((row) => [
      row.ticketId,
      row.commission ?? 0,
    ]),
  );
  const sold = new Map(
    (await earnedSales(db, scope, { until, sellerId: userId })).map((row) => [
      row.saleId,
      row.commission ?? 0,
    ]),
  );
  const ratesOf = async (
    table: 'payStoreRates' | 'payStoreSalesRates' | 'payStoreInstallRates',
  ): Promise<RateSet[]> =>
    (
      await db
        .selectFrom(table)
        .select(['id', 'setAt', 'commissionTenths'])
        .where('tenantId', '=', scope.tenantId)
        .where('storeId', '=', scope.storeId)
        .execute()
    ).map(rateSet);
  const own = await db
    .selectFrom('payTerms')
    .select(['id', 'setAt', 'commissionTenths'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .execute();
  const storeRates = await ratesOf('payStoreRates');
  // A missed change may have made a servisan "Beli + pasang sparepart", so its rates count for all.
  const installRates = await ratesOf('payStoreInstallRates');
  const sales = await db
    .selectFrom('salesSales')
    .select(['id', 'soldAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('soldBy', '=', userId)
    .where('soldAt', '<=', until)
    .execute();
  return [
    {
      documentKind: REPAIR_DOCUMENT_KIND,
      useKind: PART_USE_KINDS[0],
      jobs: (await finishedRepairs(db, scope, userId)).map((repair) => ({
        id: repair.id,
        doneAt: repair.returnedAt,
        now: servisan.get(repair.id) ?? 0,
      })),
      // Their own rate counts only at a store that pays commission.
      rates: storeRates.some((rate) => rate.percent !== null)
        ? [...storeRates, ...installRates, ...own.map(rateSet)]
        : installRates,
    },
    {
      documentKind: SALES_DOCUMENT_KIND,
      useKind: SALE_SINK_KIND,
      jobs: sales.map((sale) => ({
        id: sale.id,
        doneAt: Number(sale.soldAt),
        now: sold.get(sale.id) ?? 0,
      })),
      rates: await ratesOf('payStoreSalesRates'),
    },
  ];
}

function rateSet(row: {
  readonly id: string;
  readonly setAt: number | string | bigint;
  readonly commissionTenths: number | null;
}): RateSet {
  const percent = percentStored(row.commissionTenths);
  return { id: row.id, at: Number(row.setAt), percent };
}

/** The changes by hand and payouts a missed change made or cancelled. */
async function recordSwings(
  db: CommissionDb,
  scope: PayScope,
  userId: string,
  until: number,
  missed: Missed,
): Promise<Swing[]> {
  const adjusted = await db
    .selectFrom('payAdjustments')
    .select(['id', 'amount', 'voidedAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('createdAt', '<=', until)
    .execute();
  const payouts = await db
    .selectFrom('payPayouts')
    .select(['id', 'commission', 'voidedAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .execute();
  return [
    ...adjusted.map((row) => ({
      id: row.id,
      amount: Number(row.amount),
      stands: row.voidedAt === null,
    })),
    ...payouts.map((row) => ({
      id: row.id,
      amount: -Number(row.commission),
      stands: row.voidedAt === null,
    })),
  ]
    .filter((row) => missed.records.has(row.id))
    .map((row) => ({ now: row.stands ? row.amount : 0, either: [0, row.amount] }));
}

/**
 * The least and most `op`'s device can have shown as `userId`'s commission owed when it paid them.
 * Both are `owed`, the server's own figure, for a device that missed nothing, and on the device
 * itself (no sync time), whose own figure is all it judges by.
 */
export async function commissionShown(
  db: CommissionDb,
  op: SignedOperation,
  userId: string,
  owed: number,
  deviceSyncedAt: number | null,
): Promise<CommissionRange> {
  if (deviceSyncedAt === null) return { least: owed, most: owed };
  const missed = await missedBy(db, op, deviceSyncedAt);
  if (missed.ops.size === 0) return { least: owed, most: owed };
  const scope = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
  const swings = await recordSwings(db, scope, userId, op.timestamp, missed);
  for (const kind of await jobKinds(db, scope, userId, op.timestamp)) {
    swings.push(...(await jobSwings(db, scope, kind, missed)));
  }
  return {
    least: swings.reduce((sum, { now, either }) => sum + Math.min(now, ...either) - now, owed),
    most: swings.reduce((sum, { now, either }) => sum + Math.max(now, ...either) - now, owed),
  };
}
