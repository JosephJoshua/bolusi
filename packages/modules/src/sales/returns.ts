// "Retur barang": what of a sale comes off for pieces brought back. One sum for the command, the
// rule and the screens, so the figure the counter sees is the one the server accepts.
//
// A sale's discount is shared over its pieces: each returned piece takes back its price less its
// share. Worked out on everything returned so far, so several returns of one sale add up to its
// total exactly once all of it is back, with no rupiah lost or gained to rounding.
import type { ApprovalSubject } from '../approvals/kinds.js';

export interface ReturnableLine {
  readonly itemId: string;
  readonly qty: number;
  readonly unitPrice: number;
}

/** What `returned` pieces (by item) are worth of a sale that cost `total` for these lines. */
function worth(
  lines: readonly ReturnableLine[],
  total: number,
  returned: ReadonlyMap<string, number>,
): number {
  const subtotal = lines.reduce((sum, line) => sum + line.qty * line.unitPrice, 0);
  if (subtotal <= 0) return 0;
  const value = lines.reduce(
    (sum, line) => sum + Math.min(returned.get(line.itemId) ?? 0, line.qty) * line.unitPrice,
    0,
  );
  return Math.round((value * total) / subtotal);
}

/** The amount this return takes off the sale, after the pieces already returned before it. */
export function returnAmount(
  sale: { readonly total: number; readonly lines: readonly ReturnableLine[] },
  before: ReadonlyMap<string, number>,
  lines: readonly { readonly itemId: string; readonly qty: number }[],
): number {
  const after = new Map(before);
  for (const line of lines) after.set(line.itemId, (after.get(line.itemId) ?? 0) + line.qty);
  return worth(sale.lines, sale.total, after) - worth(sale.lines, sale.total, before);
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
