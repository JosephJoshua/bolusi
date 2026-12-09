/** The most cells that stack one per row rather than leave one alone under rows of two. */
const STACK_MAX = 3;

/**
 * How many equal cells to a row: the most that keep every label on one line, then evened out so a
 * last row is not left with a lone cell: the rows balanced (5 → 3 + 2, not 4 + 1), fewer columns
 * (10 → 2 × 5), or, from two across, a stack (3 → one per row).
 * Platform-free, so the phone's `OptionGrid` and the PC's `ChipGrid` pick their columns alike.
 */
export function gridColumns(width: number, widestCell: number, count: number, gap: number): number {
  let columns = 1;
  for (let c = count; c > 1; c -= 1) {
    if ((width - (c - 1) * gap) / c >= widestCell) {
      columns = c;
      break;
    }
  }
  const rows = Math.ceil(count / columns);
  const even = Math.ceil(count / rows);
  // A lone cell under full rows looks unfinished. Fewer columns when one ends without it (10 → 5 × 2,
  // not 3 + 3 + 3 + 1); two across with one left over (3 → 2 + 1) stacks instead, one per row, but
  // only for a short set: seven brands as 2 + 2 + 2 + 1 beat a column of seven full-width cells.
  if (count > even && count % even === 1) {
    for (let c = even - 1; c > 1; c -= 1) if (count % c !== 1) return c;
    if (even === 2 && count <= STACK_MAX) return 1;
  }
  return even;
}
