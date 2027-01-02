// Laporan › Kontrol staf: what each person did over the days that an owner looks at twice, beside
// the period before. Each column is read in the stores where the person holds its permission:
// - Selisih kas: what the owner booked short or over against the counts this person made (money),
//   for who does not count the drawer blind.
// - Potongan and how many: what this person took off customers' bills after they were charged
//   (money), and the discounts on the sales they rang up (sales).
// - Belanjaan tidak dibayar and Dikurangi kasir: orders this salesperson sent the cashier that nobody
//   paid, and orders this cashier took something off before the customer paid (sales). Only where
//   there are any.
// - Kas batal: this person's Kas records that were voided (money).
// - Keranjang dikosongkan: carts this person emptied before they were paid (sales).
// - Penjualan batal and Retur: sales cancelled and goods brought back, under who asked for it when
//   someone else approved it (sales). Goods swapped for others ("Tukar barang") are no return.
// - Batal: servisan this person cancelled, not those marked "Tidak dapat diperbaiki" (repair).
// - Ke Rusak and Kurang saat dihitung: pieces this person put into Rusak, and pieces their stock
//   counts found missing (inventory).
// - Ditolak: changes from this person's devices that the server refused (any report reader).
import type { ReportColumn, ReportColumnId, ReportTable } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION, SYSTEM_ACCOUNT } from '@bolusi/modules/money';
import { REPAIR_PERMISSION } from '@bolusi/modules/repair';
import { SALES_APPROVAL_KIND, SALES_PERMISSION } from '@bolusi/modules/sales';
import { sql } from 'kysely';

import { SEES_DRAWER } from '../auth/permissions.js';
import { neverPaid, rangUpBy, takenOffSql } from './counter-orders.js';
import { tableOf, type Counted, type Period, type ReportScope } from './tables.js';
import { shiftDifferences } from './drawer-shifts.js';

/** What a reduced charge was booked to when it is no price drop: a sale or a bon from before Bolusi cancelled. */
export const NOT_PRICE_DROPS = [
  SYSTEM_ACCOUNT.salesRevenue,
  SYSTEM_ACCOUNT.openingBalance,
] as const;

type Figure =
  | 'cashDifference'
  | 'discounts'
  | 'discountCount'
  | 'voided'
  | 'emptiedCarts'
  | 'unpaidOrders'
  | 'takenOffOrders'
  | 'salesCancelled'
  | 'salesReturned'
  | 'cancelled'
  | 'damaged'
  | 'countedShort'
  | 'refused';

type Sums = Map<string, Map<Figure, number>>;

/** Whose cancelled sale `s` is: who asked for it, else who cancelled it themselves. */
export const saleCancelledFor = sql<string>`COALESCE(
  (SELECT q.requested_by FROM approval_requests q
   WHERE q.target_id = s.id AND q.tenant_id = s.tenant_id
     AND q.kind = ${SALES_APPROVAL_KIND.cancel} AND q.status = 'approved'
   LIMIT 1), s.cancelled_by::uuid)`;

/**
 * Whose return `r` is: an approver's return has its request's id, which names who asked. Only a
 * request to take this sale's goods back, approved, does: the id is the returning device's word.
 */
export const saleReturnedFor = sql<string>`COALESCE(
  (SELECT q.requested_by FROM approval_requests q
   WHERE q.id = r.id AND q.tenant_id = r.tenant_id
     AND q.kind = ${SALES_APPROVAL_KIND.return} AND q.status = 'approved'
     AND q.target_id = r.sale_id), r.returned_by)`;

async function countedBy(
  db: TenantDb,
  ids: Record<'money' | 'drawer' | 'sales' | 'repair' | 'stock' | 'all', readonly string[]>,
  period: Period,
  nowMs: number,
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
    for (const { userId, amount } of await shiftDifferences(db, ids.drawer, period)) {
      add(userId, 'cashDifference', amount);
    }
  }
  if (ids.money.length > 0) {
    const reduced = await db
      .selectFrom('moneyEntries')
      .select([
        'createdBy',
        sql<string>`SUM(amount)`.as('value'),
        sql<string>`COUNT(*)`.as('count'),
      ])
      .where('storeId', 'in', [...ids.money])
      .where('kind', '=', 'charge_reduced')
      .where((eb) => eb.or([eb('account', 'is', null), eb('account', 'not in', NOT_PRICE_DROPS)]))
      .where('voidedAt', 'is', null)
      .where('createdAt', '>=', from)
      .where('createdAt', '<', before)
      .groupBy('createdBy')
      .execute();
    for (const row of reduced) {
      add(row.createdBy, 'discounts', Number(row.value));
      add(row.createdBy, 'discountCount', Number(row.count));
    }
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
    const discounted = await db
      .selectFrom('salesSales as s')
      .select([
        rangUpBy.as('userId'),
        sql<string>`SUM(discount)`.as('value'),
        sql<string>`COUNT(*)`.as('count'),
      ])
      .where('storeId', 'in', [...ids.sales])
      .where('discount', '>', '0')
      // A cancelled sale gave nothing away; it counts as cancelled.
      .where('cancelledAt', 'is', null)
      .where('soldAt', '>=', from)
      .where('soldAt', '<', before)
      .groupBy(sql`1`)
      .execute();
    for (const row of discounted) {
      add(row.userId, 'discounts', Number(row.value));
      add(row.userId, 'discountCount', Number(row.count));
    }
    const salesCancelled = await db
      .selectFrom('salesSales as s')
      .select([saleCancelledFor.as('userId'), sql<string>`COUNT(*)`.as('value')])
      .where('s.storeId', 'in', [...ids.sales])
      .where('s.cancelledAt', '>=', from)
      .where('s.cancelledAt', '<', before)
      .groupBy(sql`1`)
      .execute();
    for (const row of salesCancelled) add(row.userId, 'salesCancelled', Number(row.value));
    const salesReturned = await db
      .selectFrom('salesReturns as r')
      .select([saleReturnedFor.as('userId'), sql<string>`COUNT(*)`.as('value')])
      .where('r.storeId', 'in', [...ids.sales])
      .where('r.exchangeSaleId', 'is', null)
      .where('r.returnedAt', '>=', from)
      .where('r.returnedAt', '<', before)
      .groupBy(sql`1`)
      .execute();
    for (const row of salesReturned) add(row.userId, 'salesReturned', Number(row.value));
    const emptied = await db
      .selectFrom('salesEmptiedCarts')
      .select(['emptiedBy', sql<string>`COUNT(*)`.as('value')])
      .where('storeId', 'in', [...ids.sales])
      .where('emptiedAt', '>=', from)
      .where('emptiedAt', '<', before)
      .groupBy('emptiedBy')
      .execute();
    for (const row of emptied) add(row.emptiedBy, 'emptiedCarts', Number(row.value));
    const unpaid = await db
      .selectFrom('salesCounterOrders as o')
      .select(['o.sentBy', sql<string>`COUNT(*)`.as('value')])
      .where('o.storeId', 'in', [...ids.sales])
      .where('o.sentAt', '>=', from)
      .where('o.sentAt', '<', before)
      .where(neverPaid(nowMs))
      .groupBy('o.sentBy')
      .execute();
    for (const row of unpaid) add(row.sentBy, 'unpaidOrders', Number(row.value));
    const takenOff = await db
      .selectFrom('salesSales as s')
      .innerJoin('salesCounterOrders as o', 'o.id', 's.orderId')
      .select([rangUpBy.as('userId'), sql<string>`COUNT(*)`.as('value')])
      .where('s.storeId', 'in', [...ids.sales])
      .where('s.cancelledAt', 'is', null)
      .where('s.soldAt', '>=', from)
      .where('s.soldAt', '<', before)
      .where(takenOffSql, 'is not', null)
      .groupBy(sql`1`)
      .execute();
    for (const row of takenOff) add(row.userId, 'takenOffOrders', Number(row.value));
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
  const now = await countedBy(db, ids, scope.now, scope.nowMs);
  const before = await countedBy(db, ids, scope.before, scope.nowMs);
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
  // Most to look at first: every record counts once, a Kas difference as one.
  const weight = (sums: Map<Figure, number>) =>
    [...sums.entries()]
      .filter(([figure]) => figure !== 'cashDifference' && figure !== 'discounts')
      .reduce((sum, [, value]) => sum + Math.abs(value), 0) +
    ((sums.get('cashDifference') ?? 0) !== 0 ? 1 : 0);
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
  // A store where nobody only sends orders has no use for a column of zeros.
  const sends = (figure: Figure) =>
    [now, before].some((sums) => [...sums.values()].some((one) => one.has(figure)))
      ? ids.sales
      : [];
  const columns = [
    column('cashDifference', 'rupiah', 'cashDifference', ids.drawer),
    column('discounts', 'rupiah', 'discounts', [...ids.money, ...ids.sales]),
    column('discountCount', 'count', 'discountCount', [...ids.money, ...ids.sales]),
    column('voided', 'count', 'voided', ids.money),
    column('emptiedCarts', 'count', 'emptiedCarts', ids.sales),
    column('unpaidOrders', 'count', 'unpaidOrders', sends('unpaidOrders')),
    column('takenOffOrders', 'count', 'takenOffOrders', sends('takenOffOrders')),
    column('salesCancelled', 'count', 'salesCancelled', ids.sales),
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
