// Bon on the cart, the same on the phone and the PC: a named customer with a bon limit may leave
// part or all of the sale owing. The amount starts at everything still due after the payments typed,
// which cover the rest; it must fit what is left of their limit after what they already owe here. The server
// judges the sale against the limit alone (rules.ts, `requireBonAllowed`); a customer pushed over it
// by two offline sales shows in Perlu dicek. A customer with bon past its due date gets no new bon
// here until it is paid; the server shows them in Perlu dicek rather than refusing, since a payment
// taken on another phone offline may not have reached it yet.

/** What the counter set for bon: off, or on with an amount (null = everything not paid now). */
export interface BonDraft {
  readonly on: boolean;
  readonly amount: number | null;
}

export const NO_BON: BonDraft = { on: false, amount: null };

/** The customer's bon terms here, as `customerTerms` reads them. */
export interface BonTerms {
  readonly bonLimit: number;
  readonly bonOwed: number;
  /** Of what they owe, what is past its due date. */
  readonly bonOverdue: number;
}

/**
 * Where bon stands: not offered (no named customer with a limit), held back (bon past its due
 * date), off, fine, more than is still due, more than the room left on the limit, or nothing typed.
 */
export type BonStatus =
  'unavailable' | 'overdue' | 'off' | 'ok' | 'tooLarge' | 'overRoom' | 'empty';

export interface BonState {
  readonly status: BonStatus;
  /** What the sale leaves owing now: the amount when fine, else 0. */
  readonly applied: number;
  /** What the customer may still take on bon here; null when bon is not offered. */
  readonly room: number | null;
  /** The amount as it stands: typed, or everything not paid now. */
  readonly amount: number;
}

export function bonState(
  draft: BonDraft,
  terms: BonTerms | null,
  hasPhone: boolean,
  /** The total less what a QR already took; null while prices load. */
  due: number | null,
  /** An owner or Manajer may still give bon past its due date, warned (Perlu dicek lists it). */
  overdueAllowed = false,
  /** The payments typed beside it: with no amount set, only the rest goes on bon. */
  typed = 0,
): BonState {
  const room =
    terms === null || !hasPhone || terms.bonLimit <= 0
      ? null
      : Math.max(0, terms.bonLimit - terms.bonOwed);
  const amount = draft.amount ?? Math.min(Math.max(0, (due ?? 0) - typed), room ?? 0);
  const none = { applied: 0, room, amount };
  if (room === null) return { status: 'unavailable', ...none };
  if (terms !== null && terms.bonOverdue > 0 && !overdueAllowed) {
    return { status: 'overdue', ...none };
  }
  if (!draft.on) return { status: 'off', ...none };
  if (amount <= 0) return { status: 'empty', ...none };
  if (due !== null && amount > due) return { status: 'tooLarge', ...none };
  if (amount > room) return { status: 'overRoom', ...none };
  return { status: 'ok', applied: amount, room, amount };
}
