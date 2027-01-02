// Laporan › a figure's records: what one cell of a report counts, newest first, read as the person
// in the stores where they hold the column's permission, exactly as the report counted it. The
// figures that open are listed in `REPORT_DRILLS`; a row's cell lists what that row counts, the
// total's lists every row's.
import {
  REPORT_MAX_RECORDS,
  STORE_UTC_OFFSET_MS,
  drillable,
  type ReportColumn,
  type ReportReq,
  type ReportRow,
  type ReportTable,
  type ReportTerm,
} from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION, ITEM_RECORD_KIND, isStockLine } from '@bolusi/modules/inventory';
import {
  BANK_FEE_KIND,
  MONEY_PERMISSION,
  PROFIT_ACCOUNTS,
  PROFIT_LINES,
  wornDown,
  type ProfitLine,
} from '@bolusi/modules/money';
import {
  BILL_RECORD_KIND,
  PURCHASING_PERMISSION,
  SUPPLIER_RECORD_KIND,
} from '@bolusi/modules/purchasing';
import { REPAIR_DOCUMENT_KIND, REPAIR_PERMISSION, keptCustomerSql } from '@bolusi/modules/repair';
import {
  SALES_DOCUMENT_KIND,
  SALES_PERMISSION,
  counterOrderLines,
  type CartEmptiedPayload,
} from '@bolusi/modules/sales';
import { sql, type SelectQueryBuilder } from 'kysely';

import { MOVED_MONEY, standingBills, type StandingBill } from '../ai/catalog.js';
import {
  equipmentOf,
  partFlows,
  storeProfits,
  type PartFlow,
  type ProfitPart,
} from '../ai/profit.js';
import { SEES_DRAWER } from '../auth/permissions.js';
import { ApiError } from '../errors.js';
import { groupBy } from '../group-by.js';
import { cashflowRecords } from './cashflow-records.js';
import { NO_CATEGORY, profitStores, seesPay } from './profit.js';
import { sharedLines } from './ledger.js';
import type { Owing } from './owing.js';
import { AGES, INCOME_LINES, ageOf, customersInDebt } from './reports.js';
import { chargedShares, discountShares } from './sales.js';
import { REPAIR_INCOME_ACCOUNTS } from './repairs.js';
import { returnRecords } from './returns.js';
import { lineTakenAt, payIn, takenAt, takenIn, type Stretch } from './months.js';
import { suppliesBought, suppliesFromStock } from './supplies.js';
import { neverPaid, rangUpBy, takenOffSql } from './counter-orders.js';
import { NOT_PRICE_DROPS, saleCancelledFor, saleReturnedFor } from './staff.js';
import { creditMoves, type CreditPaid } from './store-credit.js';
import {
  METHODS,
  METHOD_COLUMN,
  PAID_BY,
  cashEntries,
  cashRead,
  cashSign,
  type CashColumn,
} from './store-cash.js';
import { flowColumn, flowRange, itemNames } from './stock.js';
import { monthWords } from '../words.js';
import { DAY_MS, sumOf, type Period, type ReportScope } from './tables.js';
import { shiftDifferences } from './drawer-shifts.js';

type Open = NonNullable<ReportReq['open']>;

/** One record behind a figure. */
export interface Found {
  readonly key: string;
  /** Null for what has no moment of its own (`sinceClose`, `pay`). */
  readonly at: number | null;
  /** Its number or name ("K-0123", a part), or, with none, what it is (`term`). A claim has both: why it came back. */
  readonly label: string;
  readonly term?: ReportTerm;
  /** Where and who, already worded from the stores' and people's own names; `BY_BOLUSI` for itself. */
  readonly store: string;
  readonly person: string | null;
  readonly what?: string | null;
  /** How many days past its day it was; nothing where it was not. */
  readonly lateDays?: number;
  /** One per figure column of the list. */
  readonly values: readonly (number | null)[];
  /** The record it opens, and the store that keeps it; absent for what has no page. */
  readonly opens?:
    { readonly kind: string; readonly id: string; readonly storeId: string } | null | undefined;
}

export interface Listed {
  readonly figures: readonly ReportColumn[];
  readonly found: readonly Found[];
}

/** Which records a cell of Laba rugi lists, and what they must come to while months are closed. */
export interface ProfitBooks {
  readonly stretches: readonly Stretch[];
  /** The figure opened; absent where the records are counted as they are now. */
  readonly comesTo?: number;
}

/** The person of a record Bolusi made itself: no name of anyone is empty. */
const BY_BOLUSI = '';
/** Who made a record, by the `users` row joined as `u`. */
export const personName = sql<
  string | null
>`CASE WHEN u.is_system THEN ${BY_BOLUSI} ELSE u.name END`;

const NONE = 'none';
/** One more than shown, to know the list was cut. */
export const LIMIT = REPORT_MAX_RECORDS + 1;

function inPeriod<DB, TB extends keyof DB, O>(
  query: SelectQueryBuilder<DB, TB, O>,
  column: string,
  period: Pick<Period, 'fromMs' | 'beforeMs'>,
): SelectQueryBuilder<DB, TB, O> {
  return query
    .where(sql.ref(column), '>=', String(period.fromMs))
    .where(sql.ref(column), '<', String(period.beforeMs));
}

export const rupiah = (id: ReportColumn['id']): ReportColumn => ({
  id,
  unit: 'rupiah',
  compares: false,
});
export const count = (id: ReportColumn['id']): ReportColumn => ({
  id,
  unit: 'count',
  compares: false,
});

/** The document a Kas record is for: a servisan, a sale, a customer's Titipan. */
export const documentOf = (row: {
  readonly storeId: string | null;
  readonly documentKind: string | null;
  readonly documentId: string | null;
}): Found['opens'] =>
  row.documentKind === null || row.documentId === null || row.storeId === null
    ? null
    : { kind: row.documentKind, id: row.documentId, storeId: row.storeId };

const ticketOf = (id: string, storeId: string) => ({ kind: REPAIR_DOCUMENT_KIND, id, storeId });
const saleOf = (id: string, storeId: string) => ({ kind: SALES_DOCUMENT_KIND, id, storeId });

/** The stores of the report where the person holds `permission`. */
async function readableIds(scope: ReportScope, permission: string): Promise<string[]> {
  const set = await scope.readable(permission);
  return scope.storeIds.filter((id) => set.has(id));
}

/** The same, refused when none. */
async function storesWith(scope: ReportScope, permission: string): Promise<string[]> {
  const ids = await readableIds(scope, permission);
  if (ids.length === 0) throw new ApiError('PERMISSION_DENIED');
  return ids;
}

/** Money customers paid: a store's, a method's, or all; or only `paidBack`, lowering what is owed. */
async function payments(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  paidBack?: readonly CreditPaid[],
): Promise<Listed> {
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
      'e.documentKind',
      'e.documentId',
      personName.as('person'),
    ])
    .where('e.storeId', 'in', ids)
    .where('e.kind', '=', 'payment_received')
    .where(MOVED_MONEY)
    .where('e.voidedAt', 'is', null);
  query = inPeriod(query, 'e.created_at', scope.now);
  if (open.table === 'stores' && open.row !== '') query = query.where('e.storeId', '=', open.row);
  if (open.table === 'methodStores' && open.row !== '') {
    query = query.where('e.storeId', '=', open.row);
  }
  const method =
    open.table === 'methods' && open.row !== ''
      ? open.row
      : METHODS.find((one) => METHOD_COLUMN[one] === open.column);
  if (method !== undefined) query = query.where(PAID_BY, '=', method);
  if (paidBack !== undefined) {
    if (paidBack.length === 0) return { figures: [rupiah(open.column)], found: [] };
    // Newest first already, as listed below.
    const listed = paidBack.slice(0, LIMIT).map((one) => one.id);
    query = query.where('e.id', 'in', listed);
  }
  const rows = await query.orderBy('e.createdAt', 'desc').orderBy('e.id').limit(LIMIT).execute();
  return {
    figures: [rupiah(open.column)],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.documentLabel ?? '',
      ...(row.documentLabel === null ? { term: 'record.payment' as const } : {}),
      opens: documentOf(row),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      values: [Number(row.amount) * (paidBack === undefined ? 1 : -1)],
    })),
  };
}

/** A store's cash paid in, banked or handed to the owner (store-cash.ts). */
async function cashMoves(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  column: CashColumn,
): Promise<Listed> {
  const read = await cashRead(db, scope);
  if (read === null) throw new ApiError('PERMISSION_DENIED');
  let query = db
    .selectFrom('moneyEntries as e')
    .leftJoin('users as u', 'u.id', 'e.createdBy')
    .select([
      'e.id',
      'e.storeId',
      'e.createdAt as at',
      'e.amount',
      'e.documentLabel',
      'e.documentKind',
      'e.documentId',
      'e.reason',
      personName.as('person'),
    ])
    .where(cashEntries(read, column));
  query = inPeriod(query, 'e.created_at', scope.now);
  if (open.row !== '') query = query.where('e.storeId', '=', open.row);
  const rows = await query.orderBy('e.createdAt', 'desc').orderBy('e.id').limit(LIMIT).execute();
  const term = (
    {
      cashIn: 'record.payment',
      cashBanked: 'record.banked',
      cashToOwner: 'record.toOwner',
      cashUnconfirmed: 'record.toOwner',
    } as const
  )[column];
  return {
    figures: [rupiah(column)],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.documentLabel ?? '',
      ...(row.documentLabel === null ? { term } : {}),
      opens: documentOf(row),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      what: row.reason,
      values: [Number(row.amount) * cashSign(column)],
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
  // Kontrol staf counts servisan taken back, not those nobody could repair (staff.ts).
  if (open.table === 'staff') query = query.where('t.unrepairableReason', 'is', null);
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
      opens: ticketOf(row.id, row.storeId),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      what: `${row.deviceBrand} ${row.deviceModel}`.trim(),
      values: [],
    })),
  };
}

/** Kas counts an owner settled short or over: a store's, or those of one person's shifts. */
async function cashCounts(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const found = (await shiftDifferences(db, await storesWith(scope, SEES_DRAWER), scope.now))
    .filter(
      (one) => open.row === '' || open.row === (open.table === 'stores' ? one.storeId : one.userId),
    )
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))
    .slice(0, LIMIT);
  const names = new Map(
    found.length === 0
      ? []
      : (
          await db
            .selectFrom('users')
            .select(['id', 'name'])
            .where('id', 'in', [...new Set(found.map((one) => one.userId))])
            .execute()
        ).map((row) => [row.id, row.name] as const),
  );
  return {
    figures: [rupiah('cashDifference')],
    found: found.map((one) => ({
      key: `${one.id}:${one.userId}`,
      at: one.at,
      label: '',
      term: 'record.cashCount',
      store: scope.stores.get(one.storeId) ?? '',
      person: names.get(one.userId) ?? null,
      values: [one.amount],
    })),
  };
}

/** Kas records one person made: bills reduced, or records voided in the days. */
async function kasBy(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  which: 'reduced' | 'voided',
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
      'e.documentKind',
      'e.documentId',
      personName.as('person'),
    ])
    .where('e.storeId', 'in', ids);
  query = inPeriod(query, atColumn, scope.now);
  query =
    which === 'reduced'
      ? query
          .where('e.kind', '=', 'charge_reduced')
          .where((eb) =>
            eb.or([eb('e.account', 'is', null), eb('e.account', 'not in', NOT_PRICE_DROPS)]),
          )
          .where('e.voidedAt', 'is', null)
      : query;
  if (open.row !== '') query = query.where('e.createdBy', '=', open.row);
  const rows = await query
    .orderBy(sql.ref(atColumn), 'desc')
    .orderBy('e.id')
    .limit(LIMIT)
    .execute();
  return {
    figures: [rupiah(which === 'reduced' ? 'discounts' : 'amount')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.documentLabel ?? '',
      ...(row.documentLabel === null ? { term: 'record.kas' as const } : {}),
      opens: documentOf(row),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      values: [Number(row.amount)],
    })),
  };
}

/** Price drops one person gave: bills reduced after they were charged, and discounts on their sales. */
async function discounts(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const kas = await readableIds(scope, MONEY_PERMISSION.read);
  const ids = await readableIds(scope, SALES_PERMISSION.read);
  if (kas.length + ids.length === 0) throw new ApiError('PERMISSION_DENIED');
  const reduced = kas.length === 0 ? [] : (await kasBy(db, scope, open, 'reduced')).found;
  const sold = ids.length === 0 ? [] : (await salesBy(db, ids, scope, open, 'discounts')).found;
  return {
    figures: [rupiah('discounts')],
    found: [...reduced, ...sold]
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || (a.key < b.key ? -1 : 1))
      .slice(0, LIMIT),
  };
}

/** One person's sales discounted, cancelled or brought back, with what each came to. */
async function salesBy(
  db: TenantDb,
  ids: readonly string[],
  scope: ReportScope,
  open: Open,
  which: 'discounts' | 'salesCancelled' | 'salesReturned',
): Promise<Listed> {
  const person =
    which === 'discounts'
      ? rangUpBy
      : which === 'salesCancelled'
        ? saleCancelledFor
        : saleReturnedFor;
  const atColumn = { discounts: 's.sold_at', salesCancelled: 's.cancelled_at' };
  const rows =
    which === 'salesReturned'
      ? await inPeriod(
          db
            .selectFrom('salesReturns as r')
            .innerJoin('salesSales as s', 's.id', 'r.saleId')
            .leftJoin('users as u', (join) => join.on(sql<boolean>`u.id = ${person}`))
            .select([
              'r.id',
              's.id as saleId',
              's.storeId',
              's.saleNumber',
              'r.returnedAt as at',
              'r.amount',
              'r.reason',
              'u.name as person',
            ])
            .where('s.storeId', 'in', [...ids])
            .where('r.exchangeSaleId', 'is', null)
            .$if(open.row !== '', (query) => query.where(person, '=', open.row)),
          'r.returned_at',
          scope.now,
        )
          .orderBy('r.returnedAt', 'desc')
          .orderBy('r.id')
          .limit(LIMIT)
          .execute()
      : await inPeriod(
          db
            .selectFrom('salesSales as s')
            .leftJoin('users as u', (join) => join.on(sql<boolean>`u.id = ${person}`))
            .select([
              's.id',
              's.id as saleId',
              's.storeId',
              's.saleNumber',
              sql<string>`${sql.ref(atColumn[which])}`.as('at'),
              which === 'discounts' ? 's.discount as amount' : 's.total as amount',
              which === 'discounts' ? 's.discountReason as reason' : 's.cancelReason as reason',
              'u.name as person',
            ])
            .where('s.storeId', 'in', [...ids])
            .$if(which === 'discounts', (query) =>
              query.where('s.discount', '>', '0').where('s.cancelledAt', 'is', null),
            )
            .$if(open.row !== '', (query) => query.where(person, '=', open.row)),
          atColumn[which],
          scope.now,
        )
          .orderBy(sql.ref(atColumn[which]), 'desc')
          .orderBy('s.id')
          .limit(LIMIT)
          .execute();
  return {
    figures: [rupiah('amount')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.saleNumber,
      opens: saleOf(row.saleId, row.storeId),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      what: row.reason,
      values: [Number(row.amount)],
    })),
  };
}

/**
 * Which sale lines a row of Penjualan counts, by the part's and the moment's columns: a part's, a
 * category's, a customer's, a cashier's or an hour's; null for the total, which counts every line.
 */
function saleRowOf(
  open: Open,
): ((itemColumn: string, atColumn: string) => ReturnType<typeof sql<boolean>>) | null {
  if (open.row === '') return null;
  const is = (column: string) =>
    open.row === NONE
      ? sql<boolean>`${sql.ref(column)} IS NULL`
      : sql<boolean>`${sql.ref(column)} = ${open.row}`;
  return (itemColumn, atColumn) => {
    switch (open.table) {
      case 'items':
        return is(itemColumn);
      case 'customers':
        return open.row === NONE
          ? is('s.customer_id')
          : sql<boolean>`${keptCustomerSql('s.customer_id')} = ${open.row}`;
      case 'cashiers':
        return is('s.sold_by');
      case 'hours':
        return sql<boolean>`to_char(to_timestamp((${sql.ref(atColumn)} + ${STORE_UTC_OFFSET_MS}) / 1000.0) AT TIME ZONE 'UTC', 'HH24') = ${open.row}`;
      default:
        return is('i.category_id');
    }
  };
}

/** Sale lines a row of Penjualan counts, or all, with pieces and money taken. */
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
      's.total',
      'u.name as person',
    ])
    .where('s.storeId', 'in', ids)
    .where('s.cancelledAt', 'is', null);
  query = inPeriod(query, 's.sold_at', scope.now);
  const row = saleRowOf(open);
  if (row !== null) query = query.where(row('l.item_id', 's.sold_at'));
  const rows = await query
    .orderBy('s.soldAt', 'desc')
    .orderBy('l.saleId')
    .orderBy('l.position')
    .limit(LIMIT)
    .execute();
  // Each line at what it was charged, the sale's discount shared over all its lines, as the report
  // counts it.
  const saleIds = [...new Set(rows.map((row) => row.saleId))];
  const linesOfSales =
    saleIds.length === 0
      ? []
      : await db
          .selectFrom('salesSaleLines')
          .select(['saleId', 'position', 'qty', 'unitPrice'])
          .where('saleId', 'in', saleIds)
          .orderBy('saleId')
          .orderBy('position')
          .execute();
  const chargedOf = new Map<string, number>();
  for (const [saleId, lines] of groupBy(linesOfSales, (line) => line.saleId)) {
    const total = Number(rows.find((row) => row.saleId === saleId)!.total);
    chargedShares(
      total,
      lines.map((line) => line.qty * Number(line.unitPrice)),
    ).forEach((share, index) =>
      chargedOf.set(`${saleId}:${String(lines[index]!.position)}`, share),
    );
  }
  // Pieces brought back in the period ("Retur barang"), as Penjualan takes them off.
  let backQuery = db
    .selectFrom('salesReturnLines as rl')
    .innerJoin('salesReturns as r', 'r.id', 'rl.returnId')
    .innerJoin('salesSaleLines as l', (join) =>
      join.onRef('l.saleId', '=', 'rl.saleId').onRef('l.itemId', '=', 'rl.itemId'),
    )
    .innerJoin('salesSales as s', 's.id', 'rl.saleId')
    .leftJoin('inventoryItems as i', 'i.id', 'rl.itemId')
    .leftJoin('users as u', 'u.id', 'r.returnedBy')
    .select([
      'r.id',
      'r.saleId',
      'r.amount',
      'r.returnedAt as at',
      's.storeId',
      's.saleNumber',
      'rl.itemId',
      'rl.qty',
      'l.name',
      'l.unitPrice',
      'u.name as person',
    ])
    .where('s.storeId', 'in', ids)
    .where('s.cancelledAt', 'is', null);
  backQuery = inPeriod(backQuery, 'r.returned_at', scope.now);
  if (row !== null) backQuery = backQuery.where(row('rl.item_id', 'r.returned_at'));
  const back = await backQuery.orderBy('r.id').orderBy('rl.itemId').limit(LIMIT).execute();
  // A return's amount is shared over all its lines, as the report shares it.
  const returnIds = [...new Set(back.map((row) => row.id))];
  const allLines =
    returnIds.length === 0
      ? []
      : await db
          .selectFrom('salesReturnLines as rl')
          .innerJoin('salesSaleLines as l', (join) =>
            join.onRef('l.saleId', '=', 'rl.saleId').onRef('l.itemId', '=', 'rl.itemId'),
          )
          .select(['rl.returnId', 'rl.itemId', 'rl.qty', 'l.unitPrice'])
          .where('rl.returnId', 'in', returnIds)
          .orderBy('rl.returnId')
          .orderBy('rl.itemId')
          .execute();
  const shareOf = new Map<string, number>();
  const byReturn = new Map<string, typeof allLines>();
  for (const line of allLines)
    byReturn.set(line.returnId, [...(byReturn.get(line.returnId) ?? []), line]);
  for (const one of back) {
    if (shareOf.has(`${one.id}:${one.itemId}`)) continue;
    const lines = byReturn.get(one.id) ?? [];
    const shares = discountShares(
      Number(one.amount),
      lines.map((line) => line.qty * Number(line.unitPrice)),
    );
    lines.forEach((line, index) => shareOf.set(`${one.id}:${line.itemId}`, shares[index]!));
  }
  const found = [
    ...rows.map((row) => ({
      key: `${row.saleId}:${String(row.position)}`,
      at: Number(row.at),
      label: row.saleNumber,
      opens: saleOf(row.saleId, row.storeId),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      what: row.name,
      values: [Number(row.qty), chargedOf.get(`${row.saleId}:${String(row.position)}`) ?? 0],
    })),
    ...back.map((row) => ({
      key: `${row.id}:${row.itemId}`,
      at: Number(row.at),
      label: row.saleNumber,
      opens: saleOf(row.saleId, row.storeId),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      what: row.name,
      values: [-Number(row.qty), -(shareOf.get(`${row.id}:${row.itemId}`) ?? 0)],
    })),
  ].sort((a, b) => b.at - a.at);
  return { figures: [count('sold'), rupiah('income')], found: found.slice(0, LIMIT) };
}

/** How many of an emptied cart's items its record names; the rest are counted. */
const CART_ITEMS_NAMED = 5;

/** "2 × Charger, 1 × Softcase, +3": what a cart held. */
function itemsNamed(lines: readonly { readonly qty: number; readonly name: string }[]): string {
  const items = lines.map((line) => `${String(line.qty)}\u00a0×\u00a0${line.name}`);
  const more = items.length - CART_ITEMS_NAMED;
  return [...items.slice(0, CART_ITEMS_NAMED), ...(more > 0 ? [`+${String(more)}`] : [])].join(
    ', ',
  );
}

/** Carts emptied before they were paid: what each held and came to. */
async function emptiedCarts(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, SALES_PERMISSION.read);
  let query = db
    .selectFrom('salesEmptiedCarts as c')
    .leftJoin('users as u', 'u.id', 'c.emptiedBy')
    .select(['c.id', 'c.storeId', 'c.emptiedAt', 'c.lines', 'c.total', 'u.name as person'])
    .where('c.storeId', 'in', ids);
  query = inPeriod(query, 'c.emptiedAt', scope.now);
  if (open.row !== '') query = query.where('c.emptiedBy', '=', open.row);
  const rows = await query.orderBy('c.emptiedAt', 'desc').orderBy('c.id').limit(LIMIT).execute();
  return {
    figures: [rupiah('amount')],
    found: rows.map((row) => {
      return {
        key: row.id,
        at: Number(row.emptiedAt),
        label: itemsNamed(JSON.parse(row.lines) as CartEmptiedPayload['lines']),
        store: scope.stores.get(row.storeId) ?? '',
        person: row.person,
        values: [row.total === null ? null : Number(row.total)],
      };
    }),
  };
}

/** Orders sent to the cashier that nobody paid: what each held and came to, and who had opened it. */
async function unpaidOrders(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, SALES_PERMISSION.read);
  let query = db
    .selectFrom('salesCounterOrders as o')
    .leftJoin('users as u', 'u.id', 'o.sentBy')
    .leftJoin('users as k', 'k.id', 'o.takenBy')
    .select(['o.id', 'o.storeId', 'o.sentAt', 'o.lines', 'o.total'])
    .select(['u.name as person', 'k.name as cashier'])
    .where('o.storeId', 'in', ids)
    .where(neverPaid(scope.nowMs));
  query = inPeriod(query, 'o.sentAt', scope.now);
  if (open.row !== '') query = query.where('o.sentBy', '=', open.row);
  const rows = await query.orderBy('o.sentAt', 'desc').orderBy('o.id').limit(LIMIT).execute();
  return {
    figures: [rupiah('amount')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.sentAt),
      label: itemsNamed(counterOrderLines(row.lines)),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      ...(row.cashier === null ? {} : { term: 'order.openedBy' as const, what: row.cashier }),
      values: [Number(row.total)],
    })),
  };
}

/** Sales made from an order that hold less than it did: what the cashier took off, and whose it was. */
async function takenOffOrders(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, SALES_PERMISSION.read);
  let query = db
    .selectFrom('salesSales as s')
    .innerJoin('salesCounterOrders as o', 'o.id', 's.orderId')
    .leftJoin('users as u', (join) => join.on(sql<boolean>`u.id = ${rangUpBy}`))
    .leftJoin('users as k', 'k.id', 'o.sentBy')
    .select(['s.id', 's.storeId', 's.saleNumber', 's.soldAt', takenOffSql.as('takenOff')])
    .select(['u.name as person', 'k.name as sender'])
    .where('s.storeId', 'in', ids)
    .where('s.cancelledAt', 'is', null)
    .where(takenOffSql, 'is not', null);
  query = inPeriod(query, 's.soldAt', scope.now);
  if (open.row !== '') query = query.where(rangUpBy, '=', open.row);
  const rows = await query.orderBy('s.soldAt', 'desc').orderBy('s.id').limit(LIMIT).execute();
  return {
    figures: [count('item')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.soldAt),
      label: row.saleNumber,
      opens: saleOf(row.id, row.storeId),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      ...(row.sender === null ? {} : { term: 'order.sentBy' as const }),
      what: [row.sender, itemsNamed(row.takenOff ?? [])]
        .filter((part) => part !== null)
        .join(' · '),
      values: [(row.takenOff ?? []).reduce((sum, { qty }) => sum + qty, 0)],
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
    .select(['m.id', 'm.storeId', 'm.itemId', 'm.at', 'm.qty', 'i.name', 'u.name as person'])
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
      opens: { kind: ITEM_RECORD_KIND, id: row.itemId, storeId: row.storeId },
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      values: [Math.abs(Number(row.qty))],
    })),
  };
}

const STOCK_TERMS = {
  counted: 'record.count',
  repriced: 'record.repriced',
  lost: 'record.lost',
  found: 'record.found',
  credit: 'record.credit',
} as const satisfies Partial<Record<ProfitPart['kind'], ReportTerm>>;

/** What Stok counts as lost or found: each count, lost or found Kiriman part and supplier credit. */
async function stockLosses(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = (await storesWith(scope, INVENTORY_PERMISSION.readCost)).filter(
    (id) => open.row === '' || id === open.row,
  );
  const parts: ProfitPart[] = [];
  await storeProfits(db, ids, scope.now, {
    sink: (part) => {
      if (part.line === 'stock' && part.amount !== 0) parts.push(part);
    },
  });
  const shown = parts.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).slice(0, LIMIT);
  const itemIds = [...new Set(shown.flatMap((part) => part.itemId ?? []))];
  const creditIds = shown.filter((part) => part.kind === 'credit').map((part) => part.id);
  const items =
    itemIds.length === 0
      ? []
      : await db
          .selectFrom('inventoryItems')
          .select(['id', 'name'])
          .where('id', 'in', itemIds)
          .execute();
  const returns =
    creditIds.length === 0
      ? []
      : await db
          .selectFrom('purchasingReturnSettlements as s')
          .innerJoin('purchasingReturns as r', 'r.id', 's.returnId')
          .select(['s.id', 'r.returnNumber'])
          .where('s.id', 'in', creditIds)
          .execute();
  const names = new Map(items.map((item) => [item.id, item.name] as const));
  const numbers = new Map(returns.map((one) => [one.id, one.returnNumber] as const));
  return {
    figures: [rupiah('stockLoss')],
    found: shown.map((part) => ({
      // A settlement or count covers several parts: each part is its own record.
      key: [part.id, part.itemId ?? '', part.line, part.kind].join(':'),
      at: part.at,
      label: '',
      term: STOCK_TERMS[part.kind as keyof typeof STOCK_TERMS],
      store: scope.stores.get(part.storeId) ?? '',
      person: null,
      what:
        part.itemId === null ? (numbers.get(part.id) ?? null) : (names.get(part.itemId) ?? null),
      values: [part.amount],
    })),
  };
}

/** What a change to the stock was, as Barang's own history names it (inventory labels.ts). */
function changeTerm(change: PartFlow['changes'][number]): ReportTerm {
  const { kind, useKind, place } = change.movement;
  switch (kind) {
    case 'counted':
      return 'record.count';
    case 'taken':
      return 'record.used';
    case 'put_back':
      return 'record.putBack';
    case 'moved':
      return place === 'rusak' ? 'record.toRusak' : 'record.fromRusak';
    case 'reversed':
      return 'record.receiptVoided';
    case 'sold':
      if (useKind === 'warranty') return 'record.warranty';
      return change.pieces > 0 ? 'record.unsold' : 'record.sold';
    case 'received':
      switch (useKind) {
        case 'transfer_arrival':
          return 'record.transferIn';
        case 'transfer_cancel':
        case 'transfer_settlement':
          return 'record.transferBack';
        case 'return_replacement':
        case 'return_refused':
        case 'return_cancelled':
          return 'record.returnBack';
        default:
          return 'record.received';
      }
    case 'sent':
      if (useKind === 'supplier_return') return 'record.supplierReturn';
      return useKind === 'consignment_return' ? 'record.consignmentOut' : 'record.transferOut';
  }
}

/** What Kartu stok counts as in, out or corrected: each change, of one part, one store or all. */
async function stockChanges(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  column: 'cameIn' | 'wentOut' | 'recounted',
): Promise<Listed> {
  const ids = await storesWith(scope, INVENTORY_PERMISSION.read);
  const byItem = scope.storeIds.length === 1;
  const changes = (await partFlows(db, ids, flowRange(scope)))
    .filter((flow) => open.row === '' || open.row === (byItem ? flow.itemId : flow.storeId))
    .flatMap((flow) =>
      flow.changes
        .filter((change) => flowColumn(change) === column)
        .map((change) => ({ flow, change, movement: change.movement })),
    )
    .sort((a, b) => b.movement.at - a.movement.at || (a.movement.id < b.movement.id ? -1 : 1))
    .slice(0, LIMIT);
  const names = await itemNames(db, [...new Set(changes.map(({ flow }) => flow.itemId))]);
  const people =
    changes.length === 0
      ? []
      : await db
          .selectFrom('inventoryMovements as m')
          .innerJoin('users as u', 'u.id', 'm.userId')
          .select(['m.id', 'u.name'])
          .where(
            'm.id',
            'in',
            changes.map(({ movement }) => movement.id),
          )
          .execute();
  const personOf = new Map(people.map((row) => [row.id, row.name] as const));
  // One part's list names it in its title; any other names it on each record.
  const onePart = byItem && open.row !== '';
  return {
    figures: [count(column)],
    found: changes.map(({ flow, change, movement }) => ({
      key: movement.id,
      at: movement.at,
      label: '',
      term: changeTerm(change),
      store: scope.stores.get(flow.storeId) ?? '',
      person: personOf.get(movement.id) ?? null,
      what: [onePart ? '' : (names.get(flow.itemId) ?? ''), movement.label ?? '']
        .filter((part) => part !== '')
        .join(' · '),
      values: [column === 'wentOut' ? -change.pieces : change.pieces],
    })),
  };
}

/** A payout's kind by what it held: "Gaji", "Gaji dan komisi", "Bonus". */
function payoutTerm(held: { salary: number; commission: number; bonus: number }): ReportTerm {
  if (held.commission !== 0 && held.bonus !== 0) return 'record.salaryCommissionBonus';
  if (held.salary === 0 && held.commission !== 0) return 'record.commission';
  if (held.salary === 0 && held.bonus !== 0) return 'record.bonus';
  if (held.commission !== 0) return 'record.salaryCommission';
  return held.bonus !== 0 ? 'record.salaryBonus' : 'record.salary';
}

/** Whom each pay record paid and what for, by the money record's id, which is the pay record's too. */
async function paidTo(
  db: TenantDb,
  entryIds: readonly string[],
): Promise<ReadonlyMap<string, { readonly person: string | null; readonly term: ReportTerm }>> {
  if (entryIds.length === 0) return new Map();
  const ids = [...entryIds];
  const payouts = await db
    .selectFrom('payPayouts as p')
    .leftJoin('users as u', 'u.id', 'p.userId')
    .select(['p.id', 'p.salary', 'p.commission', 'p.bonus', 'u.name as person'])
    .where('p.id', 'in', ids)
    .execute();
  const extras = await db
    .selectFrom('payExtras as x')
    .leftJoin('users as u', 'u.id', 'x.userId')
    .select(['x.id', 'x.kind', 'u.name as person'])
    .where('x.id', 'in', ids)
    .execute();
  const repayments = await db
    .selectFrom('payRepayments as r')
    .leftJoin('users as u', 'u.id', 'r.userId')
    .select(['r.id', 'u.name as person'])
    .where('r.id', 'in', ids)
    // One written off is a store cost, no pay.
    .where('r.via', '=', 'salary')
    .execute();
  return new Map([
    ...payouts.map(({ id, person, ...held }) => {
      const term = payoutTerm({
        salary: Number(held.salary),
        commission: Number(held.commission),
        bonus: Number(held.bonus),
      });
      return [id, { person, term }] as const;
    }),
    ...extras.map(({ id, person, kind }) => {
      const term: ReportTerm = kind === 'thr' ? 'record.thr' : 'record.bonus';
      return [id, { person, term }] as const;
    }),
    ...repayments.map(({ id, person }) => [id, { person, term: 'record.payKasbon' }] as const),
  ]);
}

/** Equipment as it wore down over the days, by what of it the server had taken in the stretch. */
async function wornIn(
  db: TenantDb,
  ids: readonly string[],
  stretch: Stretch,
): Promise<
  {
    readonly id: string;
    readonly storeId: string;
    readonly name: string;
    readonly amount: number;
  }[]
> {
  if (stretch.after === undefined && stretch.upTo === undefined) {
    return (await equipmentOf(db, ids, stretch.beforeMs)).map((equipment) => ({
      ...equipment,
      amount: wornDown(equipment, stretch.fromMs) - wornDown(equipment, stretch.beforeMs),
    }));
  }
  const rows = await db
    .selectFrom('moneyOwnerEntries as e')
    .select([
      'e.id',
      'e.storeId',
      'e.name',
      'e.amount',
      'e.lifeMonths',
      'e.createdAt',
      'e.voidedBy',
      sql<string | null>`(SELECT MIN(o.received_at) FROM operations o
        WHERE o.entity_id = e.id AND o.type NOT LIKE '%voided')`.as('taken'),
      sql<string | null>`(SELECT MIN(o.received_at) FROM operations o
        WHERE o.entity_id = e.id AND o.type LIKE '%voided')`.as('undone'),
    ])
    .where('e.storeId', 'in', [...ids])
    .where('e.kind', '=', 'equipment_bought')
    .where('e.createdAt', '<', String(stretch.beforeMs))
    .execute();
  return rows.map((row) => {
    const equipment = {
      amount: Number(row.amount),
      lifeMonths: Number(row.lifeMonths ?? 1),
      at: Number(row.createdAt),
    };
    // Whether it stood once the server had taken everything up to `moment`.
    const stood = (moment: number) =>
      Number(row.taken ?? 0) <= moment &&
      (row.voidedBy === null || Number(row.undone ?? 0) > moment)
        ? 1
        : 0;
    const standing =
      stood(stretch.upTo ?? Infinity) - (stretch.after === undefined ? 0 : stood(stretch.after));
    return {
      id: row.id,
      storeId: row.storeId,
      name: row.name ?? '',
      amount:
        standing * (wornDown(equipment, stretch.fromMs) - wornDown(equipment, stretch.beforeMs)),
    };
  });
}

/**
 * What one line of Laba rugi counts, or every line's for the total, as the report counts it. A
 * closed month lists what it closed with, and Koreksi bulan lalu what came after (`ProfitBooks`);
 * what a late price or count moved in records already there is one line of its own, so the list
 * always comes to the figure.
 */
async function profitLines(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  { stretches, comesTo }: ProfitBooks,
): Promise<Listed> {
  const known = [...PROFIT_LINES, 'correction', ''] as readonly string[];
  if (open.table === 'profit' && !known.includes(open.row)) {
    throw new ApiError('VALIDATION_FAILED');
  }
  const { ids } = await profitStores(scope);
  if (ids.length === 0) throw new ApiError('PERMISSION_DENIED');
  if (open.row === 'correction' && comesTo === undefined)
    return { figures: [rupiah('amount')], found: [] };
  const found: (Found & { readonly at: number })[] = [];
  for (const stretch of stretches) {
    const records = await profitRecords(db, scope, open, stretch, comesTo !== undefined);
    // One record may be in both: counted in its month, then cancelled after it closed.
    const late = stretch.after === undefined ? '' : 'late:';
    found.push(...records.map((one) => ({ ...one, key: `${late}${one.key}` })));
  }
  found.sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : 1));
  const missing =
    comesTo === undefined ? 0 : comesTo - found.reduce((sum, one) => sum + (one.values[0] ?? 0), 0);
  const rest: Found[] =
    missing === 0
      ? []
      : [
          {
            key: 'sinceClose',
            at: null,
            label: '',
            term: 'record.sinceClose',
            store: '',
            person: null,
            values: [missing],
          },
        ];
  // Someone who does not see pay reads it inside Biaya toko: the list says it is there, not how much.
  const holdsPay = open.row === '' || open.row === (open.table === 'costs' ? NO_CATEGORY : 'costs');
  if (holdsPay && !(await seesPay(scope))) {
    const paid = await Promise.all(stretches.map((stretch) => payIn(db, ids, stretch)));
    if (paid.some((amount) => amount !== 0)) {
      rest.push({
        key: 'pay',
        at: null,
        label: '',
        term: 'record.pay',
        store: '',
        person: null,
        values: [null],
      });
    }
  }
  // First, so a list cut short still says it.
  return { figures: [rupiah('amount')], found: [...rest, ...found].slice(0, LIMIT) };
}

/** Lines of Laba rugi ('' every one) as Perbandingan toko counts them: one store's, or every store's. */
async function storeProfit(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  lines: readonly string[],
): Promise<Listed> {
  const at =
    open.row === ''
      ? scope
      : { ...scope, storeIds: scope.storeIds.filter((id) => id === open.row) };
  const listed: Listed[] = [];
  for (const row of lines) {
    listed.push(
      await profitLines(
        db,
        at,
        { table: 'profit', column: 'amount', row },
        { stretches: [scope.now] },
      ),
    );
  }
  const found = listed.flatMap((one) => one.found);
  return {
    figures: [rupiah(open.column)],
    found:
      listed.length === 1
        ? found
        : found.sort((a, b) => (b.at ?? Infinity) - (a.at ?? Infinity)).slice(0, LIMIT),
  };
}

/** The records of Laba rugi's line (or of every one) in one stretch; `all` leaves none out. */
async function profitRecords(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  stretch: Stretch,
  all: boolean,
): Promise<(Found & { readonly at: number })[]> {
  const limit = all ? Number.MAX_SAFE_INTEGER : LIMIT;
  const late = stretch.after !== undefined || stretch.upTo !== undefined;
  const { ids, combined } = await profitStores(scope);
  // Someone who does not see pay reads it inside Biaya toko, and no payout on its own.
  const pay = await seesPay(scope);
  if (!pay && open.row === 'salaries') throw new ApiError('PERMISSION_DENIED');
  // Biaya toko's categories are its records alone, one category's or all.
  const category = open.table === 'costs' && open.row !== '' ? open.row : null;
  const asked = (line: ProfitLine) =>
    open.table === 'costs'
      ? line === 'costs'
      : (open.row === '' || open.row === 'correction' || open.row === line) &&
        (pay || line !== 'salaries');
  const accounts = [...PROFIT_ACCOUNTS].filter(([, line]) => asked(line)).map(([id]) => id);

  // The ledger's lines, one per Kas record, netted over the days (a void reverses in its month).
  const ledger =
    accounts.length === 0
      ? []
      : await inPeriod(
          db
            .selectFrom(sharedLines().as('l'))
            .leftJoin('moneyEntries as e', 'e.id', 'l.entryId')
            .leftJoin('users as u', 'u.id', 'e.createdBy')
            .select([
              'l.entryId',
              'l.storeId',
              'e.documentLabel',
              'e.reason',
              'e.kind',
              personName.as('person'),
              sql<string>`MAX(l.at)`.as('at'),
              sql<string>`SUM(l.credit) - SUM(l.debit)`.as('amount'),
            ])
            .where('l.storeId', 'in', ids)
            .where('l.account', 'in', accounts)
            .where(
              category === null
                ? sql<boolean>`TRUE`
                : sql<boolean>`COALESCE(e.category, ${NO_CATEGORY}) = ${category}`,
            )
            .where(late ? takenIn(lineTakenAt, stretch) : sql<boolean>`TRUE`),
          'l.at',
          stretch,
        )
          .groupBy([
            'l.entryId',
            'l.storeId',
            'e.documentLabel',
            'e.reason',
            'e.kind',
            'u.name',
            'u.isSystem',
          ])
          .having(sql<boolean>`SUM(l.credit) - SUM(l.debit) <> 0`)
          .orderBy(sql`MAX(l.at)`, 'desc')
          .orderBy('l.entryId')
          .limit(limit)
          .execute();

  // The owners' book: interest paid on a loan, named by the loan (money books.ts), and what a bank
  // kept of a method's payments or took for a transfer, named by the method.
  const owners =
    accounts.length === 0 || (category !== null && category !== NO_CATEGORY)
      ? []
      : await inPeriod(
          db
            .selectFrom('moneyOwnerLines as l')
            .innerJoin('moneyOwnerEntries as e', 'e.id', 'l.entryId')
            .leftJoin('moneyOwnerEntries as loan', 'loan.id', 'e.loanId')
            .leftJoin('moneyAccounts as method', (join) =>
              join
                .on('e.kind', 'in', [BANK_FEE_KIND, 'bank_charged'])
                .on(sql<boolean>`e.account = 'account:' || method.id`),
            )
            .leftJoin('users as u', 'u.id', 'e.createdBy')
            .select([
              'l.entryId',
              'l.storeId',
              sql<string | null>`COALESCE(loan.name, e.name, method.name)`.as('name'),
              'e.kind',
              'e.taxMonth',
              personName.as('person'),
              sql<string>`MAX(l.at)`.as('at'),
              sql<string>`SUM(l.credit) - SUM(l.debit)`.as('amount'),
            ])
            .where('l.storeId', 'in', ids)
            .where('l.account', 'in', accounts)
            .where(late ? takenIn(lineTakenAt, stretch) : sql<boolean>`TRUE`),
          'l.at',
          stretch,
        )
          .groupBy([
            'l.entryId',
            'l.storeId',
            'e.taxMonth',
            'loan.name',
            'e.name',
            'method.name',
            'e.kind',
            'u.name',
            'u.isSystem',
          ])
          .having(sql<boolean>`SUM(l.credit) - SUM(l.debit) <> 0`)
          .orderBy(sql`MAX(l.at)`, 'desc')
          .limit(limit)
          .execute();

  // Equipment worn down over the days, each piece on its own.
  const worn = asked('depreciation')
    ? (await wornIn(db, ids, stretch)).filter(({ amount }) => amount !== 0)
    : [];

  // Stock's records at the moving average, as Laba rugi counts them.
  const parts: ProfitPart[] = [];
  if (PROFIT_LINES.some((line) => isStockLine(line) && asked(line))) {
    await storeProfits(db, ids, stretch, {
      combined,
      sink: (part) => {
        if (asked(part.line) && part.amount !== 0) parts.push(part);
      },
    });
  }
  const taken = late
    ? await takenAt(
        db,
        parts.map((part) => part.id),
      )
    : new Map<string, number>();
  const stock = parts
    .filter((part) => {
      const at = taken.get(part.id) ?? 0;
      return at > (stretch.after ?? -1) && at <= (stretch.upTo ?? Infinity);
    })
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))
    .slice(0, limit);
  const itemIds = [...new Set(stock.flatMap((part) => part.itemId ?? []))];
  const movementIds = stock.filter((part) => part.kind === 'used' || part.kind === 'sold');
  const items =
    itemIds.length === 0
      ? []
      : await db
          .selectFrom('inventoryItems')
          .select(['id', 'name'])
          .where('id', 'in', itemIds)
          .execute();
  const uses =
    movementIds.length === 0
      ? []
      : await db
          .selectFrom('inventoryMovements')
          .select(['id', 'useLabel'])
          .where(
            'id',
            'in',
            movementIds.map((part) => part.id),
          )
          .execute();
  const names = new Map(items.map((item) => [item.id, item.name] as const));
  const labels = new Map(uses.map((use) => [use.id, use.useLabel] as const));
  const stockTerm = (part: ProfitPart): ReportTerm =>
    part.kind === 'used' || part.kind === 'sold' || part.kind === 'shipped'
      ? `line.${part.line}`
      : STOCK_TERMS[part.kind as keyof typeof STOCK_TERMS];

  // The person paid, not the one who recorded it; these lines are read only with pay's own permission.
  // One wholly held back is in no book of its own, so it has no kind.
  const isPay = (kind: string | null) =>
    kind === null || kind === 'salary_paid' || kind === 'kasbon_settled';
  const paid = pay
    ? await paidTo(
        db,
        [...ledger, ...owners].filter((row) => isPay(row.kind)).map((row) => row.entryId),
      )
    : new Map<string, never>();

  return [
    ...ledger.map((row) => ({
      key: row.entryId,
      at: Number(row.at),
      label: row.documentLabel ?? '',
      ...(row.documentLabel === null ? { term: 'record.kas' as const } : {}),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      ...paid.get(row.entryId),
      what: row.reason,
      values: [Number(row.amount)],
    })),
    ...owners.map((row) => ({
      key: row.entryId,
      at: Number(row.at),
      label: row.name ?? '',
      ...(row.name === null
        ? { term: row.kind === 'tax_paid' ? ('line.tax' as const) : ('line.interest' as const) }
        : {}),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      ...paid.get(row.entryId),
      // The month a tax payment settles, which may be long before the day it was paid.
      what: row.taxMonth === null ? null : monthWords(row.taxMonth),
      values: [Number(row.amount)],
    })),
    ...worn.map(({ id, storeId, name, amount }) => ({
      key: id,
      // Worn down through the days: dated at the end of their last one, or now while they run.
      at: Math.min(stretch.beforeMs - 1, scope.nowMs),
      label: name,
      store: scope.stores.get(storeId) ?? '',
      person: null,
      what: null,
      values: [amount],
    })),
    ...stock.map((part) => {
      const label = labels.get(part.id) ?? null;
      return {
        key: [part.id, part.itemId ?? '', part.line, part.kind].join(':'),
        at: part.at,
        label: label ?? '',
        ...(label === null ? { term: stockTerm(part) } : {}),
        store: scope.stores.get(part.storeId) ?? '',
        person: null,
        what: part.itemId === null ? null : (names.get(part.itemId) ?? null),
        values: [part.amount],
      };
    }),
  ];
}

/** What a technician's servisan were charged in the days, as Servisan counts Pendapatan. */
async function repairIncome(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, MONEY_PERMISSION.read);
  let query = db
    .selectFrom('moneyLines as m')
    .innerJoin('repairTickets as t', 't.id', 'm.documentId')
    .leftJoin('users as u', 'u.id', 't.technicianId')
    .select([
      't.id',
      't.storeId',
      't.ticketNumber',
      't.deviceBrand',
      't.deviceModel',
      'u.name as person',
      sql<string>`MAX(m.at)`.as('at'),
      sql<string>`SUM(m.credit - m.debit)`.as('income'),
    ])
    .where('m.storeId', 'in', ids)
    .where('m.account', 'in', REPAIR_INCOME_ACCOUNTS);
  query = inPeriod(query, 'm.at', scope.now);
  if (open.row !== '') {
    query =
      open.row === NONE
        ? query.where('t.technicianId', 'is', null)
        : query.where('t.technicianId', '=', open.row);
  }
  const rows = await query
    .groupBy(['t.id', 't.storeId', 't.ticketNumber', 't.deviceBrand', 't.deviceModel', 'u.name'])
    .orderBy(sql`MAX(m.at)`, 'desc')
    .orderBy('t.id')
    .limit(LIMIT)
    .execute();
  return {
    figures: [rupiah('income')],
    found: rows.map((row) => ({
      key: row.id,
      at: Number(row.at),
      label: row.ticketNumber,
      opens: ticketOf(row.id, row.storeId),
      store: scope.stores.get(row.storeId) ?? '',
      person: row.person,
      what: `${row.deviceBrand} ${row.deviceModel}`.trim(),
      values: [Number(row.income)],
    })),
  };
}

/** Glue and tools one technician, or everyone, took from stock or bought with the store's cash. */
async function supplies(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  from: 'fromStock' | 'bought',
): Promise<Listed> {
  const costs = await storesWith(scope, INVENTORY_PERMISSION.readCost);
  const kas = await readableIds(scope, MONEY_PERMISSION.read);
  const tickets = await readableIds(scope, REPAIR_PERMISSION.read);
  const ids = costs.filter((id) => kas.includes(id) && tickets.includes(id));
  if (ids.length === 0) throw new ApiError('PERMISSION_DENIED');
  const read = from === 'fromStock' ? suppliesFromStock : suppliesBought;
  const shown = (await read(db, ids, scope.now))
    .filter((one) => open.row === '' || (one.technicianId ?? NONE) === open.row)
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1))
    .slice(0, LIMIT);
  const names = await itemNames(db, [...new Set(shown.flatMap((one) => one.itemId ?? []))]);
  const userIds = [...new Set(shown.flatMap((one) => one.technicianId ?? []))];
  const people = new Map(
    userIds.length === 0
      ? []
      : (
          await db.selectFrom('users').select(['id', 'name']).where('id', 'in', userIds).execute()
        ).map((row) => [row.id, row.name] as const),
  );
  return {
    figures: from === 'fromStock' ? [count('used'), rupiah(from)] : [rupiah(from)],
    found: shown.map((one) => ({
      key: one.id,
      at: one.at,
      label: one.itemId === null ? (one.reason ?? '') : (names.get(one.itemId) ?? ''),
      ...(one.itemId === null
        ? {}
        : { opens: { kind: ITEM_RECORD_KIND, id: one.itemId, storeId: one.storeId } }),
      store: scope.stores.get(one.storeId) ?? '',
      person: one.technicianId === null ? null : (people.get(one.technicianId) ?? null),
      values: from === 'fromStock' ? [one.pieces, one.cost] : [one.cost],
    })),
  };
}

/** Servisan and sales still owed at the end of the days, of an age or all, the oldest first. */
async function owed(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, MONEY_PERMISSION.read);
  const at = Math.min(scope.now.beforeMs, scope.nowMs);
  if (open.row !== '' && !AGES.some((age) => age.term === open.row)) {
    throw new ApiError('VALIDATION_FAILED');
  }
  return owedOn(
    db,
    scope,
    'unpaid',
    (await customersInDebt(db, ids, scope.now.beforeMs))
      .filter((one) => open.row === '' || ageOf(one.firstAt, at) === open.row)
      .sort((a, b) => a.firstAt - b.firstAt || (a.key < b.key ? -1 : 1)),
  );
}

/** The stores a Bayar nanti figure counts: the row's own, or all. */
async function creditStores(scope: ReportScope, open: Open): Promise<string[]> {
  const ids = await storesWith(scope, MONEY_PERMISSION.read);
  return open.row === '' ? ids : ids.filter((id) => id === open.row);
}

const creditOf = async (db: TenantDb, scope: ReportScope, open: Open) =>
  creditMoves(db, await creditStores(scope, open), scope.now);

/** What a store's customers still owe, the oldest first. */
async function creditLeft(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const owing = await customersInDebt(db, await creditStores(scope, open), scope.now.beforeMs);
  return owedOn(
    db,
    scope,
    'creditLeft',
    owing.sort((a, b) => a.firstAt - b.firstAt || (a.key < b.key ? -1 : 1)),
  );
}

/** What was newly taken unpaid in the days, the newest first, each with what was owed that day. */
async function creditNew(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const { taken } = await creditOf(db, scope, open);
  return owedOn(
    db,
    scope,
    'creditNew',
    taken.map((one) => ({ ...one, firstAt: one.since, owed: one.amount })),
  );
}

/** Servisan and sales by their numbers, each with who owes what on it, in the order given. */
async function owedOn(
  db: TenantDb,
  scope: ReportScope,
  figure: 'unpaid' | 'creditLeft' | 'creditNew',
  all: readonly Pick<Owing, 'storeId' | 'key' | 'firstAt' | 'owed'>[],
): Promise<Listed> {
  const owing = all.slice(0, LIMIT);
  const keys = owing.map((one) => one.key);
  const papers =
    keys.length === 0
      ? []
      : (
          await sql<{ id: string; kind: string; number: string; customer: string | null }>`
            SELECT d.id, d.kind, d.number, k.name AS customer FROM (
              SELECT id, customer_id, ${REPAIR_DOCUMENT_KIND} AS kind, ticket_number AS number
                FROM repair_tickets
              UNION ALL SELECT id, customer_id, ${SALES_DOCUMENT_KIND}, sale_number FROM sales_sales
              UNION ALL SELECT id, customer_id, '', '' FROM sales_opening_bons
            ) d LEFT JOIN repair_customers c ON c.id = d.customer_id
              LEFT JOIN repair_customers k ON k.id = COALESCE(c.joined_into, c.id)
            WHERE d.id IN (${sql.join(keys.map((key) => sql`${key}::uuid`))})`.execute(db)
        ).rows;
  const byId = new Map(papers.map((paper) => [paper.id, paper]));
  return {
    figures: [rupiah(figure)],
    found: owing.map((one) => {
      const paper = byId.get(one.key);
      const number = paper?.number ?? '';
      return {
        key: one.key,
        at: one.firstAt,
        label: number,
        ...(number === '' ? { term: 'record.kas' as const } : {}),
        opens:
          paper === undefined || paper.kind === ''
            ? null
            : { kind: paper.kind, id: one.key, storeId: one.storeId },
        // Who owes it.
        what: paper?.customer ?? null,
        store: scope.stores.get(one.storeId) ?? '',
        person: null,
        values: [one.owed],
      };
    }),
  };
}

/** Supplier bills still owed at the end of the days: a supplier's or all, of one lateness or all. */
async function bills(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const ids = await storesWith(scope, PURCHASING_PERMISSION.bills);
  const at = Math.min(scope.now.beforeMs, scope.nowMs);
  const lateness = (bill: StandingBill) => {
    const late = daysLate(bill, at);
    return late === 0 ? 'notDue' : late <= 30 ? 'late30' : late <= 60 ? 'late60' : 'lateMore';
  };
  const standing = (await standingBills(db, ids, scope.now.beforeMs))
    .filter((bill) => open.row === '' || bill.supplierId === open.row)
    .filter((bill) => open.column === 'owed' || lateness(bill) === open.column)
    .sort((a, b) => a.billedOn - b.billedOn || (a.id < b.id ? -1 : 1))
    .slice(0, LIMIT);
  return billsListed(db, scope.stores, standing, {
    figure: open.column,
    at,
    oneSupplier: open.row !== '',
  });
}

/** How many days past its due date a bill was at a moment. */
const daysLate = ({ dueOn }: StandingBill, at: number): number =>
  dueOn === null ? 0 : Math.max(0, Math.floor((at - dueOn) / DAY_MS));

/** Supplier bills as records, those past their day saying by how much, each with its supplier unless the list is one supplier's. */
export async function billsListed(
  db: TenantDb,
  stores: ReadonlyMap<string, string>,
  standing: readonly StandingBill[],
  {
    figure,
    at,
    oneSupplier,
  }: {
    readonly figure: ReportColumn['id'];
    readonly at: number;
    readonly oneSupplier: boolean;
  },
): Promise<Listed> {
  const supplierIds = [...new Set(standing.map((bill) => bill.supplierId))];
  const suppliers =
    supplierIds.length === 0
      ? new Map<string, string>()
      : new Map(
          (
            await db
              .selectFrom('purchasingSuppliers')
              .select(['id', 'name'])
              .where('id', 'in', supplierIds)
              .execute()
          ).map((one) => [one.id, one.name] as const),
        );
  return {
    figures: [rupiah(figure)],
    found: standing.map((bill) => ({
      key: bill.id,
      at: bill.billedOn,
      label: bill.billNumber,
      // Titip jual is no bill of its own: it opens its supplier.
      opens: bill.id.startsWith('consignment:')
        ? { kind: SUPPLIER_RECORD_KIND, id: bill.supplierId, storeId: bill.storeId }
        : { kind: BILL_RECORD_KIND, id: bill.id, storeId: bill.storeId },
      store: stores.get(bill.storeId) ?? '',
      person: null,
      lateDays: daysLate(bill, at),
      what: oneSupplier ? null : (suppliers.get(bill.supplierId) ?? null),
      values: [bill.owed],
    })),
  };
}

const RETURNS: ReadonlySet<Open['table']> = new Set([
  'returnReasons',
  'returnTypes',
  'returnParts',
  'returnSuppliers',
  'returnTechnicians',
]);

/** The servisan behind a figure of Kembali garansi, by the day each came in. */
async function returned(db: TenantDb, scope: ReportScope, open: Open): Promise<Listed> {
  const found = await returnRecords(db, scope, open);
  if (found === null) throw new ApiError('PERMISSION_DENIED');
  return {
    figures: [],
    found: found.slice(0, LIMIT).map(({ ticket, ...claim }) => ({
      key: ticket.id,
      at: ticket.createdAt,
      label: ticket.ticketNumber,
      ...('row' in claim && (open.table !== 'returnReasons' || open.row === '')
        ? { term: `return.${claim.row}` as const }
        : {}),
      opens: ticketOf(ticket.id, ticket.storeId),
      store: scope.stores.get(ticket.storeId) ?? '',
      person: null,
      what: `${ticket.brand} ${ticket.model}`.trim(),
      values: [],
    })),
  };
}

/** Tables whose rows are the stores. */
const ROW_IS_STORE: ReadonlySet<Open['table']> = new Set([
  'stores',
  'methodStores',
  'storeCash',
  'storeCredit',
  'stockLosses',
  'stockCard',
]);

/** The tables with a row for none: no category, no customer named, no technician. */
const HAS_NONE: ReadonlySet<Open['table']> = new Set([
  'categories',
  'customers',
  'technicians',
  'repairSupplies',
]);

const HOUR = /^([01]\d|2[0-3])$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Rows keyed by a record's id: a store, a part, a person; some have a row for none. */
const KEYED_BY_ID: ReadonlySet<Open['table']> = new Set([
  'stores',
  'methodStores',
  'storeCash',
  'storeCredit',
  'items',
  'categories',
  'customers',
  'cashiers',
  'technicians',
  'repairSupplies',
  'staff',
  'suppliers',
  'stockLosses',
  'stockCard',
]);

async function listOf(
  db: TenantDb,
  scope: ReportScope,
  open: Open,
  books: ProfitBooks,
): Promise<Listed> {
  if (RETURNS.has(open.table)) return returned(db, scope, open);
  if (
    KEYED_BY_ID.has(open.table) &&
    open.row !== '' &&
    !UUID.test(open.row) &&
    !(open.row === NONE && HAS_NONE.has(open.table))
  ) {
    throw new ApiError('VALIDATION_FAILED');
  }
  if (open.table === 'hours' && open.row !== '' && !HOUR.test(open.row)) {
    throw new ApiError('VALIDATION_FAILED');
  }
  switch (open.column) {
    case 'payments':
    case 'amount':
      return open.table === 'profit' || open.table === 'costs'
        ? profitLines(db, scope, open, books)
        : open.table === 'cashflow'
          ? cashflowRecords(db, scope, open, books.comesTo ?? 0)
          : payments(db, scope, open);
    case 'methodCash':
    case 'methodQris':
    case 'methodEdc':
    case 'methodTransfer':
      return payments(db, scope, open);
    case 'creditLeft':
      return creditLeft(db, scope, open);
    case 'creditNew':
      return creditNew(db, scope, open);
    case 'creditPaid':
      return payments(db, scope, open, (await creditOf(db, scope, open)).paid);
    case 'cashIn':
    case 'cashBanked':
    case 'cashToOwner':
    case 'cashUnconfirmed':
      return cashMoves(db, scope, open, open.column);
    case 'profit':
      return storeProfit(db, scope, open, ['']);
    case 'returned':
      return tickets(db, scope, open, 'returned');
    case 'cancelled':
      return tickets(db, scope, open, 'cancelled');
    case 'cashDifference':
      return cashCounts(db, scope, open);
    case 'discounts':
    case 'discountCount':
      return discounts(db, scope, open);
    case 'salesCancelled':
    case 'salesReturned':
      return salesBy(db, await storesWith(scope, SALES_PERMISSION.read), scope, open, open.column);
    case 'voided':
      return kasBy(db, scope, open, 'voided');
    case 'emptiedCarts':
      return emptiedCarts(db, scope, open);
    case 'unpaidOrders':
      return unpaidOrders(db, scope, open);
    case 'takenOffOrders':
      return takenOffOrders(db, scope, open);
    case 'sold':
      return saleLines(db, scope, open);
    case 'income':
      return open.table === 'technicians'
        ? repairIncome(db, scope, open)
        : open.table === 'stores'
          ? storeProfit(db, scope, open, INCOME_LINES)
          : saleLines(db, scope, open);
    case 'unpaid':
    case 'records':
      return owed(db, scope, open);
    case 'owed':
    case 'notDue':
    case 'late30':
    case 'late60':
    case 'lateMore':
      return bills(db, scope, open);
    case 'damaged':
    case 'countedShort':
      return stockBy(db, scope, open, open.column);
    case 'cameIn':
    case 'wentOut':
    case 'recounted':
      return stockChanges(db, scope, open, open.column);
    case 'stockLoss':
      return stockLosses(db, scope, open);
    case 'fromStock':
    case 'bought':
      return supplies(db, scope, open, open.column);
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
  books: ProfitBooks,
  deviceStoreId: string | null,
): Promise<{ readonly table: ReportTable; readonly cut: boolean }> {
  if (!drillable(open.table, open.column)) throw new ApiError('VALIDATION_FAILED');
  const listed = await listOf(db, scope, open, books);
  // What the figure's row already names (its store, its person) is not repeated on each record.
  const oneStore = scope.storeIds.length === 1 || (ROW_IS_STORE.has(open.table) && open.row !== '');
  const onePerson =
    (open.table === 'staff' ||
      open.table === 'technicians' ||
      open.table === 'repairSupplies' ||
      open.table === 'cashiers') &&
    open.row !== '';
  const oneThing = open.table === 'items' && open.row !== '';
  return recordsTable(listed, { oneStore, onePerson, oneThing, deviceStoreId });
}

/** What a list's title already names, so its records do not repeat it. */
interface Named {
  readonly oneStore: boolean;
  readonly onePerson: boolean;
  readonly oneThing: boolean;
  /** The asking device's store: only its records open there. */
  readonly deviceStoreId: string | null;
}

/** Records as one table, the first `REPORT_MAX_RECORDS` of them, with what they add up to. */
export function recordsTable(
  listed: Listed,
  { oneStore, onePerson, oneThing, deviceStoreId }: Named,
): { readonly table: ReportTable; readonly cut: boolean } {
  const shown = listed.found.slice(0, REPORT_MAX_RECORDS);
  const cut = listed.found.length > REPORT_MAX_RECORDS;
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
      ...(found.person === BY_BOLUSI && !onePerson ? { automatic: true } : {}),
      ...((found.lateDays ?? 0) > 0 ? { lateDays: found.lateDays! } : {}),
      ...(found.opens != null && found.opens.storeId === deviceStoreId
        ? { record: { kind: found.opens.kind, id: found.opens.id } }
        : {}),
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
