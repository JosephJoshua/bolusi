// Commission on servisan (owner decision 2026-11-28, product-scope.md "Staff pay"): a percentage of
// the profit, what the customer was charged less the cost of the parts, earned once the phone has
// gone home paid in full. On "Beli + pasang sparepart" it is a percentage of the installation fee
// instead (owner decision 2027-01-01), the store's own for that work where one is set, and never of
// more than the job's profit. Commission on sales (2026-12-09) is optional per store, off by default,
// with the same rules: the profit on a sale, what it came to less what its goods cost, to whoever
// rang it up, earned once it is paid in full. Worked out when read, from repair's, money's and stock's own records, so
// a refund, a handover taken back or a part price typed later changes it after the fact, and every
// reader of the same records gets the same figure. The payout rule reads it on the server.
//
// Commission is a running balance: what was earned up to a moment, plus an owner's changes by hand,
// less what payouts already paid. Whatever changes after a payout comes off or onto the next one.
import type { ReadonlyProjectionDb } from '@bolusi/core';
import type { SignedOperation } from '@bolusi/schemas';

import { PART_USE_KINDS } from '../inventory/constants.js';
import type { InventoryDatabase } from '../inventory/schema.js';
import { costsOfUses } from '../inventory/use-costs.js';
import type { MoneyDatabase } from '../money/schema.js';
import { documentSettlements, type DocumentSettlement } from '../money/settlements.js';
import { REPAIR_DOCUMENT_KIND } from '../repair/money-document.js';
import { handedOverRepairs } from '../repair/paid-work.js';
import { outsideCosts } from '../repair/outside-jobs.js';
import type { RepairDatabase } from '../repair/schema.js';
import { SALE_SINK_KIND, SALES_DOCUMENT_KIND } from '../sales/constants.js';
import type { SalesDatabase } from '../sales/schema.js';
import { PAY_OP, percentStored, tenthsOf } from './constants.js';
import type { PayDatabase } from './schema.js';

/** Any reader over the tables commission reads: a rule's projection or a query's. */
export type CommissionDb = ReadonlyProjectionDb<
  PayDatabase & RepairDatabase & MoneyDatabase & InventoryDatabase & SalesDatabase
>;

export interface PayScope {
  readonly tenantId: string;
  readonly storeId: string;
}

export interface EarnedServisan {
  readonly ticketId: string;
  readonly ticketNumber: string;
  /** The phone and whose it is, so a reader knows the job: `Samsung Galaxy A55`, `Yohanes`. */
  readonly device: string;
  readonly customer: string | null;
  readonly technicianId: string;
  /** When it was earned: the later of the handover and the payment that settled it. */
  readonly earnedAt: number;
  /** What the customer was charged, after any owner reduction. */
  readonly revenue: number;
  /**
   * What it cost the store, its parts and any outside technician; null while a price is not typed
   * yet.
   */
  readonly partCost: number | null;
  /** "Beli + pasang sparepart": the fee its commission is counted on; null counts on the profit. */
  readonly installFee: number | null;
  readonly percent: number;
  /** Null while `partCost` is unknown: it counts once the price is typed. */
  readonly commission: number | null;
}

/** A commission rate and when an owner set it, oldest first in a list; null switches it off. */
export interface Rate {
  readonly at: number;
  readonly percent: number | null;
}

/** The rate in force at `at`: the latest set at or before it, or none. */
function rateAt(rates: readonly Rate[], at: number): Rate | undefined {
  let found: Rate | undefined;
  for (const rate of rates) if (rate.at <= at) found = rate;
  return found;
}

/** The percentage a servisan earned at `at` is counted at; null while the store's was off then. */
export function servisanPercent(
  store: readonly Rate[],
  own: readonly Rate[],
  at: number,
): number | null {
  const percent = rateAt(store, at)?.percent ?? null;
  return percent === null ? null : (rateAt(own, at)?.percent ?? percent);
}

/**
 * The percentage of the fee a "Beli + pasang sparepart" earned at `at` is counted at: the store's
 * own for that work, else what the technician's ordinary servisan count at.
 */
export function installPercent(
  install: readonly Rate[],
  store: readonly Rate[],
  own: readonly Rate[],
  at: number,
): number | null {
  return rateAt(install, at)?.percent ?? servisanPercent(store, own, at);
}

/** The percentage a sale earned at `at` is counted at; null while commission on sales was off. */
export function salesPercent(store: readonly Rate[], at: number): number | null {
  return rateAt(store, at)?.percent ?? null;
}

/** Work that earns commission once it is paid in full: when it was done, and its document's money. */
interface PaidWork {
  readonly doneAt: number;
  readonly settled: DocumentSettlement | undefined;
}

interface Earning {
  /** When it was earned: the later of the work and the payment that settled it. */
  readonly earnedAt: number;
  readonly revenue: number;
  readonly percent: number;
}

/** What work earns up to `until`, before its cost; null while it earns nothing. */
export function earningOf(
  { doneAt, settled }: PaidWork,
  percentAt: (at: number) => number | null,
  until: number,
): Earning | null {
  if (settled === undefined || settled.balance > 0 || settled.revenue <= 0) return null;
  const earnedAt = Math.max(doneAt, settled.settledAt ?? doneAt);
  if (earnedAt > until) return null;
  const percent = percentAt(earnedAt);
  return percent === null ? null : { earnedAt, revenue: settled.revenue, percent };
}

/**
 * An earning's commission; null while its cost is not known yet: it counts once it is. An
 * installation counts its fee, up to the job's profit: a part written down as labour earns nothing.
 */
export function commissionOf(
  earning: Earning,
  cost: number | null,
  installFee: number | null = null,
): number | null {
  if (cost === null) return null;
  const profit = earning.revenue - cost;
  return commissionOn(installFee === null ? profit : Math.min(installFee, profit), earning.percent);
}

/** Commission on a profit at a percentage: whole rupiah, rounded down; nothing on a loss. */
export function commissionOn(profit: number, percent: number): number {
  return profit <= 0 ? 0 : Math.floor((profit * tenthsOf(percent)!) / 1000);
}

/** Every rate of one kind set at this store, oldest first. */
async function ratesAt(
  db: CommissionDb,
  scope: PayScope,
  table: 'payStoreRates' | 'payStoreSalesRates' | 'payStoreInstallRates',
): Promise<Rate[]> {
  const rows = await db
    .selectFrom(table)
    .select(['setAt', 'commissionTenths', 'id'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .orderBy('setAt')
    .orderBy('id')
    .execute();
  return rows.map((row) => ({
    at: Number(row.setAt),
    percent: percentStored(row.commissionTenths),
  }));
}

/**
 * Every servisan that earned commission at this store up to `until`, for one technician or all.
 * A servisan earns nothing while the store's commission was off at the time it was earned.
 */
export async function earnedServisan(
  db: CommissionDb,
  scope: PayScope,
  options: { readonly until: number; readonly technicianId: string | null },
): Promise<EarnedServisan[]> {
  const storeRates = await ratesAt(db, scope, 'payStoreRates');
  const installRates = await ratesAt(db, scope, 'payStoreInstallRates');
  if (![...storeRates, ...installRates].some((rate) => rate.percent !== null)) return [];

  const repairs = await handedOverRepairs(
    db as unknown as ReadonlyProjectionDb<RepairDatabase>,
    scope,
    options,
  );
  if (repairs.length === 0) return [];
  const ids = repairs.map((repair) => repair.id);
  const settled = await documentSettlements(
    db as unknown as ReadonlyProjectionDb<MoneyDatabase>,
    scope.storeId,
    REPAIR_DOCUMENT_KIND,
    ids,
  );

  let termsQuery = db
    .selectFrom('payTerms')
    .select(['userId', 'setAt', 'commissionTenths', 'id'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .orderBy('setAt')
    .orderBy('id');
  if (options.technicianId !== null) {
    termsQuery = termsQuery.where('userId', '=', options.technicianId);
  }
  const ownRates = new Map<string, Rate[]>();
  for (const row of await termsQuery.execute()) {
    const list = ownRates.get(row.userId) ?? [];
    list.push({
      at: Number(row.setAt),
      percent: percentStored(row.commissionTenths),
    });
    ownRates.set(row.userId, list);
  }

  const candidates = repairs.flatMap((repair) => {
    const own = ownRates.get(repair.technicianId) ?? [];
    const earning = earningOf(
      { doneAt: repair.returnedAt, settled: settled.get(repair.id) },
      (at) =>
        repair.installFee === null
          ? servisanPercent(storeRates, own, at)
          : installPercent(installRates, storeRates, own, at),
      options.until,
    );
    return earning === null ? [] : [{ repair, earning }];
  });
  if (candidates.length === 0) return [];

  const costs = await costsOfUses(
    db as unknown as ReadonlyProjectionDb<InventoryDatabase>,
    scope,
    PART_USE_KINDS[0],
    candidates.map((candidate) => candidate.repair.id),
  );
  // Work an outside technician was paid for earns no commission on what they ask.
  const outside = await outsideCosts(
    db as unknown as ReadonlyProjectionDb<RepairDatabase>,
    scope,
    candidates.map((candidate) => candidate.repair.id),
  );
  return candidates
    .map(({ repair, earning }) => {
      // Null (a price not typed yet) must stay null: only a servisan that took nothing costs 0.
      const parts = costs.has(repair.id) ? costs.get(repair.id)! : 0;
      const elsewhere = outside.has(repair.id) ? outside.get(repair.id)! : 0;
      const partCost = parts === null || elsewhere === null ? null : parts + elsewhere;
      return {
        ticketId: repair.id,
        ticketNumber: repair.ticketNumber,
        device: repair.device,
        customer: repair.customer,
        technicianId: repair.technicianId,
        ...earning,
        partCost,
        installFee: repair.installFee,
        commission: commissionOf(earning, partCost, repair.installFee),
      };
    })
    .sort((a, b) => a.earnedAt - b.earnedAt || (a.ticketId < b.ticketId ? -1 : 1));
}

export interface EarnedSale {
  readonly saleId: string;
  readonly saleNumber: string;
  readonly sellerId: string;
  /** When it was earned: the later of the sale and the payment that settled it. */
  readonly earnedAt: number;
  /** What the sale came to, after anything given back. */
  readonly revenue: number;
  /** What its goods cost the store; null while a price is not typed yet. */
  readonly goodsCost: number | null;
  readonly percent: number;
  /** Null while `goodsCost` is unknown: it counts once the price is typed. */
  readonly commission: number | null;
}

/**
 * Every sale that earned commission at this store up to `until`, for one seller or all. A sale
 * earns nothing while the store's commission on sales was off when it was earned.
 */
export async function earnedSales(
  db: CommissionDb,
  scope: PayScope,
  options: { readonly until: number; readonly sellerId: string | null },
): Promise<EarnedSale[]> {
  const rates = await ratesAt(db, scope, 'payStoreSalesRates');
  if (!rates.some((rate) => rate.percent !== null)) return [];

  let salesQuery = db
    .selectFrom('salesSales')
    .select(['id', 'saleNumber', 'soldBy', 'soldAt'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('soldAt', '<=', options.until);
  if (options.sellerId !== null) salesQuery = salesQuery.where('soldBy', '=', options.sellerId);
  const sales = await salesQuery.execute();
  if (sales.length === 0) return [];
  const settled = await documentSettlements(
    db as unknown as ReadonlyProjectionDb<MoneyDatabase>,
    scope.storeId,
    SALES_DOCUMENT_KIND,
    sales.map((sale) => sale.id),
  );

  const candidates = sales.flatMap((sale) => {
    const earning = earningOf(
      { doneAt: Number(sale.soldAt), settled: settled.get(sale.id) },
      (at) => salesPercent(rates, at),
      options.until,
    );
    return earning === null ? [] : [{ sale, earning }];
  });
  if (candidates.length === 0) return [];

  const costs = await costsOfUses(
    db as unknown as ReadonlyProjectionDb<InventoryDatabase>,
    scope,
    SALE_SINK_KIND,
    candidates.map((candidate) => candidate.sale.id),
  );
  return candidates
    .map(({ sale, earning }) => {
      const goodsCost = costs.has(sale.id) ? costs.get(sale.id)! : 0;
      return {
        saleId: sale.id,
        saleNumber: sale.saleNumber,
        sellerId: sale.soldBy,
        ...earning,
        goodsCost,
        commission: commissionOf(earning, goodsCost),
      };
    })
    .sort((a, b) => a.earnedAt - b.earnedAt || (a.saleId < b.saleId ? -1 : 1));
}

export interface CommissionBalance {
  /** Commission on servisan and sales earned up to the moment, whose costs are known. */
  readonly earned: number;
  /** An owner's changes by hand up to the moment, signed. */
  readonly adjusted: number;
  /** Commission already paid with payouts that still stand. */
  readonly paid: number;
  /** earned + adjusted − paid: what a payout at that moment pays (negative: taken back). */
  readonly owed: number;
  /** Servisan and sales that wait for a price before they count. */
  readonly pending: number;
}

/** The balance of what one person earned, an owner's changes and what standing payouts paid. */
export function balanceOf(
  earned: readonly { readonly commission: number | null }[],
  adjustments: readonly number[],
  payouts: readonly number[],
): CommissionBalance {
  const total = (amounts: readonly number[]) => amounts.reduce((sum, amount) => sum + amount, 0);
  const all = {
    earned: total(earned.map((row) => row.commission ?? 0)),
    adjusted: total(adjustments),
    paid: total(payouts),
  };
  return {
    ...all,
    owed: all.earned + all.adjusted - all.paid,
    pending: earned.filter((row) => row.commission === null).length,
  };
}

/** One person's commission balance at `until`. */
export async function commissionBalance(
  db: CommissionDb,
  scope: PayScope,
  userId: string,
  until: number,
  earned?: readonly EarnedServisan[],
  sold?: readonly EarnedSale[],
): Promise<CommissionBalance> {
  const servisan = earned ?? (await earnedServisan(db, scope, { until, technicianId: userId }));
  const sales = sold ?? (await earnedSales(db, scope, { until, sellerId: userId }));
  const mine = [
    ...servisan.filter((row) => row.technicianId === userId),
    ...sales.filter((row) => row.sellerId === userId),
  ];
  const adjusted = await db
    .selectFrom('payAdjustments')
    .select(['amount'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    .where('createdAt', '<=', until)
    .execute();
  const paid = await db
    .selectFrom('payPayouts')
    .select(['commission'])
    .where('tenantId', '=', scope.tenantId)
    .where('storeId', '=', scope.storeId)
    .where('userId', '=', userId)
    .where('voidedAt', 'is', null)
    .execute();
  return balanceOf(
    mine,
    adjusted.map((row) => Number(row.amount)),
    paid.map((row) => Number(row.commission)),
  );
}

/**
 * Whether a month's pay, once accepted, left the person's commission below zero by paying some:
 * more commission went out than they had earned (`pay_payout.overpaid`). A payout taking commission
 * back, or paying none, never is. Read after the op is applied, as the server's checks are.
 */
export async function commissionOverpaid(
  db: CommissionDb,
  op: Pick<SignedOperation, 'type' | 'tenantId' | 'storeId' | 'payload' | 'timestamp'>,
): Promise<boolean> {
  if (op.type !== PAY_OP.salaryPaid) return false;
  const { userId, commission } = op.payload as { userId: string; commission: number };
  if (commission <= 0) return false;
  const scope = { tenantId: op.tenantId, storeId: op.storeId ?? '' };
  return (await commissionBalance(db, scope, userId, op.timestamp)).owed < 0;
}
