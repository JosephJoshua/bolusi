// The price list read as a counter quotes from it: one repair type at a time, one row per set of
// phones, and the grades side by side as price columns ("Samsung Galaxy A12 · Original 450.000 ·
// KW 275.000"), so a customer weighing Original against KW sees both prices on one line.
import type { PriceRow } from './price-rows.js';

/** One line of the grid: the phones, and the row that prices each grade for them. */
export interface PriceGridLine {
  /** The phones, compared without case or order, so the same phones meet on one line. */
  readonly key: string;
  readonly models: PriceRow['models'];
  /** By grade id; `null` is the row for any grade. */
  readonly prices: ReadonlyMap<string | null, PriceRow>;
}

export interface PriceGrid {
  /** The price columns, in the business's grade order; a row for any grade comes last. */
  readonly grades: readonly (string | null)[];
  readonly lines: readonly PriceGridLine[];
}

export function phonesKey(models: PriceRow['models']): string {
  return JSON.stringify(
    models.map((m) => `${m.brand.trim()} ${m.model.trim()}`.toLowerCase()).sort(),
  );
}

/** The grades with a price, each once, in the business's order; a row for any grade comes last. */
export function gradesInOrder(
  used: Iterable<string | null>,
  gradeOrder: readonly string[],
): readonly (string | null)[] {
  const at = (grade: string | null): number => {
    if (grade === null) return Number.MAX_SAFE_INTEGER;
    const i = gradeOrder.indexOf(grade);
    return i === -1 ? gradeOrder.length : i;
  };
  return [...new Set(used)].sort((a, b) => at(a) - at(b) || String(a).localeCompare(String(b)));
}

/**
 * The rows of one repair type as a grid, in the order the rows came (the list's order, or how well
 * a search matched): a line sits where its first row did.
 */
export function priceGrid(
  rows: readonly PriceRow[],
  repairType: string,
  gradeOrder: readonly string[],
): PriceGrid {
  const lines = new Map<
    string,
    { models: PriceRow['models']; prices: Map<string | null, PriceRow> }
  >();
  const used = new Set<string | null>();
  for (const row of rows) {
    if (row.repairType !== repairType) continue;
    const key = phonesKey(row.models);
    const line = lines.get(key) ?? { models: row.models, prices: new Map() };
    // A second row for the same phones and grade is a mistake the owner's sheet refuses; the first
    // one read stands.
    if (!line.prices.has(row.grade)) line.prices.set(row.grade, row);
    lines.set(key, line);
    used.add(row.grade);
  }
  return {
    grades: gradesInOrder(used, gradeOrder),
    lines: [...lines].map(([key, line]) => ({ key, ...line })),
  };
}

/** How many grid lines each repair type has, for the type tabs. */
export function linesByType(rows: readonly PriceRow[]): ReadonlyMap<string, number> {
  const keys = new Map<string, Set<string>>();
  for (const row of rows) {
    const set = keys.get(row.repairType) ?? new Set<string>();
    set.add(phonesKey(row.models));
    keys.set(row.repairType, set);
  }
  return new Map([...keys].map(([type, set]) => [type, set.size]));
}
