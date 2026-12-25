// The rows of a supplier's price list (docs/ai.md, "Files in a question"): which of the business's
// goods each names, by the shared rule (core search/goods.ts), and the price its cell says.
export { goodsMatcher, type GoodsMatch, type OwnGoods } from '@bolusi/core';

const TIMES: Readonly<Record<string, number>> = {
  rb: 1_000,
  ribu: 1_000,
  k: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
};
const MONEY =
  /^@?\s*(?:rp\.?|idr)?\s*(\d{1,3}(?: \d{3})+|\d+(?:[.,]\d+)*)\s*(rb|ribu|k|jt|juta)?\s*(?:[.,]?-+)?\s*(?:\/\s*\p{L}+|nett?)?\s*[*;]*$/iu;

/**
 * The rupiah a cell of a price column says: "Rp 1.250.000,-", "450rb", "185000", "12500.5"; null when
 * it says none. `inThousands`: the column leaves the last three zeros out.
 */
export function rupiahIn(cell: string, inThousands = false): number | null {
  const said = MONEY.exec(cell.normalize('NFKC').trim());
  if (said === null) return null;
  const digits = said[1]!.replaceAll(' ', '');
  const marks = new Set(digits.replace(/\d/g, ''));
  // Marks between groups of three are thousands; a last one before other digits is the decimals.
  const last = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','));
  const grouped = /^\d{1,3}(?:[.,]\d{3})+$/.test(digits) && marks.size === 1 && !/^0/.test(digits);
  const plain =
    last < 0 || grouped
      ? digits.replace(/[.,]/g, '')
      : `${digits.slice(0, last).replace(/[.,]/g, '')}.${digits.slice(last + 1)}`;
  const unit = said[2]?.toLowerCase();
  const value = Math.round(
    Number(plain) * (unit === undefined ? (inThousands ? 1_000 : 1) : TIMES[unit]!),
  );
  return Number.isSafeInteger(value) && value > 0 && value <= 10_000_000_000 ? value : null;
}
