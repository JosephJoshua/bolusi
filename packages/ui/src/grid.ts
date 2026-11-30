/**
 * How many equal cells to a row: the most that keep every label on one line, then evened out so a
 * last row is not left with a lone cell when the rows could be balanced (5 → 3 + 2, not 4 + 1), or
 * when one column fewer ends evenly.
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
  // A lone cell under full rows looks unfinished: one column fewer, when that ends evenly (10 → 5 × 2,
  // not 3 + 3 + 3 + 1).
  if (even > 2 && count % even === 1 && count % (even - 1) !== 1) return even - 1;
  return even;
}
