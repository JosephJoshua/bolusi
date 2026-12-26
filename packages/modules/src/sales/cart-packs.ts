// A cart line counted in the item's pack ("Dus" of 12, its "Satuan beli"): ten boxes are typed as
// 10, not 120. Only the counting: the line keeps its pieces, at the price of each, and so do the
// stock, the sale and its struk (owner's list of 2026-12-26). A cheaper price by the box is a Paket.
import type { ItemPack } from '../inventory/item-pack.js';
import { MAX_SALE_QTY } from './constants.js';
import { tsales } from './i18n.js';

export type LineUnit = 'piece' | 'pack';

interface PackedLine {
  readonly name: string;
  readonly qty: number;
  /** The item's pack; null for one sold by the piece only. */
  readonly pack: ItemPack | null;
  /** Counted in packs, as the counter chose. */
  readonly inPacks?: boolean | undefined;
}

/** The pack a line counts in now; null in pieces, as after one more piece was scanned onto it. */
export function countedIn(line: Omit<PackedLine, 'name'>): ItemPack | null {
  return line.inPacks === true && line.pack !== null && line.qty % line.pack.size === 0
    ? line.pack
    : null;
}

/** The pieces a line holds once it counts in `unit`: whole packs, one at least. */
export function piecesIn(line: Pick<PackedLine, 'qty' | 'pack'>, unit: LineUnit): number {
  if (unit === 'piece' || line.pack === null) return line.qty;
  const { size } = line.pack;
  return size * Math.max(1, Math.floor(line.qty / size));
}

export interface LineCount {
  /** What the count field shows, and the most it takes. */
  readonly value: number;
  readonly max: number;
  readonly label: string;
  /** The pieces a typed count comes to. */
  readonly pieces: (count: number) => number;
  /** "10 Dus = 120 pcs"; null in pieces. */
  readonly total: string | null;
  readonly unit: LineUnit;
  /** "Pcs" or "Dus isi 12"; empty for an item with no pack, or one too big for a line. */
  readonly units: readonly { readonly value: LineUnit; readonly label: string }[];
}

/** A cart line's count field on both platforms. */
export function lineCount(line: PackedLine): LineCount {
  const { pack } = line;
  const counted = countedIn(line);
  const size = counted?.size ?? 1;
  return {
    value: line.qty / size,
    max: Math.floor(MAX_SALE_QTY / size),
    label:
      counted === null
        ? tsales('sales.checkout.qtyOf', { name: line.name })
        : tsales('sales.pack.qtyOf', { pack: counted.name, name: line.name }),
    pieces: (count) => count * size,
    total:
      counted === null
        ? null
        : tsales('sales.pack.total', {
            qty: line.qty / size,
            pack: counted.name,
            pieces: line.qty,
          }),
    unit: counted === null ? 'piece' : 'pack',
    units:
      pack === null || pack.size > MAX_SALE_QTY
        ? []
        : [
            { value: 'piece', label: tsales('sales.pack.piece') },
            {
              value: 'pack',
              label: tsales('sales.pack.of', { pack: pack.name, size: pack.size }),
            },
          ],
  };
}
