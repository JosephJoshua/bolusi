// The price list in a servisan's price: each picked repair's row for the phone (its grade's row, else
// the row for any grade), the lines an intake starts from, and the floor a priced servisan's charges
// keep to. The device and the server judge the floor with these same functions (repair rules).
import type { QuoteLineDraft } from './flows.js';
import type { PriceRow } from './price-rows.js';

/** The row that prices this repair at this grade: the grade's own, else the one for any grade. */
export function listedRow<T extends Pick<PriceRow, 'repairType' | 'grade'>>(
  rows: readonly T[],
  repairType: string,
  grade: string | null,
): T | null {
  const ofType = rows.filter((row) => row.repairType === repairType);
  return (
    (grade === null ? undefined : ofType.find((row) => row.grade === grade)) ??
    ofType.find((row) => row.grade === null) ??
    null
  );
}

/** A picked repair as the list prices it. */
export interface ListedLine {
  readonly repairType: string;
  /** The repair and its grade, `type|grade`: the line it fills is marked with it. */
  readonly key: string;
  readonly description: string;
  readonly amount: number;
  /** A repair done in grades is mostly its part; any other is the store's work. */
  readonly kind: 'part' | 'labour';
}

export interface PickedRepair {
  readonly repairType: string;
  readonly grade: string | null;
  /** "Ganti layar (Original)", as the servisan names it. */
  readonly title: string;
  readonly graded: boolean;
}

/** The picked repairs the list has a price for, in the order they were picked. */
export function listedLines(
  rows: readonly PriceRow[],
  picked: readonly PickedRepair[],
): ListedLine[] {
  return picked.flatMap((repair) => {
    const row = listedRow(rows, repair.repairType, repair.grade);
    return row === null
      ? []
      : [
          {
            repairType: repair.repairType,
            key: `${repair.repairType}|${repair.grade ?? ''}`,
            description: repair.title,
            amount: row.amount,
            kind: repair.graded ? ('part' as const) : ('labour' as const),
          },
        ];
  });
}

/**
 * The lines with the list's lines in: a line the list filled stays as the counter left it while its
 * repair is still picked at that grade, one for a newly picked repair (or grade) joins, one for a
 * repair no longer picked goes. The counter's own lines stay after the list's; an empty one goes once the list has lines.
 */
export function withListedLines(
  lines: readonly QuoteLineDraft[],
  listed: readonly ListedLine[],
): QuoteLineDraft[] {
  const own = lines.filter(
    (line) =>
      line.listed === undefined &&
      (listed.length === 0 || line.description.trim() !== '' || line.amount !== 0),
  );
  const filled = listed.map(
    (item) =>
      lines.find((line) => line.listed === item.key) ?? {
        kind: item.kind,
        description: item.description,
        amount: item.amount,
        listed: item.key,
      },
  );
  return [...filled, ...own];
}

/** Whether `withListedLines` would change nothing, so a draft is not rewritten for nothing. */
export function sameLines(a: readonly QuoteLineDraft[], b: readonly QuoteLineDraft[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (line, i) =>
        line.kind === b[i]!.kind &&
        line.description === b[i]!.description &&
        line.amount === b[i]!.amount &&
        line.listed === b[i]!.listed,
    )
  );
}

/** What the list asks for these repairs together. */
export function listFloor(listed: readonly Pick<ListedLine, 'amount'>[]): number {
  return listed.reduce((sum, line) => sum + line.amount, 0);
}

/**
 * Whether a priced servisan charges less than the list: its parts and labour (signed amounts above
 * zero) come to less than the list's price for its repairs. A price is lowered only by a discount
 * line, which the discount permission and its limits govern; a servisan at Rp 0 waits for its price.
 */
export function belowList(amounts: readonly number[], floor: number): boolean {
  const charges = amounts.reduce((sum, amount) => (amount > 0 ? sum + amount : sum), 0);
  return charges > 0 && charges < floor;
}
