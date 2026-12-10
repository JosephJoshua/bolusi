// Pembukuan › Laba rugi: what the stores earned over the days, line by line, beside the days
// before, as Beranda's card counts it (ai/profit.ts) for any period. Several stores read together
// are one business: what a Gudang earned on harga kirim from another of them is not profit until
// the parts are used or sold. Parts whose buy price is not known yet are listed apart. Needs the buy
// prices (`inventory.read_cost`).
import type { ReportTable } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { PROFIT_LINES, type ProfitLine } from '@bolusi/modules/money';

import { storeProfits } from '../ai/profit.js';
import { tableOf, type Period, type ReportScope } from './tables.js';

/** The stores whose Laba rugi the person reads, and whether they are counted as one business. */
export async function profitStores(
  scope: ReportScope,
): Promise<{ readonly ids: string[]; readonly combined: boolean }> {
  const costSet = await scope.readable(INVENTORY_PERMISSION.readCost);
  const ids = scope.storeIds.filter((id) => costSet.has(id));
  return { ids, combined: ids.length > 1 };
}

interface Summed {
  readonly lines: Map<ProfitLine, number>;
  readonly unpriced: Map<string, number>;
}

export async function summed(
  db: TenantDb,
  ids: readonly string[],
  combined: boolean,
  period: Period,
): Promise<Summed> {
  const lines = new Map<ProfitLine, number>(PROFIT_LINES.map((line) => [line, 0]));
  const unpriced = new Map<string, number>();
  for (const profit of (await storeProfits(db, ids, period, { combined })).values()) {
    for (const line of PROFIT_LINES) lines.set(line, lines.get(line)! + profit.lines[line]);
    for (const [itemId, pieces] of profit.unpricedItems) {
      unpriced.set(itemId, (unpriced.get(itemId) ?? 0) + pieces);
    }
  }
  return { lines, unpriced };
}

/** Laba rugi: one row per line that moved in either period, the profit as the total. */
export async function profitReport(db: TenantDb, scope: ReportScope): Promise<ReportTable[]> {
  const { ids, combined } = await profitStores(scope);
  if (ids.length === 0) return [];
  const now = await summed(db, ids, combined, scope.now);
  const before = await summed(db, ids, combined, scope.before);
  const shown = PROFIT_LINES.filter(
    (line) => now.lines.get(line) !== 0 || before.lines.get(line) !== 0,
  );
  const profit = tableOf({
    id: 'profit',
    label: { id: 'line', unit: 'text', compares: false },
    rows: shown.map((line) => ({ key: line, label: '', term: `line.${line}` as const })),
    total: true,
    columns: [
      {
        column: { id: 'amount', unit: 'rupiah', compares: true },
        now: now.lines,
        before: before.lines,
      },
    ],
  });
  const tables: ReportTable[] = [
    {
      ...profit,
      total: profit.total === null ? null : { ...profit.total, term: 'netProfit' },
    },
  ];
  if (now.unpriced.size > 0) {
    const names = new Map(
      (
        await db
          .selectFrom('inventoryItems')
          .select(['id', 'name'])
          .where('id', 'in', [...now.unpriced.keys()])
          .execute()
      ).map((item) => [item.id, item.name] as const),
    );
    const items = [...now.unpriced.keys()].sort(
      (a, b) =>
        now.unpriced.get(b)! - now.unpriced.get(a)! ||
        (names.get(a) ?? '').localeCompare(names.get(b) ?? ''),
    );
    tables.push(
      tableOf({
        id: 'unpriced',
        label: { id: 'item', unit: 'text', compares: false },
        rows: items.map((id) => ({ key: id, label: names.get(id) ?? '' })),
        total: false,
        columns: [
          {
            column: { id: 'pieces', unit: 'count', compares: false },
            now: now.unpriced,
          },
        ],
      }),
    );
  }
  return tables;
}
