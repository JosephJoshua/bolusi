// Laporan › Uang: each store's payments by payment method, and where its cash went. QRIS, card and
// transfer money reaches the owner's bank by itself; cash stays in the store until someone banks it
// or hands it over, so the owner reads it apart.
import { OWNER_POWER_PERMISSIONS } from '@bolusi/core';
import type { TenantDb } from '@bolusi/db-server';
import { CASH_ACCOUNT, DEPOSIT_SETTLING_KINDS, MONEY_PERMISSION } from '@bolusi/modules/money';
import type { ReportColumn, ReportColumnId, ReportTable } from '@bolusi/schemas';
import { sql, type RawBuilder } from 'kysely';

import { MOVED_MONEY, drawersRead } from '../ai/catalog.js';
import { SEES_DRAWER } from '../auth/permissions.js';
import { tableOf, type Counted, type Period, type ReportScope } from './tables.js';

/** How customers paid: cash, QRIS, EDC or transfer. */
export const METHODS = ['cash', 'qris', 'edc', 'transfer'] as const;
type Method = (typeof METHODS)[number];

/** The column each method has where the stores are the rows. */
export const METHOD_COLUMN = {
  cash: 'methodCash',
  qris: 'methodQris',
  edc: 'methodEdc',
  transfer: 'methodTransfer',
} as const satisfies Record<Method, ReportColumnId>;

/** The method a payment came by, its account joined as `a`: into any drawer it is cash. */
export const PAID_BY = sql<string>`COALESCE(NULLIF(a.kind, 'drawer'), 'cash')`;

/** What customers paid over the days, by store and method. */
export async function paymentsByMethod(
  db: TenantDb,
  storeIds: readonly string[],
  period: Period,
): Promise<
  readonly { readonly storeId: string; readonly method: string; readonly value: number }[]
> {
  if (storeIds.length === 0) return [];
  const rows = await db
    .selectFrom('moneyEntries as e')
    .leftJoin('moneyAccounts as a', (join) =>
      join.on(sql<boolean>`e.account = 'account:' || a.id::text`),
    )
    .select([
      'e.storeId',
      PAID_BY.as('method'),
      sql<string>`COALESCE(SUM(e.amount), 0)`.as('value'),
    ])
    .where('e.storeId', 'in', [...storeIds])
    .where('e.kind', '=', 'payment_received')
    .where(MOVED_MONEY)
    .where('e.voidedAt', 'is', null)
    .where('e.createdAt', '>=', String(period.fromMs))
    .where('e.createdAt', '<', String(period.beforeMs))
    .groupBy(['e.storeId', sql`2`])
    .execute();
  return rows.map((row) => ({ ...row, value: Number(row.value) }));
}

type PaidRows = Awaited<ReturnType<typeof paymentsByMethod>>;

/** Each store's payments, one column per method. */
export function methodStoresTable(
  scope: ReportScope,
  storeIds: readonly string[],
  now: PaidRows,
  before: PaidRows,
): ReportTable {
  const cells = (rows: PaidRows, method?: Method) =>
    new Map(
      storeIds.map((id) => [
        id,
        rows
          .filter((row) => row.storeId === id && (method === undefined || row.method === method))
          .reduce((sum, row) => sum + row.value, 0),
      ]),
    );
  const counted = (id: ReportColumnId, method?: Method): Counted => ({
    column: { id, unit: 'rupiah', compares: true },
    now: cells(now, method),
    before: cells(before, method),
  });
  return tableOf({
    id: 'methodStores',
    label: { id: 'store', unit: 'text', compares: false },
    rows: storeIds.map((id) => ({ key: id, label: scope.stores.get(id) ?? '' })),
    total: true,
    columns: [
      counted('payments'),
      ...METHODS.map((method) => counted(METHOD_COLUMN[method], method)),
    ],
  });
}

/** The cash columns that open their records, each with the entries `e` it counts. */
export const CASH_COLUMNS = ['cashIn', 'cashBanked', 'cashToOwner', 'cashUnconfirmed'] as const;
export type CashColumn = (typeof CASH_COLUMNS)[number];

/** The stores whose cash the person reads, and the drawers counted there. */
export interface CashRead {
  readonly storeIds: readonly string[];
  /** Whether a drawer of a store, as records name it, is counted. */
  readonly counts: (store: RawBuilder<unknown>, drawer: RawBuilder<unknown>) => RawBuilder<boolean>;
}

/** Null where the person sees no drawer's cash. One kept to roles they do not manage is left out, as on Beranda. */
export async function cashRead(db: TenantDb, scope: ReportScope): Promise<CashRead | null> {
  const money = await scope.readable(MONEY_PERMISSION.read);
  const sees = await scope.readable(SEES_DRAWER);
  const storeIds = scope.storeIds.filter((id) => money.has(id) && sees.has(id));
  if (storeIds.length === 0) return null;
  const { refs, kept } = await drawersRead(db, {
    storeIds: [...storeIds],
    readable: async (permission) => [...(await scope.readable(permission))],
  });
  const drawers = storeIds.flatMap((id) =>
    refs.filter((ref) => !kept.has(`${id}|${ref}`)).map((ref) => sql`(${id}::uuid, ${ref})`),
  );
  return {
    storeIds,
    counts: (store, drawer) =>
      drawers.length === 0
        ? sql<boolean>`FALSE`
        : sql<boolean>`(${store}, ${drawer}) IN (${sql.join(drawers)})`,
  };
}

const powers = sql.join([...OWNER_POWER_PERMISSIONS]);
/** Recorded by an owner of the store: cash they took themselves, which nobody confirms. */
const BY_OWNER = sql<boolean>`EXISTS (
  SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
  WHERE ur.user_id = e.created_by
    AND (r.scope_type = 'tenant' OR (ur.store_id = e.store_id AND EXISTS (
      SELECT 1 FROM role_permissions rp
      WHERE rp.role_id = r.id AND rp.permission_id IN (${powers})))))`;

/** Never arrived, and since made a kasbon or written off: it reached neither the bank nor the owner. */
const SETTLED = sql<boolean>`EXISTS (
  SELECT 1 FROM money_entries s
  WHERE s.related_entry_id = e.id AND s.voided_at IS NULL
    AND s.kind IN (${sql.join([...DEPOSIT_SETTLING_KINDS])}))`;

/** Which entries `e` a cash column counts, whatever their day. */
export function cashEntries(read: CashRead, column: CashColumn): RawBuilder<boolean> {
  const standing = sql`e.store_id IN (${sql.join([...read.storeIds])}) AND e.voided_at IS NULL`;
  const store = sql`e.store_id`;
  if (column === 'cashIn') {
    return sql<boolean>`(${standing} AND e.kind = 'payment_received' AND ${MOVED_MONEY}
      AND ${read.counts(store, sql`COALESCE(e.account, ${CASH_ACCOUNT})`)})`;
  }
  const subKind = column === 'cashBanked' ? 'deposit' : 'withdrawal';
  const waits =
    column === 'cashUnconfirmed'
      ? sql`AND e.checked_outcome IS DISTINCT FROM 'matched' AND NOT ${BY_OWNER}`
      : sql``;
  return sql<boolean>`(${standing} AND e.kind = 'cash_moved' AND e.sub_kind = ${subKind}
    AND ${read.counts(store, sql`COALESCE(e.drawer, ${CASH_ACCOUNT})`)}
    AND NOT ${SETTLED} ${waits})`;
}

/** Cash that left the store reads below zero, so a store's row adds up to what is left. */
export const cashSign = (column: CashColumn): 1 | -1 =>
  column === 'cashBanked' || column === 'cashToOwner' ? -1 : 1;

/**
 * Each store's cash over the days: what is left in the drawers, then what it adds up from: what the
 * drawers held, what customers paid in, what went to the bank and to the owner (and how much of that
 * no owner has said they got), and everything else (store costs, refunds, change money, count
 * differences).
 */
export async function storeCashTable(
  db: TenantDb,
  scope: ReportScope,
): Promise<ReportTable | null> {
  const read = await cashRead(db, scope);
  if (read === null) return null;
  const { fromMs, beforeMs } = scope.now;
  const held = async (at: number) => {
    const rows = await db
      .selectFrom('moneyLines as l')
      .select(['l.storeId', sql<string>`COALESCE(SUM(l.debit - l.credit), 0)`.as('value')])
      .where(read.counts(sql`l.store_id`, sql`l.account`))
      .where('l.at', '<', String(at))
      .groupBy('l.storeId')
      .execute();
    return new Map(rows.map((row) => [row.storeId, Number(row.value)]));
  };
  const moved = async (column: CashColumn) => {
    const rows = await db
      .selectFrom('moneyEntries as e')
      .select(['e.storeId', sql<string>`COALESCE(SUM(e.amount), 0)`.as('value')])
      .where(cashEntries(read, column))
      .where('e.createdAt', '>=', String(fromMs))
      .where('e.createdAt', '<', String(beforeMs))
      .groupBy('e.storeId')
      .execute();
    return new Map(rows.map((row) => [row.storeId, Number(row.value) * cashSign(column)]));
  };
  const opening = await held(fromMs);
  const left = await held(beforeMs);
  const cashIn = await moved('cashIn');
  const banked = await moved('cashBanked');
  const toOwner = await moved('cashToOwner');
  const unconfirmed = await moved('cashUnconfirmed');
  const at = (cells: ReadonlyMap<string, number>, id: string) => cells.get(id) ?? 0;
  const column = (id: ReportColumnId, cell: (storeId: string) => number): Counted => ({
    column: { id, unit: 'rupiah', compares: false } satisfies ReportColumn,
    now: new Map(read.storeIds.map((storeId) => [storeId, cell(storeId)])),
  });
  return tableOf({
    id: 'storeCash',
    label: { id: 'store', unit: 'text', compares: false },
    rows: read.storeIds.map((id) => ({ key: id, label: scope.stores.get(id) ?? '' })),
    total: read.storeIds.length > 1,
    columns: [
      // What the owner asks first, then how it came to that.
      column('cashLeft', (id) => at(left, id)),
      column('cashOpening', (id) => at(opening, id)),
      column('cashIn', (id) => at(cashIn, id)),
      column('cashBanked', (id) => at(banked, id)),
      column('cashToOwner', (id) => at(toOwner, id)),
      // A part of what went to the owner, drawn under it.
      column('cashUnconfirmed', (id) => at(unconfirmed, id)),
      column(
        'cashOther',
        (id) => at(left, id) - at(opening, id) - at(cashIn, id) - at(banked, id) - at(toOwner, id),
      ),
    ],
  });
}
