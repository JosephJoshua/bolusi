// Pajak (product-scope.md, "Laporan and Pembukuan"; optional, off by default): each month of the
// year's omzet and the PPh final 0.5% on it (PP 55/2022 as changed by PP 20/2026), paid by the
// 15th of the month after. Omzet is what Laba rugi counts as earned before discounts
// (tax-discounts.ts): servis, goods sold and other income, every store together, since the business
// is one taxpayer. An individual's first
// Rp 500 juta of a year is free, counted from January. A CV, PT or koperasi past its last year of
// PPh final pays the general rate, which is not counted here: the table shows its omzet only.
import {
  PPH_FINAL_PERMILLE,
  PPH_FREE_OMZET,
  monthAfter,
  monthEnd,
  monthStart,
  paysFinal,
  pphDueOn,
  storeDayOf,
  type ReportTable,
  type TaxPayment,
  type TaxSettings,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION, PROFIT_ACCOUNTS } from '@bolusi/modules/money';
import { sql } from 'kysely';

import { ALL_STORES, standingCloses } from './months.js';
import { summed } from './profit.js';
import { periodsOf, type ReportScope } from './tables.js';
import { discountsOf } from './tax-discounts.js';

const REVENUE_ACCOUNTS = [...PROFIT_ACCOUNTS].flatMap(([account, line]) =>
  line === 'revenue' ? [account] : [],
);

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

/** What keeping a store's books takes: buy prices and account money. */
export const ALL_BOOKS_PERMISSIONS = [
  INVENTORY_PERMISSION.readCost,
  MONEY_PERMISSION.recordAccountMoney,
] as const;

/** Whether the person keeps every store's books. */
export async function keepsAllBooks(
  readable: (permission: string) => Promise<ReadonlySet<string> | readonly string[]>,
  stores: readonly string[],
): Promise<boolean> {
  for (const permission of ALL_BOOKS_PERMISSIONS) {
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

/**
 * What came in over the days, as the tax counts it: servisan, sales and other income, before
 * discounts. A phone one
 * of the business's stores repaired for another is billed between the two, which is no omzet: the
 * customer's own servisan is counted at the store that took it in.
 */
async function omzetOf(
  db: TenantDb,
  allStores: readonly string[],
  period: ReturnType<typeof periodsOf>['now'],
): Promise<number> {
  const { lines } = await summed(db, allStores, allStores.length > 1, period);
  const between = await db
    .selectFrom('moneyLines')
    .select(sql<string>`COALESCE(SUM(credit - debit), 0)`.as('amount'))
    .where('storeId', 'in', [...allStores])
    .where('account', 'in', REVENUE_ACCOUNTS)
    .where('at', '>=', String(period.fromMs))
    .where('at', '<', String(period.beforeMs))
    .where('documentId', 'in', (eb) =>
      eb
        .selectFrom('repairStoreJobs')
        .select('takenTicketId')
        .where('takenTicketId', 'is not', null)
        .$castTo<{ takenTicketId: string }>(),
    )
    .executeTakeFirstOrThrow();
  return (
    (lines.get('revenue') ?? 0) -
    Number(between.amount) +
    (lines.get('sales') ?? 0) +
    (lines.get('otherIncome') ?? 0) +
    (await discountsOf(db, allStores, period))
  );
}

/** Whether the person reads every store's books: keeps them, or reads them as an accountant. */
export const readsAllBooks = async (
  readable: Parameters<typeof keepsAllBooks>[0],
  books: ReadonlySet<string>,
  stores: readonly string[],
): Promise<boolean> =>
  stores.every((id) => books.has(id)) || (await keepsAllBooks(readable, stores));

/** A month as the tax counts it. */
interface TaxedMonth {
  readonly month: string;
  readonly omzet: number;
  /** What of it is past an individual's free part. */
  readonly taxable: number;
  readonly pph: number;
}

/** The months of `to`'s year up to that day, each with its omzet, what of it is taxed and the tax. */
async function taxedMonths(
  db: TenantDb,
  settings: TaxSettings,
  allStores: readonly string[],
  to: string,
): Promise<TaxedMonth[]> {
  const year = to.slice(0, 4);
  const last = Number(to.slice(5, 7));
  const free = settings.form === 'person' ? PPH_FREE_OMZET : 0;
  const months: TaxedMonth[] = [];
  let before = 0;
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
  if (firstOpen !== null && firstOpen.startsWith(year)) {
    for (const [month, values] of kept) {
      const live = await omzetOf(db, allStores, periodsOf(monthStart(month), monthEnd(month)).now);
      late += live - Number(values[0] ?? 0);
    }
  }
  for (let number = 1; number <= last; number += 1) {
    const month = `${year}-${String(number).padStart(2, '0')}`;
    const end = month === to.slice(0, 7) ? to : monthEnd(month);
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
    const keeps = closed !== undefined && closed.length === 3;
    const taxable = keeps ? Number(closed[1]) : counted;
    const pph = keeps ? Number(closed[2]) : Math.floor((taxable * PPH_FINAL_PERMILLE) / 1000);
    months.push({ month, omzet, taxable, pph });
  }
  return months;
}

/**
 * The year's months up to the period's end, each with its omzet, what of it is taxed and the PPh
 * final, and the year so far as the total. Empty while tax is off, or for anyone who does not read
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
  if (!(await readsAllBooks(scope.readable, scope.books, allStores))) return [];
  const final = paysFinal(settings, Number(scope.now.to.slice(0, 4)));
  const months = await taxedMonths(db, settings, allStores, scope.now.to);
  const figures = (one: Omit<TaxedMonth, 'month'>) =>
    final ? [one.omzet, one.taxable, one.pph] : [one.omzet];
  const none = final ? [null, null, null] : [null];
  const sum = (of: (one: TaxedMonth) => number) => months.reduce((all, one) => all + of(one), 0);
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
      rows: months.map((one) => ({
        key: one.month,
        label: '',
        values: figures(one),
        before: none,
      })),
      total: {
        key: '',
        label: 'Total',
        term: 'total',
        values: figures({
          omzet: sum((one) => one.omzet),
          taxable: sum((one) => one.taxable),
          pph: sum((one) => one.pph),
        }),
        before: none,
      },
      snapshot: false,
    },
  ];
}

/**
 * The PPh final recorded as paid, by its month; at any store, since the business pays it as one.
 * Each names its store where there are several: it is cancelled there.
 */
async function taxPaid(
  db: TenantDb,
  several: boolean,
): Promise<ReadonlyMap<string, NonNullable<TaxPayment['paid']>>> {
  const rows = await db
    .selectFrom('moneyOwnerEntries as e')
    .leftJoin('stores as s', 's.id', 'e.storeId')
    .select(['e.id', 'e.taxMonth', 'e.amount', 'e.createdAt', 's.name as store'])
    .where('e.kind', '=', 'tax_paid')
    .where('e.voidedAt', 'is', null)
    .execute();
  return new Map(
    rows.flatMap((row) =>
      row.taxMonth === null
        ? []
        : [
            [
              row.taxMonth,
              {
                id: row.id,
                amount: Number(row.amount),
                on: storeDayOf(Number(row.createdAt)),
                store: several ? row.store : null,
              },
            ] as const,
          ],
    ),
  );
}

/**
 * The PPh final of each month of `to`'s year up to that day, and whether it is paid: the months
 * with something to pay, and every month paid, also one Bolusi no longer counts (tax turned off, or
 * a form that pays the general rate), so its payment can still be cancelled. Last year's months
 * still to pay lead them, and its December through January, while that is being paid. `since` leaves
 * out the months before it.
 */
export async function taxPayments(
  db: TenantDb,
  allStores: readonly string[],
  to: string,
  since = '',
): Promise<TaxPayment[]> {
  if (allStores.length === 0) return [];
  const settings = await taxSettings(db);
  const paid = await taxPaid(db, allStores.length > 1);
  if (settings === null && paid.size === 0) return [];
  const lastYear = String(Number(to.slice(0, 4)) - 1);
  const december = `${lastYear}-12`;
  const payments: TaxPayment[] = [];
  for (const end of [monthEnd(december), to]) {
    if (end.slice(0, 7) < since) continue;
    const year = end.slice(0, 4);
    const counted = new Map<string, number>();
    if (settings !== null && paysFinal(settings, Number(year))) {
      for (const { month, pph } of await taxedMonths(db, settings, allStores, end)) {
        counted.set(month, Math.max(0, pph));
      }
    }
    const months = new Set([
      ...[...counted].flatMap(([month, pph]) => (pph > 0 ? [month] : [])),
      ...[...paid.keys()].filter((month) => month.startsWith(year) && month <= end.slice(0, 7)),
    ]);
    for (const month of [...months].sort()) {
      const payment = paid.get(month) ?? null;
      const settling = month === december && to.slice(5, 7) === '01';
      if (month < since || (year === lastYear && payment !== null && !settling)) continue;
      payments.push({
        month,
        amount: counted.get(month) ?? payment?.amount ?? 0,
        dueOn: pphDueOn(month),
        paid: payment,
      });
    }
  }
  return payments;
}
