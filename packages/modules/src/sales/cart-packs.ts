// A cart line counted in the item's pack ("Dus" of 12, its "Satuan beli"): ten boxes are typed as
// 10, not 120. Only the counting: the line keeps its pieces, at the price of each, and so do the
// stock, the sale and its struk (owner's list of 2026-12-26). A cheaper price by the box is a Paket.
import { formatNumber } from '@bolusi/i18n';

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
  /** The pieces it held before it was switched to packs, until its count changes. */
  readonly before?: number | undefined;
}

type Counted = Omit<PackedLine, 'name'>;

/** The pack a line counts in now; null in pieces, as after one more piece was scanned onto it. */
export function countedIn(line: Counted): ItemPack | null {
  return line.inPacks === true && line.pack !== null && line.qty % line.pack.size === 0
    ? line.pack
    : null;
}

/** How a line is counted, as the cart keeps it. */
interface LineCounting {
  readonly qty: number;
  readonly inPacks: boolean;
  readonly before: number | undefined;
}

/**
 * A line holding `qty` pieces from now on. Once it is not whole packs it counts in pieces, and stays
 * so whatever it comes to later (205 is typed over 20): only `inUnit` turns packs on.
 */
export function withPieces(line: Counted, qty: number): LineCounting {
  return {
    qty,
    inPacks: countedIn(line) !== null && countedIn({ ...line, qty }) !== null,
    before: undefined,
  };
}

/**
 * A line counted in `unit` from now on. Pieces that fill no whole pack are made up to the next one,
 * never dropped, and going back to pieces gives the count there was before.
 */
export function inUnit(line: Counted, unit: LineUnit): LineCounting {
  const { qty, pack } = line;
  if (unit === 'piece' || pack === null) {
    return { qty: line.before ?? qty, inPacks: false, before: undefined };
  }
  if (countedIn(line) !== null) return { qty, inPacks: true, before: line.before };
  const packs = Math.min(Math.ceil(qty / pack.size), Math.floor(MAX_SALE_QTY / pack.size));
  const whole = packs * pack.size;
  return { qty: whole, inPacks: true, before: whole === qty ? undefined : qty };
}

export interface LineCount {
  /** What the count field shows, and the most it takes. */
  readonly value: number;
  readonly max: number;
  readonly label: string;
  /** The pieces a typed count comes to. */
  readonly pieces: (count: number) => number;
  /** "10 Dus = 120 pcs", with the pieces there were if switching to Dus changed them; null in pieces. */
  readonly total: string | null;
  readonly unit: LineUnit;
  /** "Pcs" or "Dus isi 12"; empty for an item with no pack, or one too big for a line. */
  readonly units: readonly { readonly value: LineUnit; readonly label: string }[];
}

function packTotal({ qty, before }: PackedLine, pack: ItemPack): string {
  const values = {
    qty: formatNumber(qty / pack.size),
    pack: pack.name,
    pieces: formatNumber(qty),
  };
  // One piece is what every line starts with: nobody counted it.
  return before === undefined || before === 1
    ? tsales('sales.pack.total', values)
    : tsales('sales.pack.totalBefore', { ...values, before: formatNumber(before) });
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
    total: counted === null ? null : packTotal(line, counted),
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
