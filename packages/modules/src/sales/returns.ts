// "Retur barang": what of a sale comes off for pieces brought back. One sum for the command, the
// rule and the screens, so the figure the counter sees is the one the server accepts.
//
// A sale's discount is shared over its pieces: each returned piece takes back its price less its
// share, rounded to the store's cash step so the drawer can give it back. Worked out on everything
// returned so far, so several returns of one sale add up to its total exactly once all of it is
// back, with no rupiah lost or gained to rounding.
//
// A Paket's saving holds only while all of its items stay with the buyer (owner decision
// 2026-12-12, as POS systems treat bundles): the pieces kept from a Paket that is no longer whole
// cost their own prices, so a refund is what was paid less what is kept at those prices, never
// below nothing. Then each return gives back its target less what earlier returns already gave.
//
// A piece of a Paket swapped for another option of its product at the same price keeps the Paket
// whole (Joseph 2026-12-26): it comes back at its own price, which the new piece costs, and the new
// sale carries the saving. Bringing the new piece back then breaks the Paket like any other. Once
// every piece of a sale is swapped, what it cost is less than its pieces at their own prices: the
// new sale takes that rest of the saving off itself (`swapSaving`).
//
// Goods are never worth more than what is still billed for them: once an owner lowered or gave back
// part of the sale, only the rest comes off, and pieces past that come back at nothing.
import { storeDayBounds, zUuid } from '@bolusi/schemas';
import { z } from 'zod';

import type { ApprovalSubject } from '../approvals/kinds.js';

import { cashRounding } from './cash-rounding.js';
import { MAX_SALE_LINES, MAX_SALE_QTY } from './constants.js';
import { MAX_PAKET_NAME } from './paket.js';

export interface ReturnableLine {
  readonly itemId: string;
  readonly qty: number;
  readonly unitPrice: number;
}

/** A Paket a sale applied, with its items as they stood when it sold. */
export interface ReturnablePaket {
  readonly count: number;
  /** Whole rupiah one of it saved. */
  readonly saving: number;
  /** Empty when its items are not known any more: its saving then stays. */
  readonly items: readonly { readonly itemId: string; readonly qty: number }[];
}

/** Pieces of a sale swapped for as many of the same product at the same price ("Tukar barang"). */
export const zKeptPieces = z
  .array(
    z
      .object({
        itemId: zUuid,
        /** The item taken instead. */
        by: zUuid,
        qty: z.number().int().min(1).max(MAX_SALE_QTY),
      })
      .strict(),
  )
  .min(1)
  .max(2 * MAX_SALE_LINES);
export type KeptPieces = z.infer<typeof zKeptPieces>[number];

/** How swaps changed what a sale's pakets hold on. */
export interface SaleSwaps {
  /** Its pieces swapped for the same product: still in their paket. */
  readonly kept: readonly KeptPieces[];
  /** The pakets of the sale its own pieces were swapped from, as long as they are whole there. */
  readonly carried: readonly (ReturnablePaket & { readonly name: string })[];
}

/** What a new sale takes off itself so the pieces swapped into it cost no more than before. */
export const zSwapSaving = z
  .object({
    /** The pakets it is the saving of. */
    name: z.string().trim().min(1).max(MAX_PAKET_NAME),
    saving: z.number().int().min(1),
  })
  .strict();
export type SwapSaving = z.infer<typeof zSwapSaving>;

export const NO_SWAPS: SaleSwaps = { kept: [], carried: [] };

/** A line of the goods taken instead of pieces brought back. */
export interface TakenLine extends ReturnableLine {
  /** The product it is an option of; null for an item without options. */
  readonly productId: string | null;
}

/** Which of the pieces brought back keep their paket, for the goods taken instead of them. */
export function keptPieces(
  sale: {
    readonly lines: readonly ReturnableLine[];
    readonly pakets: readonly ReturnablePaket[];
    readonly swaps: SaleSwaps;
  },
  back: readonly { readonly itemId: string; readonly qty: number }[],
  taken: readonly ReturnableLine[],
  productOf: (itemId: string) => string | null,
): KeptPieces[] {
  if ([...sale.pakets, ...sale.swaps.carried].every((paket) => paket.saving === 0)) return [];
  const free = new Map<string, number>();
  for (const line of taken) free.set(line.itemId, (free.get(line.itemId) ?? 0) + line.qty);
  const priceOf = new Map(sale.lines.map((line) => [line.itemId, line.unitPrice]));
  const kept: KeptPieces[] = [];
  for (const { itemId, qty } of back) {
    let left = qty;
    for (const one of taken) {
      const count = Math.min(left, free.get(one.itemId) ?? 0);
      if (count === 0 || one.unitPrice !== priceOf.get(itemId)) continue;
      if (!sameProduct(itemId, one.itemId, productOf)) continue;
      kept.push({ itemId, by: one.itemId, qty: count });
      free.set(one.itemId, free.get(one.itemId)! - count);
      left -= count;
    }
  }
  return kept;
}

/** The same item, or another option of its product. */
export function sameProduct(
  a: string,
  b: string,
  productOf: (itemId: string) => string | null,
): boolean {
  return a === b || (productOf(a) !== null && productOf(a) === productOf(b));
}

/** The pieces gone from a sale's pakets: those brought back, less those that keep their paket. */
function goneFrom(
  returned: ReadonlyMap<string, number>,
  kept: readonly KeptPieces[],
): ReadonlyMap<string, number> {
  const gone = new Map(returned);
  for (const { itemId, qty } of kept) {
    gone.set(itemId, Math.max(0, (gone.get(itemId) ?? 0) - qty));
  }
  return gone;
}

/**
 * The pakets a new sale carries for the pieces it gave in a swap: those of the sale `from` that are
 * whole only because of `here`, the pieces swapped into it, each with the new pieces that hold it.
 */
export function carriedPakets(
  from: {
    readonly lines: readonly ReturnableLine[];
    readonly pakets: readonly (ReturnablePaket & { readonly name: string })[];
    readonly swaps: SaleSwaps;
    readonly returned: ReadonlyMap<string, number>;
  },
  here: readonly KeptPieces[],
): SaleSwaps['carried'] {
  const pakets = [...from.pakets, ...from.swaps.carried].filter((paket) => paket.saving > 0);
  const { kept } = from.swaps;
  const held = wholePakets(from.lines, pakets, goneFrom(from.returned, kept));
  const gone = new Map(goneFrom(from.returned, kept));
  for (const { itemId, qty } of here) gone.set(itemId, (gone.get(itemId) ?? 0) + qty);
  const without = wholePakets(from.lines, pakets, gone);
  const pool = here.map((one) => ({ ...one }));
  return pakets.flatMap(({ name, saving, items }, i) =>
    Array.from({ length: Math.max(0, held[i]! - without[i]!) }, () => {
      const mine = new Map<string, number>();
      for (const item of items) {
        let want = item.qty;
        for (const one of pool.filter(({ itemId }) => itemId === item.itemId)) {
          const count = Math.min(want, one.qty);
          one.qty -= count;
          want -= count;
          if (count > 0) mine.set(one.by, (mine.get(one.by) ?? 0) + count);
        }
      }
      return {
        name,
        count: 1,
        saving,
        items: [...mine].map(([itemId, qty]) => ({ itemId, qty })),
      };
    }).filter((paket) => paket.items.length > 0),
  );
}

/** How many of each paket are still whole among the pieces the buyer keeps, in the sale's order. */
function wholePakets(
  lines: readonly ReturnableLine[],
  pakets: readonly ReturnablePaket[],
  returned: ReadonlyMap<string, number>,
): number[] {
  const left = new Map(
    lines.map((line) => [
      line.itemId,
      line.qty - Math.min(returned.get(line.itemId) ?? 0, line.qty),
    ]),
  );
  return pakets.map((paket) => {
    const whole =
      paket.items.length === 0
        ? paket.count
        : Math.min(
            paket.count,
            ...paket.items.map((item) => Math.floor((left.get(item.itemId) ?? 0) / item.qty)),
          );
    for (const item of paket.items) {
      left.set(item.itemId, (left.get(item.itemId) ?? 0) - item.qty * whole);
    }
    return whole;
  });
}

/** The savings of the pakets still whole among the pieces the buyer keeps. */
function heldSaving(
  lines: readonly ReturnableLine[],
  pakets: readonly ReturnablePaket[],
  returned: ReadonlyMap<string, number>,
): number {
  const whole = wholePakets(lines, pakets, returned);
  return pakets.reduce((sum, paket, i) => sum + whole[i]! * paket.saving, 0);
}

/**
 * The pakets this return leaves no longer whole, and what of their saving stops holding: shown at
 * the counter so a smaller refund says why.
 */
export function paketsBroken(
  sale: {
    readonly lines: readonly ReturnableLine[];
    readonly pakets?: readonly (ReturnablePaket & { readonly name: string })[] | undefined;
    readonly swaps?: SaleSwaps | undefined;
  },
  before: ReadonlyMap<string, number>,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
): { readonly names: readonly string[]; readonly saving: number } {
  const { kept, carried } = sale.swaps ?? NO_SWAPS;
  const own = (sale.pakets ?? []).filter((paket) => paket.saving > 0);
  const after = new Map(before);
  for (const line of lines) after.set(line.itemId, (after.get(line.itemId) ?? 0) + line.qty);
  // Everything back: the whole of what was paid comes back, nothing is lost to a paket of its own.
  const all = sale.lines.every((line) => (after.get(line.itemId) ?? 0) >= line.qty);
  const pakets = all ? carried : [...own, ...carried];
  if (pakets.length === 0) return { names: [], saving: 0 };
  const was = wholePakets(sale.lines, pakets, goneFrom(before, kept));
  const now = wholePakets(sale.lines, pakets, goneFrom(after, kept));
  // A paket brought back whole loses nothing: its own price comes back.
  const back = wholePakets(
    sale.lines.map((line) => ({
      ...line,
      qty: lines.reduce((sum, one) => (one.itemId === line.itemId ? sum + one.qty : sum), 0),
    })),
    pakets,
    new Map(),
  );
  const broken = was.map((count, i) =>
    Math.max(0, count - now[i]! - (carried.includes(pakets[i]!) ? 0 : back[i]!)),
  );
  const names = [...new Set(pakets.filter((_, i) => broken[i]! > 0).map((paket) => paket.name))];
  const saving = pakets.reduce((sum, paket, i) => sum + broken[i]! * paket.saving, 0);
  return saving > 0 ? { names, saving } : { names: [], saving: 0 };
}

/**
 * What a sale with pakets gives back for `returned` pieces: what was paid less what the kept pieces
 * cost, each paket's saving only while it is whole. The discount and rounding stay shared by value.
 */
function worthWithPakets(
  lines: readonly ReturnableLine[],
  pakets: readonly ReturnablePaket[],
  total: number,
  returned: ReadonlyMap<string, number>,
  step: number,
  kept: readonly KeptPieces[],
  /** The sale as it was billed: the most its pieces are worth. */
  billed: number,
): number {
  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  if (subtotal <= 0) return 0;
  const back = (line: ReturnableLine) => Math.min(returned.get(line.itemId) ?? 0, line.qty);
  const held = heldSaving(lines, pakets, goneFrom(returned, kept));
  if (lines.every((line) => back(line) === line.qty)) return Math.min(billed, total + held);
  // The total before any paket saving: the lines less the discount, with the rounding.
  const base = total + pakets.reduce((sum, paket) => sum + paket.count * paket.saving, 0);
  const keptValue = lines.reduce((sum, line) => sum + (line.qty - back(line)) * line.unitPrice, 0);
  const exact = Math.max(0, total - (Math.round((keptValue * base) / subtotal) - held));
  return Math.min(billed, exact + cashRounding(exact, step));
}

/**
 * What `returned` pieces (by item) are worth of a sale that cost `total` for these lines: to the
 * nearest `step` (the store's cash step), and the whole total once every piece is back.
 */
function worth(
  lines: readonly ReturnableLine[],
  total: number,
  returned: ReadonlyMap<string, number>,
  step: number,
): number {
  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  if (subtotal <= 0) return 0;
  const back = (line: ReturnableLine) => Math.min(returned.get(line.itemId) ?? 0, line.qty);
  if (lines.every((line) => back(line) === line.qty)) return total;
  const value = lines.reduce((sum, line) => sum + back(line) * line.unitPrice, 0);
  const exact = Math.round((value * total) / subtotal);
  return Math.min(total, exact + cashRounding(exact, step));
}

/**
 * The amount this return takes off the sale, after what its earlier returns already gave back, at
 * the cash step in force at the store when it is returned: a step changed between returns still
 * gives back the whole total once every piece is back. Never more than is still billed (`left`).
 */
export function returnAmount(
  sale: {
    readonly total: number;
    /** What is still billed on the sale: its charge less everything taken off it so far. */
    readonly left: number;
    readonly lines: readonly ReturnableLine[];
    readonly pakets?: readonly ReturnablePaket[] | undefined;
    readonly swaps?: SaleSwaps | undefined;
  },
  before: ReadonlyMap<string, number>,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
  step: number,
  /** What the sale's earlier returns already gave back. */
  refunded: number,
  /** Of these pieces, those swapped for the same product. */
  keptNow: readonly KeptPieces[] = [],
): number {
  const after = new Map(before);
  for (const line of lines) after.set(line.itemId, (after.get(line.itemId) ?? 0) + line.qty);
  const { kept, carried } = sale.swaps ?? NO_SWAPS;
  const pakets = [...(sale.pakets ?? []), ...carried].filter((paket) => paket.saving > 0);
  // What the pakets it carries saved was taken off the sale they came from, not off this one.
  const total = sale.total - carried.reduce((sum, paket) => sum + paket.count * paket.saving, 0);
  const target =
    pakets.length > 0
      ? worthWithPakets(sale.lines, pakets, total, after, step, [...kept, ...keptNow], sale.total)
      : worth(sale.lines, sale.total, after, step);
  return Math.max(0, Math.min(target - refunded, sale.left));
}

/**
 * The saving a sale cannot give back for its last pieces, swapped for the same product, as it was
 * never charged there: the new sale takes it off instead. Null when nothing is left to carry.
 */
export function swapSaving(
  sale: {
    readonly total: number;
    readonly lines: readonly ReturnableLine[];
    readonly pakets: readonly (ReturnablePaket & { readonly name: string })[];
    readonly swaps: SaleSwaps;
  },
  before: ReadonlyMap<string, number>,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
  keptNow: readonly KeptPieces[],
): SwapSaving | null {
  if (keptNow.length === 0) return null;
  const after = new Map(before);
  for (const line of lines) after.set(line.itemId, (after.get(line.itemId) ?? 0) + line.qty);
  if (sale.lines.some((line) => (after.get(line.itemId) ?? 0) < line.qty)) return null;
  const { kept, carried } = sale.swaps;
  const pakets = [...sale.pakets, ...carried].filter((paket) => paket.saving > 0);
  const whole = wholePakets(sale.lines, pakets, goneFrom(after, [...kept, ...keptNow]));
  const held = pakets.reduce((sum, paket, i) => sum + whole[i]! * paket.saving, 0);
  const saving = held - carried.reduce((sum, paket) => sum + paket.count * paket.saving, 0);
  if (saving <= 0) return null;
  const names = new Set(pakets.filter((_, i) => whole[i]! > 0).map((paket) => paket.name));
  return { name: [...names].join(', ').slice(0, MAX_PAKET_NAME).trim(), saving };
}

/**
 * Where a return's or cancel's amount goes: first off what the customer still owes on bon, the rest
 * back to them. The counter's screen and the approver's note split it the same way.
 */
export function returnSplit(amount: number, owed: number): { reduces: number; refunds: number } {
  const reduces = Math.max(0, Math.min(owed, amount));
  return { reduces, refunds: amount - reduces };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether `at` is within `days` of a sale made at `soldAt`: the return days without an owner, or an
 * item's warranty.
 */
export function withinReturnDays(soldAt: number, at: number, days: number): boolean {
  return at <= warrantyEnds(soldAt, days);
}

/**
 * The last moment of a warranty of `days` on a sale made at `soldAt`: the end of that store day, so
 * the date the customer is told holds until the store closes.
 */
export function warrantyEnds(soldAt: number, days: number): number {
  return storeDayBounds(soldAt + days * DAY_MS).end - 1;
}

/** What a cancel takes back: each line's pieces less those returned before. */
export function standingPieces(
  sold: readonly { readonly itemId: string; readonly qty: number }[],
  returned: (itemId: string) => number,
): { readonly itemId: string; readonly qty: number }[] {
  return sold
    .map(({ itemId, qty }) => ({ itemId, qty: qty - returned(itemId) }))
    .filter((line) => line.qty > 0);
}

/** A sale's number and the asked-for pieces by the names they sold under, for an approver. */
export function saleSubjectOf(
  saleNumber: string,
  sold: readonly { readonly itemId: string; readonly name: string }[],
  asked: readonly { readonly itemId: string; readonly qty: number; readonly damaged?: boolean }[],
  party: { readonly customer: string | null; readonly owed: number } = { customer: null, owed: 0 },
): ApprovalSubject {
  return {
    label: saleNumber,
    customer: party.customer,
    owed: party.owed,
    lines: asked.map((line) => ({
      name: sold.find((one) => one.itemId === line.itemId)?.name ?? '',
      qty: line.qty,
      damaged: line.damaged === true,
    })),
  };
}
