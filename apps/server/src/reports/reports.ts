// Laporan (docs/product-scope.md, "Laporan and Pembukuan"): the fixed owner reports, counted as the
// person when opened, for a period beside the one just before it. Each column needs its own read
// permission store by store: a store where the person may not read a column shows no figure there,
// never 0, and a column nobody may read is left out.
import {
  REPORT_MAX_DAYS,
  comparedPeriod,
  type ReportColumn,
  type ReportColumnId,
  type ReportId,
  type ReportReq,
  type ReportRes,
  type ReportRow,
  type ReportTable,
  type ReportTableId,
  type ReportTerm,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION, SYSTEM_ACCOUNT, type ProfitLine } from '@bolusi/modules/money';
import { PURCHASING_PERMISSION } from '@bolusi/modules/purchasing';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { sql } from 'kysely';

import { dayStart, measureRows, standingBills } from '../ai/catalog.js';
import { storeProfits } from '../ai/profit.js';
import { ApiError } from '../errors.js';

const DAY_MS = 86_400_000;

/** One period a report counts: store days, both ends included, and their instants. */
export interface Period {
  readonly from: string;
  readonly to: string;
  readonly fromMs: number;
  readonly beforeMs: number;
}

/** The period asked and the one it is compared with (`comparedPeriod`). */
export function periodsOf(from: string, to: string): { now: Period; before: Period } {
  const fromMs = dayStart(from);
  const beforeMs = dayStart(to) + DAY_MS;
  if (Number.isNaN(fromMs) || Number.isNaN(beforeMs) || beforeMs <= fromMs) {
    throw new ApiError('VALIDATION_FAILED');
  }
  if ((beforeMs - fromMs) / DAY_MS > REPORT_MAX_DAYS) throw new ApiError('VALIDATION_FAILED');
  const compared = comparedPeriod(from, to);
  return {
    now: { from, to, fromMs, beforeMs },
    before: {
      ...compared,
      fromMs: dayStart(compared.from),
      beforeMs: dayStart(compared.to) + DAY_MS,
    },
  };
}

/** What a report is counted for: the stores, the periods, and where each permission reaches. */
export interface ReportScope {
  readonly storeIds: readonly string[];
  readonly stores: ReadonlyMap<string, string>;
  readonly now: Period;
  readonly before: Period;
  /** The stores of `storeIds` where the person holds a permission. */
  readonly readable: (permission: string) => Promise<ReadonlySet<string>>;
  readonly nowMs: number;
}

/** A column with its cells: one per row key, null where it is not read. */
interface Counted {
  readonly column: ReportColumn;
  readonly now: ReadonlyMap<string, number | null>;
  readonly before?: ReadonlyMap<string, number | null>;
  /** The total row's cell; absent, the rows are added up (null if any row is null). */
  readonly total?: number | null;
  readonly totalBefore?: number | null;
}

/** A share in tenths of a percent, or null when there is nothing to share. */
function permille(part: number | null, whole: number | null): number | null {
  if (part === null || whole === null || whole === 0) return null;
  return Math.round((part * 1000) / whole);
}

function sumOf(cells: Iterable<number | null>): number | null {
  let sum = 0;
  for (const cell of cells) {
    if (cell === null) return null;
    sum += cell;
  }
  return sum;
}

/**
 * A table from its columns: rows in the order given, columns nobody may read left out. A column
 * every one of whose cells is null is not read anywhere asked.
 */
function tableOf(input: {
  readonly id: ReportTableId;
  readonly label: ReportColumn;
  readonly rows: readonly { key: string; label: string; term?: ReportTerm }[];
  readonly columns: readonly Counted[];
  readonly total: boolean;
  readonly snapshot?: boolean;
}): ReportTable {
  const kept = input.columns.filter((counted) =>
    input.rows.some((row) => (counted.now.get(row.key) ?? null) !== null),
  );
  const rowOf = (
    key: string,
    label: string,
    term: ReportTerm | undefined,
    cells: Counted[],
  ): ReportRow => ({
    key,
    label,
    ...(term === undefined ? {} : { term }),
    values: cells.map((c) => c.now.get(key) ?? null),
    before: cells.map((c) => (c.before === undefined ? null : (c.before.get(key) ?? null))),
  });
  const rows: ReportRow[] = input.rows.map((row) => rowOf(row.key, row.label, row.term, kept));
  const total: ReportRow | null = !input.total
    ? null
    : {
        key: '',
        label: 'Total',
        term: 'total',
        values: kept.map((c) =>
          c.total !== undefined ? c.total : sumOf(input.rows.map((r) => c.now.get(r.key) ?? null)),
        ),
        before: kept.map((c) =>
          c.before === undefined
            ? null
            : c.totalBefore !== undefined
              ? c.totalBefore
              : sumOf(input.rows.map((r) => c.before?.get(r.key) ?? null)),
        ),
      };
  return {
    id: input.id,
    columns: [input.label, ...kept.map((c) => c.column)],
    rows,
    total,
    snapshot: input.snapshot === true,
  };
}

/** Rows keyed by store, each store where the person holds `permission` read, the rest null. */
function byStore(
  scope: ReportScope,
  readable: ReadonlySet<string>,
  rows: readonly { key: string; value: number }[],
): Map<string, number | null> {
  const values = new Map(rows.map((row) => [row.key, row.value] as const));
  return new Map(
    scope.storeIds.map((id) => [id, readable.has(id) ? (values.get(id) ?? 0) : null] as const),
  );
}

/** The parts of Laba rugi that are money coming in rather than costs. */
const INCOME_LINES: readonly ProfitLine[] = ['revenue', 'sales', 'otherIncome', 'shipped'];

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
    const asRows = (map: Map<string, number>) => [...map].map(([key, value]) => ({ key, value }));
    return {
      payments: byStore(scope, money, await measureRows(db, 'money.payments', args(money))),
      income: byStore(scope, cost, asRows(income)),
      profit: byStore(scope, cost, asRows(profit)),
      returned: byStore(scope, repair, await measureRows(db, 'repair.returned', args(repair))),
      cash: byStore(scope, money, await cashDifferences(db, ids(money), period)),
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
  const totalMargin = (of: typeof now) =>
    permille(sumOf(of.profit.values()), sumOf(of.income.values()));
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
        { column: rupiah('profit'), now: now.profit, before: before.profit },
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
const AGES = [
  { term: 'age.upTo30', upTo: 30 },
  { term: 'age.upTo60', upTo: 60 },
  { term: 'age.upTo90', upTo: 90 },
  { term: 'age.over90', upTo: Number.POSITIVE_INFINITY },
] as const;

function ageOf(sinceMs: number, atMs: number): (typeof AGES)[number]['term'] {
  const days = Math.max(0, Math.floor((atMs - sinceMs) / DAY_MS));
  return (AGES.find((age) => days <= age.upTo) ?? AGES[AGES.length - 1]!).term;
}

/**
 * What customers still owed at the end of the period (Bayar nanti), each servisan or sale apart:
 * what was charged to them less what they paid, aged from when it was first charged.
 */
async function customersOwing(
  db: TenantDb,
  storeIds: readonly string[],
  beforeMs: number,
): Promise<{ readonly firstAt: number; readonly owed: number }[]> {
  if (storeIds.length === 0) return [];
  const rows = await db
    .selectFrom('moneyLines')
    .select([
      sql<string>`MIN(CASE WHEN debit > 0 THEN at END)`.as('firstAt'),
      sql<string>`SUM(debit - credit)`.as('owed'),
    ])
    .where('storeId', 'in', [...storeIds])
    .where('account', '=', SYSTEM_ACCOUNT.receivable)
    .where('at', '<', String(beforeMs))
    .groupBy(['storeId', sql`COALESCE(document_id, entry_id)`])
    .having(sql<boolean>`SUM(debit - credit) > 0`)
    .execute();
  return rows.map((row) => ({ firstAt: Number(row.firstAt), owed: Number(row.owed) }));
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
        rows: METHODS.map((method) => ({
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

    const owing = await customersOwing(db, moneyIds, scope.now.beforeMs);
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

const REPORTS: Readonly<
  Record<ReportId, (db: TenantDb, scope: ReportScope) => Promise<ReportTable[]>>
> = {
  stores: storesReport,
  money: moneyReport,
};

/**
 * One report as the person: the stores they may open reports in (`storeIds`), or only the one
 * asked, which must be one of them.
 */
export async function runReport(
  db: TenantDb,
  req: ReportReq,
  storeIds: readonly string[],
  readable: (permission: string) => Promise<readonly string[]>,
  nowMs: number,
  today: string,
): Promise<ReportRes> {
  const { now, before } = periodsOf(req.from, req.to);
  if (req.storeId !== undefined && !storeIds.includes(req.storeId)) {
    throw new ApiError('PERMISSION_DENIED');
  }
  const asked = req.storeId === undefined ? storeIds : [req.storeId];
  const stores =
    asked.length === 0
      ? []
      : await db
          .selectFrom('stores')
          .select(['id', 'name'])
          .where('id', 'in', [...asked])
          .orderBy('name')
          .execute();
  const scope: ReportScope = {
    storeIds: stores.map((store) => store.id),
    stores: new Map(stores.map((store) => [store.id, store.name] as const)),
    now,
    before,
    nowMs,
    readable: async (permission) => {
      const set = new Set(await readable(permission));
      return new Set(stores.map((store) => store.id).filter((id) => set.has(id)));
    },
  };
  return {
    report: req.report,
    from: now.from,
    to: now.to,
    beforeFrom: before.from,
    beforeTo: before.to,
    stores: stores.map((store) => ({ id: store.id, name: store.name })),
    today,
    tables: await REPORTS[req.report](db, scope),
  };
}
