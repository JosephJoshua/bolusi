// Pembukuan › Laba rugi: what the stores earned over the days, line by line, beside the days
// before, as Beranda's card counts it (ai/profit.ts) for any period. Several stores read together
// are one business: what a Gudang earned on harga kirim from another of them is not profit until
// the parts are used or sold. Parts whose buy price is not known yet are listed apart. Needs the buy
// prices (`inventory.read_cost`).
import type { ReportRow, ReportTable, ReportTerm } from '@bolusi/schemas';
import type { TenantDb } from '@bolusi/db-server';
import { INVENTORY_PERMISSION } from '@bolusi/modules/inventory';
import { PAY_PERMISSION } from '@bolusi/modules/pay';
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

/**
 * Whether the person sees pay (Gaji) in every store the report reads. Where they do not, pay is
 * counted in Biaya toko (`payInCosts`), so the profit stays whole and nobody's pay shows apart.
 */
export async function seesPay(scope: ReportScope): Promise<boolean> {
  const set = await scope.readable(PAY_PERMISSION.read);
  return scope.storeIds.every((id) => set.has(id));
}

/** Each pay row, and the row it is counted in for someone who does not see pay. */
const PAY_ROWS: ReadonlyMap<ReportTerm, ReportTerm> = new Map([
  ['line.salaries', 'line.costs'],
  ['flow.salaries', 'flow.costs'],
]);

function added(a: readonly (number | null)[], b: readonly (number | null)[]): (number | null)[] {
  return a.map((value, at) =>
    value === null && b[at] === null ? null : (value ?? 0) + (b[at] ?? 0),
  );
}

/** The tables with every pay row counted in its costs row (Laba rugi, Arus kas, neraca saldo). */
export function payInCosts(tables: readonly ReportTable[]): ReportTable[] {
  return tables.map((table) => {
    let rows: ReportRow[] = [...table.rows];
    for (const [pay, costs] of PAY_ROWS) {
      const payRow = rows.find((row) => row.term === pay);
      if (payRow === undefined) continue;
      const costsRow = rows.find((row) => row.term === costs);
      rows =
        costsRow === undefined
          ? rows.map((row) =>
              row === payRow
                ? { ...row, key: row.key.replace('salaries', 'costs'), term: costs }
                : row,
            )
          : rows.flatMap((row) =>
              row === payRow
                ? []
                : row === costsRow
                  ? [
                      {
                        ...row,
                        values: added(row.values, payRow.values),
                        before: added(row.before, payRow.before),
                      },
                    ]
                  : [row],
            );
    }
    return { ...table, rows };
  });
}

/**
 * Laba rugi with the pay that reached a closed month late (`late`, now and in the period before)
 * counted in Biaya toko instead of Koreksi bulan lalu, whose records would show it apart.
 */
export function latePayInCosts(
  tables: readonly ReportTable[],
  late: { readonly now: number; readonly before: number },
): ReportTable[] {
  return tables.map((table) => {
    if (table.id !== 'profit') return table;
    const known = table.rows.find((row) => row.term === 'line.correction');
    // With no correction beside it, the one of the period before is in its total alone.
    const before = known?.before[0] == null ? 0 : late.before;
    if (late.now === 0 && before === 0) return table;
    const move = (row: ReportRow, sign: 1 | -1): ReportRow => ({
      ...row,
      values: added(row.values, [sign * late.now]),
      before: before === 0 ? row.before : added(row.before, [sign * before]),
    });
    const blank = (key: ProfitLine | 'correction'): ReportRow => ({
      key,
      label: '',
      term: `line.${key}`,
      values: [0],
      before: [key === 'correction' ? null : 0],
    });
    const rows = [...table.rows];
    if (!rows.some((row) => row.term === 'line.costs')) {
      const next = rows.findIndex(
        (row) => PROFIT_LINES.indexOf(row.key as ProfitLine) > PROFIT_LINES.indexOf('costs'),
      );
      const last = rows.findIndex((row) => row.term === 'line.correction');
      rows.splice(next >= 0 ? next : last >= 0 ? last : rows.length, 0, blank('costs'));
    }
    if (known === undefined) rows.push(blank('correction'));
    return {
      ...table,
      rows: rows
        .map((row) =>
          row.term === 'line.costs'
            ? move(row, 1)
            : row.term === 'line.correction'
              ? move(row, -1)
              : row,
        )
        .filter(
          (row) =>
            row.term !== 'line.correction' || row.values[0] !== 0 || (row.before[0] ?? 0) !== 0,
        ),
    };
  });
}

/** Laba rugi's lines with pay counted in Biaya toko, for someone who does not see pay. */
export function linesWithPayInCosts(
  lines: Readonly<Record<ProfitLine, number>>,
): Record<ProfitLine, number> {
  return { ...lines, costs: lines.costs + lines.salaries, salaries: 0 };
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
