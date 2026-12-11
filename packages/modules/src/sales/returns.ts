// "Retur barang": what of a sale comes off for pieces brought back. One sum for the command, the
// rule and the screens, so the figure the counter sees is the one the server accepts.
//
// A sale's discount is shared over its pieces: each returned piece takes back its price less its
// share, rounded to the store's cash step so the drawer can give it back. Worked out on everything
// returned so far, so several returns of one sale add up to its total exactly once all of it is
// back, with no rupiah lost or gained to rounding.
import type { ApprovalSubject } from '../approvals/kinds.js';

import { cashRounding } from './cash-rounding.js';

export interface ReturnableLine {
  readonly itemId: string;
  readonly qty: number;
  readonly unitPrice: number;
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
 * The amount this return takes off the sale, after the pieces already returned before it, at the
 * cash step in force at the store when it is returned.
 */
export function returnAmount(
  sale: { readonly total: number; readonly lines: readonly ReturnableLine[] },
  before: ReadonlyMap<string, number>,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
  step: number,
): number {
  const after = new Map(before);
  for (const line of lines) after.set(line.itemId, (after.get(line.itemId) ?? 0) + line.qty);
  return worth(sale.lines, sale.total, after, step) - worth(sale.lines, sale.total, before, step);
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
  return at - soldAt <= days * DAY_MS;
}

/** The last moment of a warranty of `days` on a sale made at `soldAt`. */
export function warrantyEnds(soldAt: number, days: number): number {
  return soldAt + days * DAY_MS;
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
