// Laporan › Kontrol staf: what each person did over the days that an owner looks at twice, beside
// the period before. Each column is read in the stores where the person holds its permission:
// - Selisih kas: what the owner booked short or over against the counts this person made (money),
//   for who does not count the drawer blind.
// - Potongan: what this person took off customers' bills after they were charged, and the discounts on
//   the sales they made, a cancelled one left out (money).
// - Catatan kas batal: this person's Kas records that were voided (money).
// - Keranjang dikosongkan: carts this person emptied before they were paid (sales).
// - Penjualan batal and Retur barang: sales this person cancelled, and returns they took in (sales).
// - Batal: servisan this person cancelled, not those marked "Tidak dapat diperbaiki" (repair).
// - Ke Rusak and Kurang saat dihitung: pieces this person put into Rusak, and pieces their stock
//   counts found missing (inventory).
// - Ditolak: changes from this person's devices that the server refused (any report reader).
import type { ReportColumn, ReportColumnId, ReportTable } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION, SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { SALES_PERMISSION } from '@bolusi/modules/sales';
import { sql } from 'kysely';

import { SEES_DRAWER } from '../auth/permissions.js';
import { tableOf, type Counted, type Period, type ReportScope } from './tables.js';

/** What a reduced charge was booked to when it is no price drop: a sale or a bon from before Bolusi cancelled. */
export const NOT_PRICE_DROPS = [
  SYSTEM_ACCOUNT.salesRevenue,
  SYSTEM_ACCOUNT.openingBalance,
] as const;

/** When the difference an adjustment `a` settles was found: at its count `c`, as the ledger books it. */
export const COUNTED_AT = sql<string>`COALESCE(c.created_at, a.created_at)`;

type Figure =
  | 'cashDifference'
  | 'discounts'
  | 'voided'
  | 'emptiedCarts'
  | 'cancelledSales'
  | 'salesReturned'
  | 'cancelled'
  | 'damaged'
  | 'countedShort'
  | 'refused';

/** What of a settled count (`a`) was in the drawer before Bolusi: nobody's difference. */
export const openingMoney = sql<string>`COALESCE((
  SELECT SUM(l.credit) FROM money_lines l
   WHERE l.entry_id = a.id AND l.account = ${SYSTEM_ACCOUNT.openingBalance}), 0)`;

type Sums = Map<string, Map<Figure, number>>;

async function countedBy(
  db: TenantDb,
  ids: Record<'money' | 'drawer' | 'sales' | 'repair' | 'stock' | 'all', readonly string[]>,
  period: Period,
): Promise<Sums> {
  const out: Sums = new Map();
  const add = (userId: string | null, figure: Figure, value: number) => {
    if (userId === null || value === 0) return;
    const one = out.get(userId) ?? new Map<Figure, number>();
    one.set(figure, (one.get(figure) ?? 0) + value);
    out.set(userId, one);
  };
  const from = String(period.fromMs);
  const before = String(period.beforeMs);
  if (ids.drawer.length > 0) {
    // An owner's adjustment settles a count: the difference belongs to whoever counted.
    const adjusted = await db
      .selectFrom('moneyEntries as a')
      .leftJoin('moneyEntries as c', 'c.id', 'a.relatedEntryId')
      .select([
        sql<string>`COALESCE(c.created_by, a.created_by)`.as('userId'),
        sql<string>`SUM(a.amount - ${openingMoney})`.as('value'),
      ])
      .where('a.storeId', 'in', [...ids.drawer])
      .where('a.kind', '=', 'cash_adjusted')
      .where('a.voidedAt', 'is', null)
      .where(COUNTED_AT, '>=', from)
      .where(COUNTED_AT, '<', before)
      .groupBy(sql`1`)
      .execute();
    for (const row of adjusted) add(row.userId, 'cashDifference', Number(row.value));
  }
  if (ids.money.length > 0) {
    const reduced = await db
      .selectFrom('moneyEntries')
      .select(['createdBy', sql<string>`SUM(amount)`.as('value')])
      .where('storeId', 'in', [...ids.money])
      .where('kind', '=', 'charge_reduced')
      .where((eb) => eb.or([eb('account', 'is', null), eb('account', 'not in', NOT_PRICE_DROPS)]))
      .where('voidedAt', 'is', null)
      .where('createdAt', '>=', from)
      .where('createdAt', '<', before)
      .groupBy('createdBy')
      .execute();
    for (const row of reduced) add(row.createdBy, 'discounts', Number(row.value));
    const sold = await db
      .selectFrom('salesSales')
      .select(['soldBy', sql<string>`SUM(discount)`.as('value')])
      .where('storeId', 'in', [...ids.money])
      .where('cancelledAt', 'is', null)
      .where('soldAt', '>=', from)
      .where('soldAt', '<', before)
      .groupBy('soldBy')
      .execute();
    for (const row of sold) add(row.soldBy, 'discounts', Number(row.value));
    const voided = await db
      .selectFrom('moneyEntries')
      .select(['createdBy', sql<string>`COUNT(*)`.as('value')])
      .where('storeId', 'in', [...ids.money])
      .where('voidedAt', '>=', from)
      .where('voidedAt', '<', before)
      .groupBy('createdBy')
      .execute();
    for (const row of voided) add(row.createdBy, 'voided', Number(row.value));
  }
  if (ids.sales.length > 0) {
    const emptied = await db
      .selectFrom('salesEmptiedCarts')
      .select(['emptiedBy', sql<string>`COUNT(*)`.as('value')])
      .where('storeId', 'in', [...ids.sales])
      .where('emptiedAt', '>=', from)
      .where('emptiedAt', '<', before)
      .groupBy('emptiedBy')
      .execute();
    for (const row of emptied) add(row.emptiedBy, 'emptiedCarts', Number(row.value));
    const undone = await db
      .selectFrom('salesSales')
      .select(['cancelledBy', sql<string>`COUNT(*)`.as('value')])
      .where('storeId', 'in', [...ids.sales])
      .where('cancelledAt', '>=', from)
      .where('cancelledAt', '<', before)
      .groupBy('cancelledBy')
      .execute();
    for (const row of undone) add(row.cancelledBy, 'cancelledSales', Number(row.value));
    const back = await db
      .selectFrom('salesReturns')
      .select(['returnedBy', sql<string>`COUNT(*)`.as('value')])
      .where('storeId', 'in', [...ids.sales])
      .where('returnedAt', '>=', from)
      .where('returnedAt', '<', before)
      .groupBy('returnedBy')
      .execute();
    for (const row of back) add(row.returnedBy, 'salesReturned', Number(row.value));
  }
  if (ids.repair.length > 0) {
    const cancelled = await db
      .selectFrom('repairTickets')
      .select(['cancelledBy', sql<string>`COUNT(*)`.as('value')])
      .where('storeId', 'in', [...ids.repair])
      .where('cancelledAt', '>=', from)
      .where('cancelledAt', '<', before)
      // A phone nobody could repair is the work's end, not a servisan taken back.
      .where('unrepairableReason', 'is', null)
      .groupBy('cancelledBy')
      .execute();
    for (const row of cancelled) add(row.cancelledBy, 'cancelled', Number(row.value));
  }
  if (ids.stock.length > 0) {
    const moved = await db
      .selectFrom('inventoryMovements')
      .select([
        'userId',
        // Into Rusak from the shelf, or put back from a servisan as broken.
        sql<string>`COALESCE(SUM(qty) FILTER (WHERE kind IN ('moved', 'put_back') AND place = 'rusak'), 0)`.as(
          'damaged',
        ),
        sql<string>`COALESCE(-SUM(qty) FILTER (WHERE kind = 'counted' AND qty < 0), 0)`.as('short'),
      ])
      .where('storeId', 'in', [...ids.stock])
      .where('kind', 'in', ['moved', 'put_back', 'counted'])
      .where('at', '>=', from)
      .where('at', '<', before)
      .groupBy('userId')
      .execute();
    for (const row of moved) {
      add(row.userId, 'damaged', Number(row.damaged));
      add(row.userId, 'countedShort', Number(row.short));
    }
  }
  if (ids.all.length > 0) {
    const refused = await db
      .selectFrom('refusedOperations as r')
      .innerJoin('devices as d', 'd.id', 'r.deviceId')
      .select(['r.userId', sql<string>`COUNT(*)`.as('value')])
      .where('d.storeId', 'in', [...ids.all])
      .where('r.receivedAt', '>=', from)
      .where('r.receivedAt', '<', before)
      .groupBy('r.userId')
      .execute();
    for (const row of refused) add(row.userId, 'refused', Number(row.value));
  }
  return out;
}

/** Kontrol staf: one row per person with anything to look at, most first. */
export async function staffReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const of = async (permission: string) => {
    const set = await scope.readable(permission);
    return scope.storeIds.filter((id) => set.has(id));
  };
  const ids = {
    money: await of(MONEY_PERMISSION.read),
    drawer: await of(SEES_DRAWER),
    sales: await of(SALES_PERMISSION.read),
    repair: await of(REPAIR_PERMISSION.read),
    stock: await of(INVENTORY_PERMISSION.read),
    all: scope.storeIds,
  };
  const now = await countedBy(db, ids, scope.now);
  const before = await countedBy(db, ids, scope.before);
  const userIds = [...now.keys()];
  const names =
    userIds.length === 0
      ? new Map<string, { readonly name: string; readonly isSystem: boolean }>()
      : new Map(
          (
            await db
              .selectFrom('users')
              .select(['id', 'name', 'isSystem'])
              .where('id', 'in', userIds)
              .execute()
          ).map((user) => [user.id, user] as const),
        );
  // Most to look at first: every count or rupiah figure counts once.
  const weight = (sums: Map<Figure, number>) =>
    [...sums.entries()]
      .filter(([figure]) => figure !== 'cashDifference' && figure !== 'discounts')
      .reduce((sum, [, value]) => sum + Math.abs(value), 0) +
    ((sums.get('cashDifference') ?? 0) !== 0 ? 1 : 0) +
    ((sums.get('discounts') ?? 0) !== 0 ? 1 : 0);
  const rows = userIds
    .sort(
      (a, b) =>
        weight(now.get(b)!) - weight(now.get(a)!) ||
        (names.get(a)?.name ?? '').localeCompare(names.get(b)?.name ?? ''),
    )
    .map((id) => ({
      key: id,
      label: names.get(id)?.name ?? '',
      ...(names.get(id)?.isSystem === true ? { term: 'automatic' as const } : {}),
    }));
  const column = (
    id: ReportColumnId,
    unit: ReportColumn['unit'],
    figure: Figure,
    stores: readonly string[],
  ): Counted | null =>
    stores.length === 0
      ? null
      : {
          column: { id, unit, compares: true },
          now: new Map(userIds.map((key) => [key, now.get(key)?.get(figure) ?? 0] as const)),
          before: new Map(
            [...new Set([...userIds, ...before.keys()])].map(
              (key) => [key, before.get(key)?.get(figure) ?? 0] as const,
            ),
          ),
        };
  const columns = [
    column('cashDifference', 'rupiah', 'cashDifference', ids.drawer),
    column('discounts', 'rupiah', 'discounts', ids.money),
    column('voided', 'count', 'voided', ids.money),
    column('emptiedCarts', 'count', 'emptiedCarts', ids.sales),
    column('cancelledSales', 'count', 'cancelledSales', ids.sales),
    column('salesReturned', 'count', 'salesReturned', ids.sales),
    column('cancelled', 'count', 'cancelled', ids.repair),
    column('damaged', 'count', 'damaged', ids.stock),
    column('countedShort', 'count', 'countedShort', ids.stock),
    column('refused', 'count', 'refused', ids.all),
  ].filter((one): one is Counted => one !== null);
  return [
    tableOf({
      id: 'staff',
      label: { id: 'person', unit: 'text', compares: false },
      rows,
      total: rows.length > 1,
      columns,
    }),
  ];
}
