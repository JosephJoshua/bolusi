// Pajak (product-scope.md, "Laporan and Pembukuan"; optional, off by default): each month of the
// year's omzet and the PPh final 0.5% on it (PP 55/2022 as changed by PP 20/2026), paid by the
// 15th of the month after. Omzet is what Laba rugi counts as earned: servis, goods sold and other
// income, every store together, since the business is one taxpayer. An individual's first
// Rp 500 juta of a year is free, counted from January. A CV, PT or koperasi past its last year of
// PPh final pays the general rate, which is not counted here: the table shows its omzet only.
import {
  PPH_FINAL_PERMILLE,
  PPH_FREE_OMZET,
  monthAfter,
  monthEnd,
  monthStart,
  paysFinal,
  type ReportTable,
  type TaxSettings,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION, PROFIT_ACCOUNTS } from '@bolusi/modules/money';
import { sql } from 'kysely';

import { ALL_STORES, standingCloses } from './months.js';
import { summed } from './profit.js';
import { periodsOf, type Period, type ReportScope } from './tables.js';

/** The business's tax settings, or null while tax is off. */
export async function taxSettings(db: TenantDb): Promise<TaxSettings | null> {
  const row = await db
    .selectFrom('taxSettings')
    .select(['form', 'pkp', 'finalUntil'])
    .executeTakeFirst();
  if (row === undefined) return null;
  return {
    form: row.form as TaxSettings['form'],
    pkp: row.pkp,
    ...(row.finalUntil === null ? {} : { finalUntil: row.finalUntil }),
  };
}

/** Whether the person keeps every store's books: buy prices and account money everywhere. */
export async function keepsAllBooks(
  readable: (permission: string) => Promise<ReadonlySet<string> | readonly string[]>,
  stores: readonly string[],
): Promise<boolean> {
  for (const permission of [INVENTORY_PERMISSION.readCost, MONEY_PERMISSION.recordAccountMoney]) {
    const set = new Set(await readable(permission));
    if (!stores.every((id) => set.has(id))) return false;
  }
  return true;
}

/** Turns tax on with its settings, changes them, or turns it off (null). */
export async function saveTaxSettings(
  db: TenantDb,
  args: {
    readonly tenantId: string;
    readonly settings: TaxSettings | null;
    readonly userId: string;
    readonly nowMs: number;
  },
): Promise<void> {
  if (args.settings === null) {
    await db.deleteFrom('taxSettings').execute();
    return;
  }
  // Only a CV, PT or koperasi has a last year of PPh final.
  const finalUntil =
    args.settings.form === 'person' || args.settings.form === 'personalPt'
      ? null
      : (args.settings.finalUntil ?? null);
  const row = {
    form: args.settings.form,
    pkp: args.settings.pkp,
    finalUntil,
    updatedAt: String(args.nowMs),
    updatedBy: args.userId,
  };
  await db
    .insertInto('taxSettings')
    .values({ tenantId: args.tenantId, ...row })
    .onConflict((oc) => oc.column('tenantId').doUpdateSet(row))
    .execute();
}

/** The income Laba rugi counts that is omzet: servisan, sales and other income. */
const OMZET_LINES = ['revenue', 'sales', 'otherIncome'] as const;
const OMZET_ACCOUNTS = [...PROFIT_ACCOUNTS]
  .filter(([, line]) => (OMZET_LINES as readonly string[]).includes(line))
  .map(([account]) => account);

/**
 * What one of the stores charged another for a repair done for it: the business is one taxpayer, and
 * the customer's own servisan counts the income once already.
 */
async function chargedBetweenStores(db: TenantDb, { fromMs, beforeMs }: Period): Promise<number> {
  const row = await db
    .selectFrom('moneyLines')
    .select(sql<string>`COALESCE(SUM(credit - debit), 0)`.as('charged'))
    .where('account', 'in', OMZET_ACCOUNTS)
    .where(
      sql<boolean>`document_id IN (SELECT taken_ticket_id FROM repair_store_jobs WHERE taken_ticket_id IS NOT NULL)`,
    )
    .where('at', '>=', String(fromMs))
    .where('at', '<', String(beforeMs))
    .executeTakeFirst();
  return Number(row?.charged ?? 0);
}

/** What came in over the days from outside the business, as the tax counts it. */
async function omzetOf(
  db: TenantDb,
  allStores: readonly string[],
  period: Period,
): Promise<number> {
  const { lines } = await summed(db, allStores, allStores.length > 1, period);
  const earned = OMZET_LINES.reduce((sum, line) => sum + (lines.get(line) ?? 0), 0);
  return earned - (await chargedBetweenStores(db, period));
}

/**
 * The year's months up to the period's end, each with its omzet, what of it is taxed and the PPh
 * final, and the year so far as the total. Empty while tax is off, or for anyone who does not keep
 * every store's books.
 */
export async function taxReport(
  db: TenantDb,
  scope: ReportScope,
  allStores: readonly string[],
): Promise<ReportTable[]> {
  const settings = await taxSettings(db);
  if (settings === null || allStores.length === 0) return [];
  if (!allStores.every((id) => scope.storeIds.includes(id))) return [];
  if (!(await keepsAllBooks(scope.readable, allStores))) return [];
  const year = Number(scope.now.to.slice(0, 4));
  const last = Number(scope.now.to.slice(5, 7));
  const final = paysFinal(settings, year);
  const free = settings.form === 'person' ? PPH_FREE_OMZET : 0;
  const rows: ReportTable['rows'] = [];
  let before = 0;
  const totals = [0, 0, 0];
  // A closed month's row stays as it was closed (months.ts): a later change to the settings or a
  // late record changes the first open month, never a month already reported.
  const kept = new Map<string, readonly (number | null)[]>();
  const closes = await standingCloses(db);
  for (const close of closes) {
    const row = close.figures[ALL_STORES]?.tax?.[0]?.rows.find((one) => one.key === close.month);
    if (row !== undefined) kept.set(close.month, row.values);
  }
  // A record that reached a closed month after it closed is omzet all the same: the first open
  // month carries what the closed months hold now beyond what they were closed with, as Laba rugi
  // carries it as Koreksi bulan lalu.
  const lastClose = closes.at(-1);
  const firstOpen = lastClose === undefined ? null : monthAfter(lastClose.month);
  let late = 0;
  if (firstOpen !== null && firstOpen.startsWith(String(year))) {
    for (const [month, values] of kept) {
      const live = await omzetOf(db, allStores, periodsOf(monthStart(month), monthEnd(month)).now);
      late += live - Number(values[0] ?? 0);
    }
  }
  for (let number = 1; number <= last; number += 1) {
    const month = `${String(year)}-${String(number).padStart(2, '0')}`;
    const end = month === scope.now.to.slice(0, 7) ? scope.now.to : monthEnd(month);
    const closed = kept.get(month);
    const omzet =
      closed === undefined
        ? (await omzetOf(db, allStores, periodsOf(monthStart(month), end).now)) +
          (month === firstOpen ? late : 0)
        : Number(closed[0] ?? 0);
    const after = before + omzet;
    // What of the year so far is past the free part, less what was already past it.
    const counted = Math.max(0, after - free) - Math.max(0, before - free);
    before = after;
    // Closed with the tax counted, it keeps the tax it was closed with.
    const taxable = closed !== undefined && closed.length === 3 ? Number(closed[1]) : counted;
    const pph =
      closed !== undefined && closed.length === 3
        ? Number(closed[2])
        : Math.floor((taxable * PPH_FINAL_PERMILLE) / 1000);
    totals[0]! += omzet;
    totals[1]! += taxable;
    totals[2]! += pph;
    rows.push({
      key: month,
      label: '',
      values: final ? [omzet, taxable, pph] : [omzet],
      before: final ? [null, null, null] : [null],
    });
  }
  const figure = (id: 'omzet' | 'taxable' | 'pph') =>
    ({ id, unit: 'rupiah', compares: false }) as const;
  return [
    {
      id: 'tax',
      columns: [
        { id: 'month', unit: 'text', compares: false },
        figure('omzet'),
        ...(final ? [figure('taxable'), figure('pph')] : []),
      ],
      rows,
      total: {
        key: '',
        label: 'Total',
        term: 'total',
        values: final ? totals : [totals[0]!],
        before: final ? [null, null, null] : [null],
      },
      snapshot: false,
    },
  ];
}
