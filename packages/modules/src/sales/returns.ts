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
// Goods are never worth more than what is still billed for them: once an owner lowered or gave back
// part of the sale, only the rest comes off, and pieces past that come back at nothing.
import { storeDayBounds } from '@bolusi/schemas';

import type { ApprovalSubject } from '../approvals/kinds.js';

import { cashRounding } from './cash-rounding.js';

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
  },
  before: ReadonlyMap<string, number>,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
): { readonly names: readonly string[]; readonly saving: number } {
  const pakets = (sale.pakets ?? []).filter((paket) => paket.saving > 0);
  if (pakets.length === 0) return { names: [], saving: 0 };
  const after = new Map(before);
  for (const line of lines) after.set(line.itemId, (after.get(line.itemId) ?? 0) + line.qty);
  // Everything back: the whole of what was paid comes back, nothing is lost to a paket.
  if (sale.lines.every((line) => (after.get(line.itemId) ?? 0) >= line.qty)) {
    return { names: [], saving: 0 };
  }
  const was = wholePakets(sale.lines, pakets, before);
  const now = wholePakets(sale.lines, pakets, after);
  // A paket brought back whole loses nothing: its own price comes back.
  const back = wholePakets(
    sale.lines.map((line) => ({
      ...line,
      qty: lines.reduce((sum, one) => (one.itemId === line.itemId ? sum + one.qty : sum), 0),
    })),
    pakets,
    new Map(),
  );
  const broken = was.map((count, i) => Math.max(0, count - now[i]! - back[i]!));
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
): number {
  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  if (subtotal <= 0) return 0;
  const back = (line: ReturnableLine) => Math.min(returned.get(line.itemId) ?? 0, line.qty);
  if (lines.every((line) => back(line) === line.qty)) return total;
  // The total before any paket saving: the lines less the discount, with the rounding.
  const base = total + pakets.reduce((sum, paket) => sum + paket.count * paket.saving, 0);
  const keptValue = lines.reduce((sum, line) => sum + (line.qty - back(line)) * line.unitPrice, 0);
  const kept = Math.round((keptValue * base) / subtotal) - heldSaving(lines, pakets, returned);
  const exact = Math.max(0, total - kept);
  return Math.min(total, exact + cashRounding(exact, step));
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
  },
  before: ReadonlyMap<string, number>,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
  step: number,
  /** What the sale's earlier returns already gave back. */
  refunded: number,
): number {
  const after = new Map(before);
  for (const line of lines) after.set(line.itemId, (after.get(line.itemId) ?? 0) + line.qty);
  const pakets = (sale.pakets ?? []).filter((paket) => paket.saving > 0);
  const target =
    pakets.length > 0
      ? worthWithPakets(sale.lines, pakets, sale.total, after, step)
      : worth(sale.lines, sale.total, after, step);
  return Math.max(0, Math.min(target - refunded, sale.left));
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
