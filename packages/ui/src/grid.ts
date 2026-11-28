/**
 * How many equal cells to a row: the most that keep every label on one line, then evened out so a
 * last row is not left with a lone cell when the rows could be balanced (5 → 3 + 2, not 4 + 1).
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
  return Math.ceil(count / rows);
}
