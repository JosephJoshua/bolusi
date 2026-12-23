// Laporan › Penjualan: what the counter sold, part by part, by category, to whom, by whom and at
// what hour, and what was kept after its cost at the store's moving average, the same cost Laba rugi counts as goods sold.
// Money taken needs Kas (`money.read`); cost and profit need the buy prices (`inventory.read_cost`).
import { STORE_UTC_OFFSET_MS } from '@bolusi/schemas';
import type { ReportColumn, ReportColumnId, ReportTable, ReportTerm } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION } from '@bolusi/modules/money';
import { keptCustomerSql } from '@bolusi/modules/repair';

import { costedMovements } from '../ai/profit.js';
import { groupBy } from '../group-by.js';
import { permille, sumOf, tableOf, type Counted, type Period, type ReportScope } from './tables.js';

/** The parts or customers a table names one by one; the rest are added up as "Lainnya". */
export const REPORT_TOP_ITEMS = 30;

/** The row of the rest, past the ones named. */
const OTHERS = 'others';
/** The row of sales with no category, or no customer named. */
const NONE = 'none';

/** What a row of the report adds up: pieces and money taken, and the cost of the priced pieces. */
interface Sold {
  /** Sales made in the period, a return none. */
  sales: number;
  pieces: number;
  revenue: number;
  /** Cost of the pieces, null once any of them has no cost yet. */
  cost: number | null;
}

const NOTHING: Sold = { sales: 0, pieces: 0, revenue: 0, cost: 0 };

/** Whether a row has anything to say; a warranty swap has a cost and no sale. */
const counts = (sold: Sold | undefined): boolean =>
  sold !== undefined &&
  (sold.sales !== 0 || sold.pieces !== 0 || sold.revenue !== 0 || sold.cost !== 0);

/** One part of a sale, a return or its cost: what every table of the report is added up from. */
interface SoldPart {
  readonly itemId: string;
  /** The sale it is filed under; null for a cost whose sale is not known. */
  readonly sale: SaleOf | null;
  /** The sale itself, for counting sales; null for a return or a cost. */
  readonly saleId: string | null;
  /** When it was sold or brought back, epoch ms. */
  readonly at: number;
  readonly pieces: number;
  readonly revenue: number;
  readonly cost: number | null;
}

/** Whose sale it is: its customer (null when none was named) and who sold it. */
interface SaleOf {
  readonly customerId: string | null;
  readonly soldBy: string;
}

async function soldParts(
  db: TenantDb,
  moneyIds: readonly string[],
  costIds: readonly string[],
  period: Period,
): Promise<SoldPart[]> {
  const out: SoldPart[] = [];
  if (moneyIds.length > 0) {
    const lines = await db
      .selectFrom('salesSaleLines as l')
      .innerJoin('salesSales as s', 's.id', 'l.saleId')
      .select([
        'l.saleId',
        'l.itemId',
        'l.qty',
        'l.unitPrice',
        's.total',
        's.soldAt',
        keptCustomerSql<string | null>('s.customerId').as('customerId'),
        's.soldBy',
      ])
      .where('s.storeId', 'in', [...moneyIds])
      .where('s.cancelledAt', 'is', null)
      .where('s.soldAt', '>=', String(period.fromMs))
      .where('s.soldAt', '<', String(period.beforeMs))
      .orderBy('l.saleId')
      .orderBy('l.position')
      .execute();
    for (const saleLines of groupBy(lines, (line) => line.saleId).values()) {
      const values = saleLines.map((line) => line.qty * Number(line.unitPrice));
      const charged = chargedShares(Number(saleLines[0]!.total), values);
      saleLines.forEach((line, index) => {
        out.push({
          itemId: line.itemId,
          sale: line,
          saleId: line.saleId,
          at: Number(line.soldAt),
          pieces: line.qty,
          revenue: charged[index]!,
          cost: 0,
        });
      });
    }
    // Pieces brought back ("Retur barang") in the period come off, at what the return gave back,
    // as Laba rugi takes them off sales when they came back.
    const back = await db
      .selectFrom('salesReturnLines as rl')
      .innerJoin('salesReturns as r', 'r.id', 'rl.returnId')
      .innerJoin('salesSaleLines as l', (join) =>
        join.onRef('l.saleId', '=', 'rl.saleId').onRef('l.itemId', '=', 'rl.itemId'),
      )
      .innerJoin('salesSales as s', 's.id', 'rl.saleId')
      .select([
        'r.id',
        'r.amount',
        'r.returnedAt',
        'rl.itemId',
        'rl.qty',
        'l.unitPrice',
        keptCustomerSql<string | null>('s.customerId').as('customerId'),
        's.soldBy',
      ])
      .where('s.storeId', 'in', [...moneyIds])
      .where('s.cancelledAt', 'is', null)
      .where('r.returnedAt', '>=', String(period.fromMs))
      .where('r.returnedAt', '<', String(period.beforeMs))
      .orderBy('r.id')
      .orderBy('rl.itemId')
      .execute();
    for (const returnLines of groupBy(back, (line) => line.id).values()) {
      const values = returnLines.map((line) => line.qty * Number(line.unitPrice));
      const shares = discountShares(Number(returnLines[0]!.amount), values);
      returnLines.forEach((line, index) => {
        out.push({
          itemId: line.itemId,
          sale: line,
          saleId: null,
          at: Number(line.returnedAt),
          pieces: -line.qty,
          revenue: -shares[index]!,
          cost: 0,
        });
      });
    }
  }
  const moved = await costedMovements(db, costIds, period, ['sold'], null);
  const saleOf = await salesOfUses(
    db,
    moved.flatMap((one) => (one.useId === null ? [] : [one.useId])),
  );
  for (const one of moved) {
    // A cancelled sale leaves the report whole: its goods may have come back in a later period.
    if (one.useId !== null && saleOf.get(one.useId)?.cancelled === true) continue;
    out.push({
      itemId: one.itemId,
      sale: one.useId === null ? null : (saleOf.get(one.useId) ?? null),
      saleId: null,
      at: period.fromMs,
      pieces: 0,
      revenue: 0,
      cost: one.value === null ? null : -one.value,
    });
  }
  return out;
}

/** The sale behind each sold movement: the sale it is filed under, or its warranty claim's. */
async function salesOfUses(
  db: TenantDb,
  useIds: readonly string[],
): Promise<ReadonlyMap<string, SaleOf & { readonly cancelled: boolean }>> {
  if (useIds.length === 0) return new Map();
  const ids = [...new Set(useIds)];
  const sales = await db
    .selectFrom('salesSales')
    .select([
      'id',
      keptCustomerSql<string | null>('salesSales.customerId').as('customerId'),
      'soldBy',
      'cancelledAt',
    ])
    .where('id', 'in', ids)
    .execute();
  const claims = await db
    .selectFrom('salesWarrantyClaims as c')
    .innerJoin('salesSales as s', 's.id', 'c.saleId')
    .select(['c.id', keptCustomerSql<string | null>('s.customerId').as('customerId'), 's.soldBy'])
    .where('c.id', 'in', ids)
    .execute();
  return new Map([
    ...sales.map(
      ({ cancelledAt, ...one }) => [one.id, { ...one, cancelled: cancelledAt !== null }] as const,
    ),
    ...claims.map((one) => [one.id, { ...one, cancelled: false }] as const),
  ]);
}

/** The parts added up into rows. */
function soldBy(parts: readonly SoldPart[], keyOf: (part: SoldPart) => string): Map<string, Sold> {
  return new Map(
    [...groupBy(parts, keyOf)].map(
      ([key, group]) =>
        [
          key,
          {
            sales: new Set(group.flatMap((part) => part.saleId ?? [])).size,
            pieces: group.reduce((sum, part) => sum + part.pieces, 0),
            revenue: group.reduce((sum, part) => sum + part.revenue, 0),
            cost: sumOf(group.map((part) => part.cost)),
          },
        ] as const,
    ),
  );
}

/** The hour of the store's day a sale was made or brought back in, "00" to "23". */
export function storeHour(at: number): string {
  return new Date(at + STORE_UTC_OFFSET_MS).toISOString().slice(11, 13);
}

/**
 * What each line of a sale was charged: what the sale took off its lines (discount, paket savings,
 * cash rounding) is shared out, so the parts add up to the sale's total, as Laba rugi counts it.
 */
export function chargedShares(total: number, values: readonly number[]): number[] {
  const off = values.reduce((sum, value) => sum + value, 0) - total;
  const shares =
    off >= 0 ? discountShares(off, values) : discountShares(-off, values).map((share) => -share);
  return values.map((value, index) => value - shares[index]!);
}

/**
 * A sale's discount spread over its lines by their value, in whole rupiah that add up to it exactly
 * (largest remainders first), so the parts sold add up to what Laba rugi counts as sold.
 */
export function discountShares(discount: number, values: readonly number[]): number[] {
  const whole = values.reduce((sum, value) => sum + value, 0);
  if (discount === 0 || whole === 0) return values.map(() => 0);
  const exact = values.map((value) => (discount * value) / whole);
  const shares = exact.map(Math.floor);
  let left = discount - shares.reduce((sum, share) => sum + share, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of order) {
    if (left <= 0) break;
    shares[index]! += 1;
    left -= 1;
  }
  return shares;
}

/**
 * Penjualan: the parts sold most by money taken, every category, the customers who bought most,
 * everyone who sold, and the hours of the day.
 */
export async function salesReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const moneySet = await scope.readable(MONEY_PERMISSION.read);
  const costSet = await scope.readable(INVENTORY_PERMISSION.readCost);
  const moneyIds = scope.storeIds.filter((id) => moneySet.has(id));
  const costIds = scope.storeIds.filter((id) => costSet.has(id));
  if (moneyIds.length === 0 && costIds.length === 0) return [];
  // Cost only beside the money it was sold for: in a store whose Kas the person cannot read, a cost
  // alone would say nothing about profit.
  const both = costIds.filter((id) => moneySet.has(id));
  const partsNow = await soldParts(db, moneyIds, both, scope.now);
  const partsBefore = await soldParts(db, moneyIds, both, scope.before);
  const now = soldBy(partsNow, (part) => part.itemId);
  const before = soldBy(partsBefore, (part) => part.itemId);
  const readsMoney = moneyIds.length > 0;
  const readsCost = both.length > 0;

  const itemIds = [...new Set([...now.keys(), ...before.keys()])];
  const items =
    itemIds.length === 0
      ? []
      : await db
          .selectFrom('inventoryItems')
          .select(['id', 'name', 'categoryId'])
          .where('id', 'in', itemIds)
          .execute();
  const nameOf = new Map(items.map((item) => [item.id, item.name] as const));
  const categoryOf = new Map(items.map((item) => [item.id, item.categoryId ?? ''] as const));
  const categoryIds = [
    ...new Set(items.map((item) => item.categoryId).filter((id) => id !== null)),
  ];
  const categoryNames =
    categoryIds.length === 0
      ? new Map<string, string>()
      : new Map(
          (
            await db
              .selectFrom('inventoryCategories')
              .select(['id', 'name'])
              .where('id', 'in', categoryIds)
              .execute()
          ).map((category) => [category.id, category.name] as const),
        );

  const ranked = [...now.entries()]
    .filter(([, sold]) => counts(sold))
    .sort(
      ([a, x], [b, y]) =>
        y.revenue - x.revenue ||
        y.pieces - x.pieces ||
        (nameOf.get(a) ?? '').localeCompare(nameOf.get(b) ?? ''),
    )
    .map(([id]) => id);
  const top = ranked.slice(0, REPORT_TOP_ITEMS);
  const rest = new Set(itemIds.filter((id) => !top.includes(id)));

  const itemKey = (itemId: string) => (rest.has(itemId) ? OTHERS : itemId);
  const columnsOf = (
    nowSums: Map<string, Sold>,
    beforeSums: Map<string, Sold>,
    counting: 'sold' | 'sales' = 'sold',
  ): Counted[] => {
    const countOf = (sold: Sold) => (counting === 'sold' ? sold.pieces : sold.sales);
    const cell = (sums: Map<string, Sold>, pick: (sold: Sold) => number | null) =>
      new Map([...sums].map(([key, sold]) => [key, pick(sold)] as const));
    const profitOf = (sold: Sold) => (sold.cost === null ? null : sold.revenue - sold.cost);
    const marginOf = (sold: Sold) => permille(profitOf(sold), sold.revenue);
    // A total that leaves out an unpriced part would not add up to the rows above it: none.
    const totalOf = (sums: Map<string, Sold>, pick: (sold: Sold) => number) =>
      [...sums.values()].some((sold) => sold.cost === null)
        ? null
        : [...sums.values()].reduce((sum, sold) => sum + pick(sold), 0);
    const column = (id: ReportColumnId, unit: ReportColumn['unit']): ReportColumn => ({
      id,
      unit,
      compares: true,
    });
    const columns: Counted[] = [];
    if (readsMoney) {
      columns.push(
        {
          column: column(counting, 'count'),
          now: cell(nowSums, countOf),
          before: cell(beforeSums, countOf),
        },
        {
          column: column('income', 'rupiah'),
          now: cell(nowSums, (sold) => sold.revenue),
          before: cell(beforeSums, (sold) => sold.revenue),
        },
      );
    }
    if (readsCost) {
      // A part sold before its buy price was filled in has no cost yet: its row shows none, nor does
      // the total, as Beranda asks for the price ("Isi harga beli").
      const marginTotal = (sums: Map<string, Sold>) =>
        permille(
          totalOf(sums, (sold) => sold.revenue - (sold.cost ?? 0)),
          totalOf(sums, (sold) => sold.revenue),
        );
      columns.push(
        {
          column: column('cost', 'rupiah'),
          now: cell(nowSums, (sold) => sold.cost),
          before: cell(beforeSums, (sold) => sold.cost),
          total: totalOf(nowSums, (sold) => sold.cost ?? 0),
          totalBefore: totalOf(beforeSums, (sold) => sold.cost ?? 0),
        },
        {
          column: column('profit', 'rupiah'),
          now: cell(nowSums, profitOf),
          before: cell(beforeSums, profitOf),
          total: totalOf(nowSums, (sold) => sold.revenue - (sold.cost ?? 0)),
          totalBefore: totalOf(beforeSums, (sold) => sold.revenue - (sold.cost ?? 0)),
        },
        {
          column: column('margin', 'permille'),
          now: cell(nowSums, marginOf),
          before: cell(beforeSums, marginOf),
          total: marginTotal(nowSums),
          totalBefore: marginTotal(beforeSums),
        },
      );
    }
    return columns;
  };

  const itemRows = [
    ...top.map((id) => ({ key: id, label: nameOf.get(id) ?? '' })),
    ...([...rest].some((id) => counts(now.get(id)))
      ? [{ key: OTHERS, label: OTHERS, term: 'others' as const }]
      : []),
  ];
  const itemsNow = soldBy(partsNow, (part) => itemKey(part.itemId));
  const itemsBefore = soldBy(partsBefore, (part) => itemKey(part.itemId));

  const categoryKey = (part: SoldPart) => categoryOf.get(part.itemId) || NONE;
  const categoriesNow = soldBy(partsNow, categoryKey);
  const categoriesBefore = soldBy(partsBefore, categoryKey);
  const categoryRows = [...categoriesNow.entries()]
    .filter(([, sold]) => counts(sold))
    .sort(([, x], [, y]) => y.revenue - x.revenue || y.pieces - x.pieces)
    .map(([key]) =>
      key === NONE
        ? { key: NONE, label: NONE, term: 'noCategory' as const }
        : { key, label: categoryNames.get(key) ?? '' },
    );
  return [
    tableOf({
      id: 'items',
      label: { id: 'item', unit: 'text', compares: false },
      rows: itemRows,
      total: itemRows.length > 0,
      columns: columnsOf(itemsNow, itemsBefore),
    }),
    tableOf({
      id: 'categories',
      label: { id: 'category', unit: 'text', compares: false },
      rows: categoryRows,
      total: categoryRows.length > 1,
      columns: columnsOf(categoriesNow, categoriesBefore),
    }),
    ...(readsMoney ? await byWhomAndWhen(db, partsNow, partsBefore, columnsOf) : []),
  ];
}

/** "Per pelanggan", "Per kasir" and "Per jam": the same sales, by who bought, who sold and when. */
async function byWhomAndWhen(
  db: TenantDb,
  partsNow: readonly SoldPart[],
  partsBefore: readonly SoldPart[],
  columnsOf: (now: Map<string, Sold>, before: Map<string, Sold>, counting: 'sales') => Counted[],
): Promise<ReportTable[]> {
  const table = (
    id: 'customers' | 'cashiers' | 'hours',
    keyOf: (part: SoldPart) => string,
    rows: readonly { key: string; label: string; term?: ReportTerm }[],
    figures: readonly ReportColumnId[],
  ): ReportTable => {
    // A row with nothing sold in a period counts as nothing there, not as unknown.
    const countedBy = (parts: readonly SoldPart[]) =>
      new Map([...rows.map((row) => [row.key, NOTHING] as const), ...soldBy(parts, keyOf)]);
    return tableOf({
      id,
      label: { id: LABELS[id], unit: 'text', compares: false },
      rows,
      total: rows.length > 1,
      columns: columnsOf(countedBy(partsNow), countedBy(partsBefore), 'sales').filter((one) =>
        figures.includes(one.column.id),
      ),
    });
  };
  /** The rows with a sale or a return in the period, most money taken first. */
  const rankedBy = (keyOf: (part: SoldPart) => string) =>
    [...soldBy(partsNow, keyOf)]
      .filter(([, sold]) => counts(sold))
      .sort(([a, x], [b, y]) => y.revenue - x.revenue || y.sales - x.sales || a.localeCompare(b))
      .map(([key]) => key);

  // Sales to no named customer are one row of their own, wherever they rank.
  const customerOf = (part: SoldPart) => part.sale?.customerId ?? NONE;
  const customers = rankedBy(customerOf).filter((key) => key !== NONE);
  const named = new Set(customers.slice(0, REPORT_TOP_ITEMS));
  const customerNames = await namesOf(db, 'repairCustomers', [...named]);
  const customerKey = (part: SoldPart) => {
    const key = customerOf(part);
    return key === NONE || named.has(key) ? key : OTHERS;
  };
  const cashierOf = (part: SoldPart) => part.sale?.soldBy ?? NONE;
  const cashiers = rankedBy(cashierOf).filter((key) => key !== NONE);
  const cashierNames = await namesOf(db, 'users', cashiers);

  // A quiet hour between the first sale and the last still shows, so the day reads whole.
  const busy = partsNow
    .filter((part) => part.revenue !== 0 || part.saleId !== null)
    .map((part) => Number(storeHour(part.at)));
  const first = busy.reduce((least, hour) => Math.min(least, hour), 24);
  const last = busy.reduce((most, hour) => Math.max(most, hour), -1);
  const hours = Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => {
    const key = String(first + index).padStart(2, '0');
    return { key, label: '' };
  });

  const kept = ['sales', 'income', 'cost', 'profit'] as const;
  return [
    table(
      'customers',
      customerKey,
      rankedBy(customerKey).map((key) =>
        key === NONE
          ? { key, label: NONE, term: 'noCustomer' as const }
          : key === OTHERS
            ? { key, label: OTHERS, term: 'otherCustomers' as const }
            : { key, label: customerNames.get(key) ?? '' },
      ),
      kept,
    ),
    table(
      'cashiers',
      cashierOf,
      cashiers.map((key) => ({ key, label: cashierNames.get(key) ?? '' })),
      kept,
    ),
    table('hours', (part) => storeHour(part.at), hours, ['sales', 'income']),
  ];
}

const LABELS = { customers: 'customer', cashiers: 'person', hours: 'hour' } as const;

async function namesOf(
  db: TenantDb,
  table: 'repairCustomers' | 'users',
  ids: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.selectFrom(table).select(['id', 'name']).where('id', 'in', ids).execute();
  return new Map(rows.map((row) => [row.id, row.name] as const));
}
