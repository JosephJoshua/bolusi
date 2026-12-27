// Laporan (docs/product-scope.md, "Laporan and Pembukuan"): the fixed owner reports, counted as the
// person when opened, for a period beside the one just before it. Each column needs its own read
// permission store by store: a store where the person may not read a column shows no figure there,
// never 0, and a column nobody may read is left out.
import {
  monthAfter,
  monthEnd,
  monthRule,
  monthStart,
  wholeMonth,
  type ReportColumn,
  type ReportColumnId,
  type ReportId,
  type ReportReq,
  type ReportRes,
  type ReportRow,
  type ReportTable,
} from '@bolusi/schemas';
import { PLATFORM_PERMISSION } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import {
  MONEY_PERMISSION,
  PROFIT_LINES,
  SYSTEM_ACCOUNT,
  type ProfitLine,
} from '@bolusi/modules/money';
import { PAY_PERMISSION } from '@bolusi/modules/pay';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { sql } from 'kysely';

import { MOVED_MONEY, measureRows, standingBills } from '../ai/catalog.js';
import { storeProfits } from '../ai/profit.js';
import { SEES_DRAWER } from '../auth/permissions.js';
import { ApiError } from '../errors.js';
import { uuidv7 } from '../uuidv7.js';
import { accountantReport } from './accountant.js';
import { journalOf, readsJournal } from './journal.js';
import { balanceReport } from './balance.js';
import { cashflowReport, isFlow } from './cashflow.js';
import { customersInDebt, customersOwing } from './owing.js';
import { latePayInCosts, payInCosts, profitReport, profitStores, seesPay } from './profit.js';
import { recordsOf, type ProfitBooks } from './records.js';
import { repairsReport } from './repairs.js';
import { returnsReport } from './returns.js';
import { salesReport } from './sales.js';
import { staffReport } from './staff.js';
import {
  ALL_STORES,
  FROZEN_REPORTS,
  besideKept,
  correctedBy,
  figuresKey,
  firstOpenMonth,
  isFrozen,
  payIn,
  standingCloses,
  withCorrection,
  type MonthClose,
  type MonthFigures,
  type Stretch,
} from './months.js';

export { customersInDebt, customersOwing };

/** The months closed, oldest first, as the month rule takes them. */
const monthsOf = (closes: readonly MonthClose[]) => closes.map((close) => close.month);
import { stockReport } from './stock.js';
import { keepsAllBooks, readsAllBooks, taxPayments, taxReport, taxSettings } from './tax.js';
import {
  DAY_MS,
  byStore,
  periodsOf,
  wholeMonthsOf,
  permille,
  sumOf,
  tableOf,
  type Counted,
  type Period,
  type ReportScope,
} from './tables.js';

/**
 * The parts of Laba rugi that are money coming in rather than costs. The harga kirim margin is
 * profit only: stock moved to another store of the business is not a sale.
 */
export const INCOME_LINES: readonly ProfitLine[] = ['revenue', 'sales', 'otherIncome'];

/** Cash short (negative) or over at the stores' counts, as the ledger booked it. */
async function cashDifferences(
  db: TenantDb,
  storeIds: readonly string[],
  period: Period,
): Promise<{ key: string; value: number }[]> {
  if (storeIds.length === 0) return [];
  const rows = await db
    .selectFrom('moneyLines')
    .select(['storeId', sql<string>`COALESCE(SUM(credit - debit), 0)`.as('value')])
    .where('storeId', 'in', [...storeIds])
    .where('account', '=', SYSTEM_ACCOUNT.cashOverShort)
    .where('at', '>=', String(period.fromMs))
    .where('at', '<', String(period.beforeMs))
    .groupBy('storeId')
    .execute();
  return rows.map((row) => ({ key: row.storeId, value: Number(row.value) }));
}

/** Perbandingan toko: each store's money in, income, profit and margin, work done and Kas differences. */
async function storesReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const money = await scope.readable(MONEY_PERMISSION.read);
  const drawer = await scope.readable(SEES_DRAWER);
  const cost = await scope.readable(INVENTORY_PERMISSION.readCost);
  const repair = await scope.readable(REPAIR_PERMISSION.read);
  const ids = (set: ReadonlySet<string>) => scope.storeIds.filter((id) => set.has(id));

  const measured = async (period: Period) => {
    const args = (set: ReadonlySet<string>) => ({
      storeIds: ids(set),
      fromMs: period.fromMs,
      beforeMs: period.beforeMs,
      by: 'store' as const,
      readable: async () => [...set],
      now: scope.nowMs,
    });
    const profits = await storeProfits(db, ids(cost), period);
    const income = new Map<string, number>();
    const profit = new Map<string, number>();
    for (const [storeId, one] of profits) {
      income.set(
        storeId,
        INCOME_LINES.reduce((sum, line) => sum + one.lines[line], 0),
      );
      profit.set(
        storeId,
        Object.values(one.lines).reduce((sum, value) => sum + value, 0),
      );
    }
    // Read as one business, so what the stores asked each other (a Gudang's harga kirim) is no profit.
    let together = 0;
    for (const one of (await storeProfits(db, ids(cost), period, { combined: true })).values()) {
      together += Object.values(one.lines).reduce((sum, value) => sum + value, 0);
    }
    const asRows = (map: Map<string, number>) => [...map].map(([key, value]) => ({ key, value }));
    return {
      payments: byStore(scope, money, await measureRows(db, 'money.payments', args(money))),
      income: byStore(scope, cost, asRows(income)),
      profit: byStore(scope, cost, asRows(profit)),
      together: profits.size < scope.storeIds.length ? null : together,
      returned: byStore(scope, repair, await measureRows(db, 'repair.returned', args(repair))),
      cash: byStore(scope, drawer, await cashDifferences(db, ids(drawer), period)),
    };
  };
  const now = await measured(scope.now);
  const before = await measured(scope.before);
  const margin = (of: typeof now) =>
    new Map(
      scope.storeIds.map(
        (id) => [id, permille(of.profit.get(id) ?? null, of.income.get(id) ?? null)] as const,
      ),
    );
  const totalMargin = (of: typeof now) => permille(of.together, sumOf(of.income.values()));
  const rupiah = (id: ReportColumnId): ReportColumn => ({ id, unit: 'rupiah', compares: true });
  return [
    tableOf({
      id: 'stores',
      label: { id: 'store', unit: 'text', compares: false },
      rows: scope.storeIds.map((id) => ({ key: id, label: scope.stores.get(id) ?? '' })),
      total: scope.storeIds.length > 1,
      columns: [
        { column: rupiah('payments'), now: now.payments, before: before.payments },
        { column: rupiah('income'), now: now.income, before: before.income },
        {
          column: rupiah('profit'),
          now: now.profit,
          before: before.profit,
          total: now.together,
          totalBefore: before.together,
        },
        {
          column: { id: 'margin', unit: 'permille', compares: true },
          now: margin(now),
          before: margin(before),
          total: totalMargin(now),
          totalBefore: totalMargin(before),
        },
        {
          column: { id: 'returned', unit: 'count', compares: true },
          now: now.returned,
          before: before.returned,
        },
        { column: rupiah('cashDifference'), now: now.cash, before: before.cash },
      ],
    }),
  ];
}

/** How customers paid: cash, QRIS, EDC or transfer. */
const METHODS = ['cash', 'qris', 'edc', 'transfer'] as const;

async function paymentsByMethod(
  db: TenantDb,
  storeIds: readonly string[],
  period: Period,
): Promise<Map<string, number>> {
  const sums = new Map<string, number>(METHODS.map((method) => [method, 0]));
  if (storeIds.length === 0) return sums;
  const rows = await db
    .selectFrom('moneyEntries as e')
    .leftJoin('moneyAccounts as a', (join) =>
      join.on(sql<boolean>`e.account = 'account:' || a.id::text`),
    )
    .select([
      sql<string>`COALESCE(a.kind, 'drawer')`.as('kind'),
      sql<string>`COALESCE(SUM(e.amount), 0)`.as('value'),
    ])
    .where('e.storeId', 'in', [...storeIds])
    .where('e.kind', '=', 'payment_received')
    .where(MOVED_MONEY)
    .where('e.voidedAt', 'is', null)
    .where('e.createdAt', '>=', String(period.fromMs))
    .where('e.createdAt', '<', String(period.beforeMs))
    .groupBy(sql`1`)
    .execute();
  for (const row of rows) {
    // Money into a drawer, the main one or another, is cash.
    const method = row.kind === 'drawer' ? 'cash' : row.kind;
    sums.set(method, (sums.get(method) ?? 0) + Number(row.value));
  }
  return sums;
}

/** Days since a moment, at the end of a period: how old something owed is. */
export const AGES = [
  { term: 'age.upTo30', upTo: 30 },
  { term: 'age.upTo60', upTo: 60 },
  { term: 'age.upTo90', upTo: 90 },
  { term: 'age.over90', upTo: Number.POSITIVE_INFINITY },
] as const;

export function ageOf(sinceMs: number, atMs: number): (typeof AGES)[number]['term'] {
  const days = Math.max(0, Math.floor((atMs - sinceMs) / DAY_MS));
  return (AGES.find((age) => days <= age.upTo) ?? AGES[AGES.length - 1]!).term;
}

/** Uang: how customers paid, what customers still owe, and what the stores owe suppliers, by age. */
async function moneyReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const moneySet = await scope.readable(MONEY_PERMISSION.read);
  const moneyIds = scope.storeIds.filter((id) => moneySet.has(id));
  const billsSet = await scope.readable(PURCHASING_PERMISSION.bills);
  const billIds = scope.storeIds.filter((id) => billsSet.has(id));
  const tables: ReportTable[] = [];

  if (moneyIds.length > 0) {
    const now = await paymentsByMethod(db, moneyIds, scope.now);
    const before = await paymentsByMethod(db, moneyIds, scope.before);
    const total = sumOf(now.values());
    const totalBefore = sumOf(before.values());
    const shares = (sums: Map<string, number>, whole: number | null) =>
      new Map([...sums].map(([key, value]) => [key, permille(value, whole)] as const));
    tables.push(
      tableOf({
        id: 'methods',
        label: { id: 'method', unit: 'text', compares: false },
        // Largest first, as the owner reads them; a tie keeps the methods' own order.
        rows: [...METHODS]
          .sort((a, b) => (now.get(b) ?? 0) - (now.get(a) ?? 0))
          .map((method) => ({
            key: method,
            label: method,
            term: `method.${method}` as const,
          })),
        total: true,
        columns: [
          { column: { id: 'amount', unit: 'rupiah', compares: true }, now, before },
          {
            column: { id: 'share', unit: 'permille', compares: true },
            now: shares(now, total),
            before: shares(before, totalBefore),
            total: total === 0 ? null : 1000,
            totalBefore: totalBefore === 0 ? null : 1000,
          },
        ],
      }),
    );

    const owing = await customersInDebt(db, moneyIds, scope.now.beforeMs);
    const amounts = new Map<string, number>(AGES.map((age) => [age.term, 0]));
    const counts = new Map<string, number>(AGES.map((age) => [age.term, 0]));
    for (const one of owing) {
      const age = ageOf(one.firstAt, Math.min(scope.now.beforeMs, scope.nowMs));
      amounts.set(age, (amounts.get(age) ?? 0) + one.owed);
      counts.set(age, (counts.get(age) ?? 0) + 1);
    }
    tables.push(
      tableOf({
        id: 'owed',
        label: { id: 'age', unit: 'text', compares: false },
        rows: AGES.map((age) => ({ key: age.term, label: age.term, term: age.term })),
        total: true,
        snapshot: true,
        columns: [
          { column: { id: 'unpaid', unit: 'rupiah', compares: false }, now: amounts },
          { column: { id: 'records', unit: 'count', compares: false }, now: counts },
        ],
      }),
    );
  }

  if (billIds.length > 0) {
    const at = Math.min(scope.now.beforeMs, scope.nowMs);
    const bills = await standingBills(db, billIds, scope.now.beforeMs);
    const LATE = ['notDue', 'late30', 'late60', 'lateMore'] as const;
    const cells = new Map<string, Map<string, number>>();
    for (const bill of bills) {
      const late =
        bill.dueOn === null || bill.dueOn + DAY_MS > at
          ? 0
          : Math.floor((at - bill.dueOn) / DAY_MS);
      const column =
        late === 0 ? 'notDue' : late <= 30 ? 'late30' : late <= 60 ? 'late60' : 'lateMore';
      const row = cells.get(bill.supplierId) ?? new Map<string, number>();
      row.set('owed', (row.get('owed') ?? 0) + bill.owed);
      row.set(column, (row.get(column) ?? 0) + bill.owed);
      cells.set(bill.supplierId, row);
    }
    const ids = [...cells.keys()];
    const names =
      ids.length === 0
        ? new Map<string, string>()
        : new Map(
            (
              await db
                .selectFrom('purchasingSuppliers')
                .select(['id', 'name'])
                .where('id', 'in', ids)
                .execute()
            ).map((s) => [s.id, s.name] as const),
          );
    const rows = ids
      .map((id) => ({ key: id, label: names.get(id) ?? '' }))
      .sort(
        (a, b) =>
          (cells.get(b.key)?.get('owed') ?? 0) - (cells.get(a.key)?.get('owed') ?? 0) ||
          a.label.localeCompare(b.label),
      );
    const columnOf = (id: ReportColumnId): Counted => ({
      column: { id, unit: 'rupiah', compares: false },
      now: new Map(ids.map((key) => [key, cells.get(key)?.get(id) ?? 0] as const)),
    });
    const table = tableOf({
      id: 'suppliers',
      label: { id: 'supplier', unit: 'text', compares: false },
      rows,
      total: true,
      snapshot: true,
      columns: [columnOf('owed'), ...LATE.map(columnOf)],
    });
    // Nothing owed still says so, rather than dropping the table.
    tables.push(
      rows.length > 0
        ? table
        : {
            ...table,
            columns: [
              table.columns[0]!,
              ...(['owed', ...LATE] as const).map((id) => ({
                id,
                unit: 'rupiah' as const,
                compares: false,
              })),
            ],
            total: null,
          },
    );
  }
  return tables;
}

/** The reports counted for one period beside the one before; `months` sets periods side by side. */
type PeriodReport = Exclude<ReportId, 'months'>;

const REPORTS: Readonly<
  Record<PeriodReport, (db: TenantDb, scope: ReportScope) => Promise<ReportTable[]>>
> = {
  stores: storesReport,
  profit: profitReport,
  balance: balanceReport,
  cashflow: cashflowReport,
  accountant: accountantReport,
  sales: salesReport,
  repairs: repairsReport,
  returns: returnsReport,
  staff: staffReport,
  stock: stockReport,
  money: moneyReport,
  // One taxpayer: every store together, whichever store is picked.
  tax: async (db, scope) => taxReport(db, scope, await allStoreIds(db)),
};

/**
 * One report as the person: the stores they may open reports in (`storeIds`), or only the one
 * asked, which must be one of them.
 */
/** The stores of the business, every one. */
async function allStoreIds(db: TenantDb): Promise<string[]> {
  return (await db.selectFrom('stores').select('id').execute()).map((store) => store.id);
}

function scopeOf(
  stores: readonly { readonly id: string; readonly name: string }[],
  periods: { now: Period; before: Period },
  readable: (permission: string) => Promise<readonly string[]>,
  nowMs: number,
  books: readonly string[] = [],
): ReportScope {
  return {
    storeIds: stores.map((store) => store.id),
    stores: new Map(stores.map((store) => [store.id, store.name] as const)),
    now: periods.now,
    before: periods.before,
    nowMs,
    books: new Set(books),
    readable: async (permission) => {
      const set = new Set(await readable(permission));
      return new Set(stores.map((store) => store.id).filter((id) => set.has(id)));
    },
  };
}

/**
 * A report's tables as counted now: a closed month's as they were kept, and the first open month's
 * Laba rugi and Arus kas with what changed in the closed ones since (months.ts).
 */
async function tablesOf(
  db: TenantDb,
  report: PeriodReport,
  scope: ReportScope,
  key: string | null,
  closes: readonly MonthClose[],
  firstOpen: string,
): Promise<ReportTable[]> {
  const keptIn = (period: Period) => {
    const month = wholeMonth(period.from, period.to);
    return month === null || key === null || !isFrozen(report)
      ? undefined
      : closes.find((close) => close.month === month)?.figures[key]?.[report];
  };
  const kept = keptIn(scope.now);
  // Kept figures were counted with the closing owner's reads: they are served only to someone who
  // reads buy prices in every store asked, as the live report is; anyone else gets the live count,
  // which leaves out what they may not read.
  const readsKept = isFrozen(report) && (await readsCostsEverywhere(scope));
  if (kept !== undefined && readsKept) return kept;
  const tables = await REPORTS[report](db, scope);
  const read =
    key === null || !readsKept || !opensBooks(scope.now, firstOpen)
      ? tables
      : await withCorrection(db, report, tables, scope, key, closes);
  if (!readsKept) return read;
  // The period before stands as its own report shows it: as kept, or with the correction it carries.
  const before =
    keptIn(scope.before) ??
    (key !== null && scope.before !== scope.now && opensBooks(scope.before, firstOpen)
      ? await tablesOf(db, report, { ...scope, now: scope.before }, key, closes, firstOpen)
      : undefined);
  return before === undefined ? read : besideKept(read, before);
}

/** Whether the period is the first open month, or its first days: it carries Koreksi bulan lalu. */
function opensBooks(period: Period, firstOpen: string): boolean {
  return period.from === monthStart(firstOpen) && period.to <= monthEnd(firstOpen);
}

/** What Koreksi bulan lalu counts in a period; null for one that carries none. */
function lateRecords(
  period: Period,
  closes: readonly MonthClose[],
  firstOpen: string,
): Stretch | null {
  const month = wholeMonth(period.from, period.to);
  const at = closes.findIndex((close) => close.month === month);
  if (at >= 0) return correctedBy(closes.slice(0, at), closes[at]!.closedAt);
  return opensBooks(period, firstOpen) ? correctedBy(closes) : null;
}

/**
 * The records a cell of Laba rugi counts, and what they must come to while months are closed: a
 * closed month's are those it closed with, and Koreksi bulan lalu's are the ones that came after.
 */
async function profitBooks(
  db: TenantDb,
  scope: ReportScope,
  table: 'profit' | 'costs',
  row: string,
  key: string | null,
  closes: readonly MonthClose[],
  firstOpen: string,
): Promise<ProfitBooks> {
  const plain = { stretches: [scope.now] };
  if (key === null || closes.length === 0) return plain;
  const month = wholeMonth(scope.now.from, scope.now.to);
  const at = closes.findIndex((close) => close.month === month);
  if (!(await readsCostsEverywhere(scope))) return plain;
  const kept = closes[at] ?? null;
  // An open month's own lines are counted from their records as they are now.
  const corrected = table === 'profit' && (row === '' || row === 'correction');
  if (kept === null && !(corrected && opensBooks(scope.now, firstOpen))) return plain;
  const own: Stretch = kept === null ? scope.now : { ...scope.now, upTo: kept.closedAt };
  const late = lateRecords(scope.now, closes, firstOpen);
  const profit = (await tablesOf(db, 'profit', scope, key, closes, firstOpen)).find(
    (one) => one.id === table,
  );
  const figure = (term: string) => profit?.rows.find((one) => one.key === term)?.values[0] ?? 0;
  // Someone who does not see pay opens the records without it, so it is no part of what is missing.
  const hidden = corrected && !(await seesPay(scope));
  const pay = hidden
    ? (row === '' ? figure('salaries') : 0) +
      (late === null ? 0 : await payIn(db, scope.storeIds, late))
    : 0;
  return {
    stretches: [
      ...(row === 'correction' ? [] : [own]),
      ...(corrected && late !== null ? [late] : []),
    ],
    comesTo: (row === '' ? (profit?.total?.values[0] ?? 0) : figure(row)) - pay,
  };
}

/** What Arus kas shows on the flow opened ('' what was left), nothing where it shows none. */
function cashflowFigure(row: string, [table]: readonly ReportTable[]): number {
  if (row !== '' && !isFlow(row)) throw new ApiError('VALIDATION_FAILED');
  const found = row === '' ? table?.total : table?.rows.find((one) => one.key === row);
  return found?.values[0] ?? 0;
}

/** Whether the person reads buy prices in every store the report reads. */
async function readsCostsEverywhere(scope: ReportScope): Promise<boolean> {
  return (await profitStores(scope)).ids.length === scope.storeIds.length;
}

/** A report's tables as the person reads them: pay counted in Biaya toko where they do not see it. */
async function readTables(...args: Parameters<typeof tablesOf>): Promise<ReportTable[]> {
  const [db, report, scope, key, closes, firstOpen] = args;
  const tables = await tablesOf(...args);
  if (await seesPay(scope)) return tables;
  const merged = payInCosts(tables);
  if (report !== 'profit' || key === null || !(await readsCostsEverywhere(scope))) return merged;
  const lateIn = async (period: Period) => {
    const late = lateRecords(period, closes, firstOpen);
    return late === null ? 0 : payIn(db, scope.storeIds, late);
  };
  return latePayInCosts(merged, {
    now: await lateIn(scope.now),
    before: await lateIn(scope.before),
  });
}

/**
 * Laba rugi month by month: each month of the period a column, as Laba rugi shows that month on its
 * own (a closed one as it was kept, the first open one with Koreksi bulan lalu), so the columns
 * add up to what the business earned. Months before the business began are left out.
 */
async function monthsReport(
  db: TenantDb,
  scope: ReportScope,
  key: string | null,
  closes: readonly MonthClose[],
  firstOpen: string,
): Promise<ReportTable[]> {
  const first = closes[0]?.month ?? firstOpen;
  const months: { readonly month: string; readonly profit: ReportTable }[] = [];
  let month = scope.now.from.slice(0, 7);
  for (; month <= scope.now.to.slice(0, 7); month = monthAfter(month)) {
    if (month < first) continue;
    const end = monthEnd(month) < scope.now.to ? monthEnd(month) : scope.now.to;
    const { now } = periodsOf(monthStart(month), end);
    // Beside itself: the month before has its own column.
    const own: ReportScope = { ...scope, now, before: now };
    const profit = (await readTables(db, 'profit', own, key, closes, firstOpen)).find(
      (table) => table.id === 'profit',
    );
    if (profit !== undefined) months.push({ month, profit });
  }
  const cell = (table: ReportTable, line: string) =>
    table.rows.find((row) => row.key === line)?.values[0] ?? 0;
  const lines = [...PROFIT_LINES, 'correction' as const].filter((line) =>
    months.some(({ profit }) => cell(profit, line) !== 0),
  );
  if (months.length === 0) return [];
  const rowOf = (row: Pick<ReportRow, 'key' | 'label' | 'term'>, values: number[]): ReportRow => ({
    ...row,
    values: [...values, values.reduce((sum, value) => sum + value, 0)],
    before: [...values.map(() => null), null],
  });
  return [
    {
      id: 'months',
      columns: [
        { id: 'line', unit: 'text', compares: false },
        ...months.map((one): ReportColumn => ({
          id: 'month',
          unit: 'rupiah',
          compares: false,
          month: one.month,
        })),
        { id: 'amount', unit: 'rupiah', compares: false },
      ],
      rows: lines.map((line) =>
        rowOf(
          { key: line, label: '', term: `line.${line}` },
          months.map(({ profit }) => cell(profit, line)),
        ),
      ),
      total: rowOf(
        { key: '', label: 'Total', term: 'netProfit' },
        months.map(({ profit }) => profit.total?.values[0] ?? 0),
      ),
      snapshot: false,
    },
  ];
}

/**
 * Closes a month for the whole business: every frozen report kept for each store and for all of
 * them, as they read now. The caller has checked the person and their approval PIN.
 */
export async function closeMonth(
  db: TenantDb,
  args: {
    readonly tenantId: string;
    readonly month: string;
    readonly userId: string;
    readonly readable: (permission: string) => Promise<readonly string[]>;
    readonly nowMs: number;
    readonly today: string;
  },
): Promise<void> {
  const stores = await db.selectFrom('stores').select(['id', 'name']).orderBy('name').execute();
  const ids = stores.map((store) => store.id);
  if (!(await keepsAllBooks(args.readable, ids))) throw new ApiError('PERMISSION_DENIED');
  const closes = await standingCloses(db);
  const firstOpen = await firstOpenMonth(db, closes);
  const rule = monthRule(args.month, monthsOf(closes), firstOpen, args.today);
  if (!('can' in rule) || rule.can !== 'close') {
    throw new ApiError('VALIDATION_FAILED', { cannot: 'cannot' in rule ? rule.cannot : 'closed' });
  }
  const periods = periodsOf(monthStart(args.month), monthEnd(args.month));
  const figures: MonthFigures = {};
  for (const [key, set] of [
    ...stores.map((store) => [store.id, [store]] as const),
    [ALL_STORES, stores] as const,
  ]) {
    const scope = scopeOf(set, periods, args.readable, args.nowMs);
    const kept: MonthFigures[string] = {};
    for (const report of FROZEN_REPORTS) {
      kept[report] = await tablesOf(db, report, scope, key, closes, firstOpen);
    }
    figures[key] = kept;
  }
  await db
    .insertInto('reportMonthCloses')
    .values({
      id: uuidv7(args.nowMs),
      tenantId: args.tenantId,
      month: args.month,
      closedAt: String(args.nowMs),
      closedBy: args.userId,
      figures: JSON.stringify(figures),
    })
    .execute();
}

/** Opens the last closed month again, keeping who did it and why beside the close. */
export async function reopenMonth(
  db: TenantDb,
  args: {
    readonly month: string;
    readonly userId: string;
    readonly reason: string;
    readonly readable: (permission: string) => Promise<readonly string[]>;
    readonly nowMs: number;
    readonly today: string;
  },
): Promise<void> {
  if (!(await keepsAllBooks(args.readable, await allStoreIds(db)))) {
    throw new ApiError('PERMISSION_DENIED');
  }
  const closes = await standingCloses(db);
  const rule = monthRule(
    args.month,
    monthsOf(closes),
    await firstOpenMonth(db, closes),
    args.today,
  );
  if (!('can' in rule) || rule.can !== 'reopen') {
    throw new ApiError('VALIDATION_FAILED', { cannot: 'cannot' in rule ? rule.cannot : 'open' });
  }
  await db
    .updateTable('reportMonthCloses')
    .set({ reopenedAt: String(args.nowMs), reopenedBy: args.userId, reopenReason: args.reason })
    .where('month', '=', args.month)
    .where('reopenedAt', 'is', null)
    .execute();
}

/** Whether the person may take Untuk akuntan's jurnal, and the jurnal when it is asked. */
async function journalPart(
  db: TenantDb,
  scope: ReportScope,
  asked: boolean,
): Promise<Pick<ReportRes, 'readsJournal' | 'journal'>> {
  const reads = await readsJournal(scope);
  if (!asked) return { readsJournal: reads };
  if (!reads) throw new ApiError('PERMISSION_DENIED');
  return { readsJournal: true, journal: await journalOf(db, scope) };
}

export async function runReport(
  db: TenantDb,
  req: ReportReq,
  storeIds: readonly string[],
  readable: (permission: string) => Promise<readonly string[]>,
  nowMs: number,
  today: string,
  /** The stores whose books the person reads as an accountant does (`platform.read_books`). */
  books: readonly string[] = [],
  /** The asking device's store: only its records open from a figure's list. */
  deviceStoreId: string | null = null,
): Promise<ReportRes> {
  if (req.storeId !== undefined && !storeIds.includes(req.storeId)) {
    throw new ApiError('PERMISSION_DENIED');
  }
  // Pajak is the business's, so it reads every store whichever one is picked.
  const asked = req.storeId === undefined || req.report === 'tax' ? storeIds : [req.storeId];
  const stores =
    asked.length === 0
      ? []
      : await db
          .selectFrom('stores')
          .select(['id', 'name'])
          .where('id', 'in', [...asked])
          .orderBy('name')
          .execute();
  const payReaders = new Set(await readable(PAY_PERMISSION.read));
  const payAsTotal = stores.some((store) => books.includes(store.id) && !payReaders.has(store.id));
  const { from, to } = payAsTotal ? wholeMonthsOf(req.from, req.to, today) : req;
  const { now, before } = periodsOf(from, to);
  const scope = scopeOf(stores, { now, before }, readable, nowMs, books);
  const all = await allStoreIds(db);
  const closes = await standingCloses(db);
  const firstOpen = await firstOpenMonth(db, closes);
  const key = figuresKey(scope, req.storeId, all);
  const month = wholeMonth(now.from, now.to);
  return {
    report: req.report,
    from: now.from,
    to: now.to,
    beforeFrom: before.from,
    beforeTo: before.to,
    stores: stores.map((store) => ({ id: store.id, name: store.name })),
    today,
    opens: await opensRecords(scope),
    ...(req.open === undefined
      ? {
          tables:
            req.report === 'months'
              ? await monthsReport(db, scope, key, closes, firstOpen)
              : await readTables(db, req.report, scope, key, closes, firstOpen),
        }
      : await recordsOf(
          db,
          scope,
          req.open,
          req.open.table === 'profit' || req.open.table === 'costs'
            ? await profitBooks(db, scope, req.open.table, req.open.row, key, closes, firstOpen)
            : req.open.table === 'cashflow'
              ? {
                  stretches: [now],
                  comesTo: cashflowFigure(
                    req.open.row,
                    await readTables(db, 'cashflow', scope, key, closes, firstOpen),
                  ),
                }
              : { stretches: [now] },
          deviceStoreId,
        ).then(({ table, cut }) => ({ tables: [table], cut }))),
    ...(req.report === 'accountant' ? await journalPart(db, scope, req.journal === true) : {}),
    ...(req.report === 'tax'
      ? {
          tax: await taxPart(db, all, readable, scope.books, now.to, today),
        }
      : {}),
    // A closed month keeps only these reports, so only they say whether it is closed.
    ...(month === null || req.open !== undefined || !isFrozen(req.report)
      ? {}
      : { month: await monthState(db, month, closes, firstOpen, today, readable, all) }),
  };
}

/**
 * Whether the figures open their records: not where the person reads a store's books as an
 * accountant, holding less than its records take. The records ask for those permissions themselves.
 */
async function opensRecords(scope: ReportScope): Promise<boolean> {
  for (const permission of [
    PLATFORM_PERMISSION.viewOverview,
    INVENTORY_PERMISSION.readCost,
    PAY_PERMISSION.read,
  ]) {
    const held = await scope.readable(permission);
    if ([...scope.books].some((id) => scope.storeIds.includes(id) && !held.has(id))) return false;
  }
  return true;
}

/** Pajak beside its table: the settings, and the finished months to pay for whoever reads the books. */
async function taxPart(
  db: TenantDb,
  all: readonly string[],
  readable: (permission: string) => Promise<readonly string[]>,
  books: ReadonlySet<string>,
  to: string,
  today: string,
): Promise<NonNullable<ReportRes['tax']>> {
  const canChange = await keepsAllBooks(readable, all);
  const reads = await readsAllBooks(readable, books, all);
  const payments = reads ? await taxPayments(db, all, to) : [];
  return {
    settings: await taxSettings(db),
    canChange,
    payments: payments.filter(({ month }) => month < today.slice(0, 7)),
  };
}

/** A whole month's books: closed or not, by whom, and what the person may do with it. */
async function monthState(
  db: TenantDb,
  month: string,
  closes: readonly MonthClose[],
  firstOpen: string,
  today: string,
  readable: (permission: string) => Promise<readonly string[]>,
  all: readonly string[],
): Promise<NonNullable<ReportRes['month']>> {
  const close = closes.find((one) => one.month === month);
  const by =
    close === undefined
      ? undefined
      : ((
          await db
            .selectFrom('users')
            .select('name')
            .where('id', '=', close.closedBy)
            .executeTakeFirst()
        )?.name ?? '');
  const rule = (await keepsAllBooks(readable, all))
    ? monthRule(month, monthsOf(closes), firstOpen, today)
    : { cannot: 'notOwner' as const };
  return {
    month,
    ...(close === undefined ? {} : { closed: { at: close.closedAt, by: by ?? '' } }),
    ...rule,
  };
}
