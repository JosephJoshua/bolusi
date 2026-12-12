// Laporan › Penjualan: what the counter sold, part by part and by category, and what each kept
// after its cost at the store's moving average, the same cost Laba rugi counts as goods sold.
// Money taken needs Kas (`money.read`); cost and profit need the buy prices (`inventory.read_cost`).
import type { ReportColumn, ReportColumnId, ReportTable } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { MONEY_PERMISSION } from '@bolusi/modules/money';

import { costedMovements } from '../ai/profit.js';
import { permille, tableOf, type Counted, type Period, type ReportScope } from './tables.js';

/** The parts a table names one by one; the rest are added up as "Lainnya". */
export const REPORT_TOP_ITEMS = 30;

/** What a row of the report adds up: pieces and money taken, and the cost of the priced pieces. */
interface Sold {
  pieces: number;
  revenue: number;
  /** Cost of the pieces, null once any of them has no cost yet. */
  cost: number | null;
}

async function soldBy(
  db: TenantDb,
  moneyIds: readonly string[],
  costIds: readonly string[],
  period: Period,
): Promise<Map<string, Sold>> {
  const out = new Map<string, Sold>();
  const at = (itemId: string): Sold => {
    const one = out.get(itemId) ?? { pieces: 0, revenue: 0, cost: 0 };
    out.set(itemId, one);
    return one;
  };
  if (moneyIds.length > 0) {
    const lines = await db
      .selectFrom('salesSaleLines as l')
      .innerJoin('salesSales as s', 's.id', 'l.saleId')
      .select(['l.saleId', 'l.itemId', 'l.qty', 'l.unitPrice', 's.total'])
      .where('s.storeId', 'in', [...moneyIds])
      .where('s.cancelledAt', 'is', null)
      .where('s.soldAt', '>=', String(period.fromMs))
      .where('s.soldAt', '<', String(period.beforeMs))
      .orderBy('l.saleId')
      .orderBy('l.position')
      .execute();
    const sales = new Map<string, typeof lines>();
    for (const line of lines) sales.set(line.saleId, [...(sales.get(line.saleId) ?? []), line]);
    for (const saleLines of sales.values()) {
      const values = saleLines.map((line) => line.qty * Number(line.unitPrice));
      // What the sale took off its lines (discount, paket savings, cash rounding) is shared out, so
      // each part counts what was charged for it, as Laba rugi does.
      const off = values.reduce((sum, value) => sum + value, 0) - Number(saleLines[0]!.total);
      const shares =
        off >= 0
          ? discountShares(off, values)
          : discountShares(-off, values).map((share) => -share);
      saleLines.forEach((line, index) => {
        const one = at(line.itemId);
        one.pieces += line.qty;
        one.revenue += values[index]! - shares[index]!;
      });
    } // Pieces brought back ("Retur barang") in the period come off, at what the return gave back,
    // as Laba rugi takes them off sales when they came back.
    const back = await db
      .selectFrom('salesReturnLines as rl')
      .innerJoin('salesReturns as r', 'r.id', 'rl.returnId')
      .innerJoin('salesSaleLines as l', (join) =>
        join.onRef('l.saleId', '=', 'rl.saleId').onRef('l.itemId', '=', 'rl.itemId'),
      )
      .innerJoin('salesSales as s', 's.id', 'rl.saleId')
      .select(['r.id', 'r.amount', 'rl.itemId', 'rl.qty', 'l.unitPrice'])
      .where('s.storeId', 'in', [...moneyIds])
      .where('s.cancelledAt', 'is', null)
      .where('r.returnedAt', '>=', String(period.fromMs))
      .where('r.returnedAt', '<', String(period.beforeMs))
      .orderBy('r.id')
      .orderBy('rl.itemId')
      .execute();
    const returns = new Map<string, typeof back>();
    for (const line of back) returns.set(line.id, [...(returns.get(line.id) ?? []), line]);
    for (const returnLines of returns.values()) {
      const values = returnLines.map((line) => line.qty * Number(line.unitPrice));
      const shares = discountShares(Number(returnLines[0]!.amount), values);
      returnLines.forEach((line, index) => {
        const one = at(line.itemId);
        one.pieces -= line.qty;
        one.revenue -= shares[index]!;
      });
    }
  }
  for (const moved of await costedMovements(db, costIds, period, ['sold'], null)) {
    const one = at(moved.itemId);
    one.cost = one.cost === null || moved.value === null ? null : one.cost - moved.value;
  }
  return out;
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

/** Penjualan: the parts sold most by money taken, then every category. */
export async function salesReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const moneySet = await scope.readable(MONEY_PERMISSION.read);
  const costSet = await scope.readable(INVENTORY_PERMISSION.readCost);
  const moneyIds = scope.storeIds.filter((id) => moneySet.has(id));
  const costIds = scope.storeIds.filter((id) => costSet.has(id));
  if (moneyIds.length === 0 && costIds.length === 0) return [];
  // Cost only beside the money it was sold for: in a store whose Kas the person cannot read, a cost
  // alone would say nothing about profit.
  const both = costIds.filter((id) => moneySet.has(id));
  const now = await soldBy(db, moneyIds, both, scope.now);
  const before = await soldBy(db, moneyIds, both, scope.before);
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
    .filter(([, sold]) => sold.pieces !== 0 || sold.revenue !== 0)
    .sort(
      ([a, x], [b, y]) =>
        y.revenue - x.revenue ||
        y.pieces - x.pieces ||
        (nameOf.get(a) ?? '').localeCompare(nameOf.get(b) ?? ''),
    )
    .map(([id]) => id);
  const top = ranked.slice(0, REPORT_TOP_ITEMS);
  const rest = new Set(itemIds.filter((id) => !top.includes(id)));

  /** The figures of rows built from groups of parts. */
  const grouped = (sums: Map<string, Sold>, keyOf: (itemId: string) => string) => {
    const out = new Map<string, Sold>();
    for (const [itemId, sold] of sums) {
      const key = keyOf(itemId);
      const one = out.get(key) ?? { pieces: 0, revenue: 0, cost: 0 };
      one.pieces += sold.pieces;
      one.revenue += sold.revenue;
      one.cost = one.cost === null || sold.cost === null ? null : one.cost + sold.cost;
      out.set(key, one);
    }
    return out;
  };
  const OTHERS = 'others';
  const itemKey = (itemId: string) => (rest.has(itemId) ? OTHERS : itemId);
  const columnsOf = (nowSums: Map<string, Sold>, beforeSums: Map<string, Sold>): Counted[] => {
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
          column: column('sold', 'count'),
          now: cell(nowSums, (sold) => sold.pieces),
          before: cell(beforeSums, (sold) => sold.pieces),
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
    ...([...rest].some((id) => (now.get(id)?.pieces ?? 0) !== 0)
      ? [{ key: OTHERS, label: OTHERS, term: 'others' as const }]
      : []),
  ];
  const itemsNow = grouped(now, itemKey);
  const itemsBefore = grouped(before, itemKey);

  const categoryKey = (itemId: string) => categoryOf.get(itemId) ?? '';
  const categoriesNow = grouped(now, categoryKey);
  const categoriesBefore = grouped(before, categoryKey);
  const categoryRows = [...categoriesNow.entries()]
    .filter(([, sold]) => sold.pieces !== 0 || sold.revenue !== 0)
    .sort(([, x], [, y]) => y.revenue - x.revenue || y.pieces - x.pieces)
    .map(([key]) =>
      key === ''
        ? { key: 'none', label: 'none', term: 'noCategory' as const }
        : { key, label: categoryNames.get(key) ?? '' },
    );
  const renone = (sums: Map<string, Sold>) =>
    new Map([...sums].map(([key, sold]) => [key === '' ? 'none' : key, sold] as const));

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
      columns: columnsOf(renone(categoriesNow), renone(categoriesBefore)),
    }),
  ];
}
