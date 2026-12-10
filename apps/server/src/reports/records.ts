// Laporan › a figure's records: what one cell of a report counts, newest first, read as the person
// in the stores where they hold the column's permission, exactly as the report counted it. The
// figures that open are listed in `REPORT_DRILLS`; a row's cell lists what that row counts, the
// total's lists every row's.
import {
  REPORT_MAX_RECORDS,
  drillable,
  type ReportColumn,
  type ReportReq,
  type ReportRow,
  type ReportTable,
  type ReportTerm,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { sql, type SelectQueryBuilder } from 'kysely';

import { ApiError } from '../errors.js';
import { sumOf, type Period, type ReportScope } from './tables.js';

type Open = NonNullable<ReportReq['open']>;

/** One record behind a figure. */
interface Found {
  readonly key: string;
  readonly at: number;
  /** Its number or name ("K-0123", a part); or, with none, what it is (`term`). */
  readonly label: string;
  readonly term?: ReportTerm;
  /** Where and who, already worded from the stores' and people's own names. */
  readonly store: string;
  readonly person: string | null;
  readonly what?: string | null;
  /** One per figure column of the list. */
  readonly values: readonly (number | null)[];
}

interface Listed {
  readonly figures: readonly ReportColumn[];
  readonly found: readonly Found[];
}

const NONE = 'none';
/** One more than shown, to know the list was cut. */
const LIMIT = REPORT_MAX_RECORDS + 1;

function inPeriod<DB, TB extends keyof DB, O>(
  query: SelectQueryBuilder<DB, TB, O>,
  column: string,
  period: Period,
): SelectQueryBuilder<DB, TB, O> {
  return query
    .where(sql.ref(column), '>=', String(period.fromMs))
    .where(sql.ref(column), '<', String(period.beforeMs));
}

const rupiah = (id: ReportColumn['id']): ReportColumn => ({ id, unit: 'rupiah', compares: false });
const count = (id: ReportColumn['id']): ReportColumn => ({ id, unit: 'count', compares: false });

/** The stores of the report where the person holds `permission`, refused when none. */
async function storesWith(scope: ReportScope, permission: string): Promise<string[]> {
  const set = await scope.readable(permission);
  const ids = scope.storeIds.filter((id) => set.has(id));
  if (ids.length === 0) throw new ApiError('PERMISSION_DENIED');
  return ids;
}

/** Money customers paid: a store's, a method's, or all. */
async function payments(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, MONEY_PERMISSION.read);
  let query = db
    .selectFrom('moneyEntries as e')
    .leftJoin('moneyAccounts as a', (join) =>
      join.on(sql<boolean>`e.account = 'account:' || a.id::text`),
    )
    .leftJoin('users as u', 'u.id', 'e.createdBy')
    .select([
      'e.id',
      'e.storeId',
      'e.createdAt as at',
      'e.amount',
      'e.documentLabel',
      'u.name as person',
    ])
    .where('e.storeId', 'in', ids)
    .where('e.kind', '=', 'payment_received')
    .where('e.voidedAt', 'is', null);
  query = inPeriod(query, 'e.created_at', scope.now);
  if (open.table === 'stores' && open.row !== '') query = query.where('e.storeId', '=', open.row);
  if (open.table === 'methods' && open.row !== '') {
    // Money into a drawer, the main one or another, is cash.
    query = query.where(sql<string>`COALESCE(NULLIF(a.kind, 'drawer'), 'cash')`, '=', open.row);
  }
  const rows = await query.orderBy('e.createdAt', 'desc').orderBy('e.id').limit(LIMIT).execute();
  return {
    figures: [rupiah(open.column === 'payments' ? 'payments' : 'amount')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.documentLabel ?? '',
      ...(row.documentLabel === null ? { term: 'record.payment' as const } : {}),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      values: [Number(row.amount)],
    })),
  };
}

/** Servisan handed back or cancelled: by store, technician, repair type or who cancelled. */
async function tickets(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  ended: 'returned' | 'cancelled',
): Promise<Listed> {
  const ids = await storesWith(scope, REPAIR_PERMISSION.read);
  const atColumn = ended === 'returned' ? 't.returned_at' : 't.cancelled_at';
  let query = db
    .selectFrom('repairTickets as t')
    .leftJoin('users as u', 'u.id', ended === 'returned' ? 't.technicianId' : 't.cancelledBy')
    .select([
      't.id',
      't.storeId',
      't.ticketNumber',
      't.deviceBrand',
      't.deviceModel',
      sql<string>`${sql.ref(atColumn)}`.as('at'),
      'u.name as person',
    ])
    .where('t.storeId', 'in', ids);
  query = inPeriod(query, atColumn, scope.now);
  // A servisan handed back counts as work done only when it was not cancelled.
  if (ended === 'returned') query = query.where('t.cancelledAt', 'is', null);
  if (open.row !== '') {
    switch (open.table) {
      case 'stores':
        query = query.where('t.storeId', '=', open.row);
        break;
      case 'technicians':
        query =
          open.row === NONE
            ? query.where('t.technicianId', 'is', null)
            : query.where('t.technicianId', '=', open.row);
        break;
      case 'repairTypes':
        query = query.where(
          sql<boolean>`t.repair_types_json::jsonb @> ${JSON.stringify([{ item: open.row }])}::jsonb`,
        );
        break;
      case 'staff':
        query = query.where('t.cancelledBy', '=', open.row);
        break;
      default:
        break;
    }
  }
  const rows = await query
    .orderBy(sql.ref(atColumn), 'desc')
    .orderBy('t.id')
    .limit(LIMIT)
    .execute();
  return {
    figures: [],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.ticketNumber,
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      what: `${row.deviceBrand} ${row.deviceModel}`.trim(),
      values: [],
    })),
  };
}

/** Kas counts an owner settled short or over: a store's, or those one person counted. */
async function cashCounts(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, MONEY_PERMISSION.read);
  let query = db
    .selectFrom('moneyEntries as a')
    .leftJoin('moneyEntries as c', 'c.id', 'a.relatedEntryId')
    .leftJoin('users as u', (join) =>
      join.on(sql<boolean>`u.id = COALESCE(c.created_by, a.created_by)`),
    )
    .select(['a.id', 'a.storeId', 'a.createdAt as at', 'a.amount', 'u.name as person'])
    .where('a.storeId', 'in', ids)
    .where('a.kind', '=', 'cash_adjusted')
    .where('a.voidedAt', 'is', null);
  query = inPeriod(query, 'a.created_at', scope.now);
  if (open.row !== '') {
    query =
      open.table === 'stores'
        ? query.where('a.storeId', '=', open.row)
        : query.where(sql<string>`COALESCE(c.created_by, a.created_by)`, '=', open.row);
  }
  const rows = await query.orderBy('a.createdAt', 'desc').orderBy('a.id').limit(LIMIT).execute();
  return {
    figures: [rupiah('cashDifference')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: '',
      term: 'record.cashCount',
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      values: [Number(row.amount)],
    })),
  };
}

/** Kas records one person made: bills reduced, or records voided in the days. */
async function kasBy(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  which: 'discounts' | 'voided',
): Promise<Listed> {
  const ids = await storesWith(scope, MONEY_PERMISSION.read);
  const atColumn = which === 'voided' ? 'e.voided_at' : 'e.created_at';
  let query = db
    .selectFrom('moneyEntries as e')
    .leftJoin('users as u', 'u.id', 'e.createdBy')
    .select([
      'e.id',
      'e.storeId',
      sql<string>`${sql.ref(atColumn)}`.as('at'),
      'e.amount',
      'e.documentLabel',
      'u.name as person',
    ])
    .where('e.storeId', 'in', ids);
  query = inPeriod(query, atColumn, scope.now);
  query =
    which === 'discounts'
      ? query.where('e.kind', '=', 'charge_reduced').where('e.voidedAt', 'is', null)
      : query;
  if (open.row !== '') query = query.where('e.createdBy', '=', open.row);
  const rows = await query
    .orderBy(sql.ref(atColumn), 'desc')
    .orderBy('e.id')
    .limit(LIMIT)
    .execute();
  return {
    figures: [rupiah(which === 'discounts' ? 'discounts' : 'amount')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.documentLabel ?? '',
      ...(row.documentLabel === null ? { term: 'record.kas' as const } : {}),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      values: [Number(row.amount)],
    })),
  };
}

/** Sale lines: a part's, a category's, or all, with pieces and money taken. */
async function saleLines(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, MONEY_PERMISSION.read);
  let query = db
    .selectFrom('salesSaleLines as l')
    .innerJoin('salesSales as s', 's.id', 'l.saleId')
    .leftJoin('inventoryItems as i', 'i.id', 'l.itemId')
    .leftJoin('users as u', 'u.id', 's.soldBy')
    .select([
      'l.saleId',
      'l.position',
      's.storeId',
      's.saleNumber',
      's.soldAt as at',
      'l.name',
      'l.qty',
      sql<string>`l.qty * l.unit_price`.as('income'),
      'u.name as person',
    ])
    .where('s.storeId', 'in', ids);
  query = inPeriod(query, 's.sold_at', scope.now);
  if (open.row !== '') {
    if (open.table === 'items') query = query.where('l.itemId', '=', open.row);
    else
      query =
        open.row === NONE
          ? query.where('i.categoryId', 'is', null)
          : query.where('i.categoryId', '=', open.row);
  }
  const rows = await query
    .orderBy('s.soldAt', 'desc')
    .orderBy('l.saleId')
    .orderBy('l.position')
    .limit(LIMIT)
    .execute();
  return {
    figures: [count('sold'), rupiah('income')],
    found: rows.map((row) => ({
      key: `${row.saleId}:${String(row.position)}`,
      at: Number(row.at),
      label: row.saleNumber,
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      what: row.name,
      values: [Number(row.qty), Number(row.income)],
    })),
  };
}

/** Pieces one person put into Rusak, or that their counts found missing. */
async function stockBy(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  which: 'damaged' | 'countedShort',
): Promise<Listed> {
  const ids = await storesWith(scope, INVENTORY_PERMISSION.read);
  let query = db
    .selectFrom('inventoryMovements as m')
    .leftJoin('inventoryItems as i', 'i.id', 'm.itemId')
    .leftJoin('users as u', 'u.id', 'm.userId')
    .select(['m.id', 'm.storeId', 'm.at', 'm.qty', 'i.name', 'u.name as person'])
    .where('m.storeId', 'in', ids);
  query = inPeriod(query, 'm.at', scope.now);
  query =
    which === 'damaged'
      ? query.where('m.kind', 'in', ['moved', 'put_back']).where('m.place', '=', 'rusak')
      : query.where('m.kind', '=', 'counted').where('m.qty', '<', 0);
  if (open.row !== '') query = query.where('m.userId', '=', open.row);
  const rows = await query.orderBy('m.at', 'desc').orderBy('m.id').limit(LIMIT).execute();
  return {
    figures: [count(which)],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.name ?? '',
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      values: [Math.abs(Number(row.qty))],
    })),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Rows keyed by a record's id: a store, a part, a person; some have a row for none. */
const KEYED_BY_ID: ReadonlySet<Open['table']> = new Set([
  'stores',
  'items',
  'categories',
  'technicians',
  'staff',
]);

function listOf(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  if (
    KEYED_BY_ID.has(open.table) &&
    open.row !== '' &&
    !UUID.test(open.row) &&
    !(open.row === NONE && (open.table === 'categories' || open.table === 'technicians'))
  ) {
    throw new ApiError('VALIDATION_FAILED');
  }
  switch (open.column) {
    case 'payments':
    case 'amount':
      return payments(db, scope, open);
    case 'returned':
      return tickets(db, scope, open, 'returned');
    case 'cancelled':
      return tickets(db, scope, open, 'cancelled');
    case 'cashDifference':
      return cashCounts(db, scope, open);
    case 'discounts':
      return kasBy(db, scope, open, 'discounts');
    case 'voided':
      return kasBy(db, scope, open, 'voided');
    case 'sold':
    case 'income':
      return saleLines(db, scope, open);
    case 'damaged':
    case 'countedShort':
      return stockBy(db, scope, open, open.column);
    default:
      throw new ApiError('VALIDATION_FAILED');
  }
}

/**
 * The records behind one figure, newest first, as one table: each record's number or name, its
 * where and who, when, and its own figures. Only `REPORT_DRILLS` figures open.
 */
export async function recordsOf(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
): Promise<{ readonly table: ReportTable; readonly cut: boolean }> {
  if (!drillable(open.table, open.column)) throw new ApiError('VALIDATION_FAILED');
  const listed = await listOf(db, scope, open);
  const shown = listed.found.slice(0, REPORT_MAX_RECORDS);
  const cut = listed.found.length > REPORT_MAX_RECORDS;
  // What the figure's row already names (its store, its person) is not repeated on each record.
  const oneStore = scope.storeIds.length === 1 || (open.table === 'stores' && open.row !== '');
  const onePerson = (open.table === 'staff' || open.table === 'technicians') && open.row !== '';
  const oneThing = open.table === 'items' && open.row !== '';
  const rows: ReportRow[] = shown.map((found) => {
    const detail = [
      oneThing ? null : (found.what ?? null),
      oneStore ? null : found.store,
      onePerson ? null : found.person,
    ]
      .filter((part): part is string => part !== null && part !== '')
      .join(' · ');
    return {
      key: found.key,
      label: found.label,
      ...(found.term === undefined ? {} : { term: found.term }),
      ...(detail === '' ? {} : { detail }),
      values: [found.at, ...found.values],
      before: [null, ...found.values.map(() => null)],
    };
  });
  return {
    table: {
      id: 'records',
      columns: [
        { id: 'record', unit: 'text', compares: false },
        { id: 'when', unit: 'time', compares: false },
        ...listed.figures,
      ],
      rows,
      // Added up, the records give back the figure opened; a list cut short gives no total.
      total:
        cut || rows.length < 2 || listed.figures.length === 0
          ? null
          : {
              key: '',
              label: 'Total',
              term: 'total',
              values: [
                null,
                ...listed.figures.map((_, i) => sumOf(shown.map((f) => f.values[i] ?? null))),
              ],
              before: [null, ...listed.figures.map(() => null)],
            },
      snapshot: false,
    },
    cut,
  };
}
