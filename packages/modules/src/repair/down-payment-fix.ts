// What fixing a recorded down payment does to the payments taken: one plan, read by the command, the
// approval that counts and names it, the practice store and the form. More paid is only the rest,
// recorded through the method it came by. Less comes off the payment that was wrong: with several
// methods used, whoever fixes it says which, so bank money is never booked into the drawer.
import type { ApprovalSubject } from '../approvals/kinds.js';
import { CASH_ACCOUNT, SYSTEM_ACCOUNT } from '../money/constants.js';
import type { RepairRefusal } from './rules.js';

/** A payment on the servisan that still counts, oldest first. */
export interface LivePayment {
  readonly id: string;
  readonly account: string | null;
  readonly amount: number;
}

export type DownPaymentFix<Entry extends LivePayment> =
  | { readonly kind: 'add'; readonly amount: number; readonly account: string | null }
  | {
      readonly kind: 'replace';
      readonly voiding: readonly Entry[];
      /**
       * The payment recorded instead, null when nothing is left of them. `replaces` is the voided
       * one it takes the place of, through the same account; null through another, and through a
       * deposit, whose money goes back to it before the right amount is taken out.
       */
      readonly paying: {
        readonly amount: number;
        readonly account: string | null;
        readonly replaces: Entry | null;
      } | null;
    }
  /** Paid by several methods, and the wrong one is not said (`unsaid`) or holds too little. */
  | { readonly kind: 'unsaid' }
  | { readonly kind: 'short'; readonly through: number };

/** What each method paid, in the order it was first used. */
export function paidThroughEach(
  live: readonly LivePayment[],
): readonly { readonly account: string | null; readonly amount: number }[] {
  const each = new Map<string | null, number>();
  for (const { account, amount } of live) each.set(account, (each.get(account) ?? 0) + amount);
  return [...each].map(([account, amount]) => ({ account, amount }));
}

/** `account` undefined: the one the payments came by. */
export function downPaymentFix<Entry extends LivePayment>(
  live: readonly Entry[],
  to: { readonly amount: number; readonly account?: string | null | undefined },
): DownPaymentFix<Entry> {
  const paid = live.reduce((sum, { amount }) => sum + amount, 0);
  const each = paidThroughEach(live);
  const account = to.account === undefined ? (live[0]?.account ?? null) : to.account;
  if (to.amount > paid) return { kind: 'add', amount: to.amount - paid, account };
  if (to.amount === 0) return { kind: 'replace', voiding: live, paying: null };
  if (each.length > 1 && to.account === undefined) return { kind: 'unsaid' };
  const through = each.find((one) => one.account === account)?.amount;
  // It came another way than any recorded: all of it is recorded again through that one.
  if (through === undefined) {
    return {
      kind: 'replace',
      voiding: live,
      paying: { amount: to.amount, account, replaces: null },
    };
  }
  const drop = paid - to.amount;
  if (drop > through) return { kind: 'short', through };
  // Latest first, only as many as the drop needs; the last of them is recorded again with the rest.
  const voiding: Entry[] = [];
  let voided = 0;
  for (const entry of [...live].reverse()) {
    if (entry.account !== account || voided >= drop) continue;
    voiding.push(entry);
    voided += entry.amount;
  }
  const last = voiding.at(-1);
  const rest = voided - drop;
  return {
    kind: 'replace',
    voiding,
    paying:
      rest === 0 || last === undefined
        ? null
        : {
            amount: rest,
            account,
            replaces: account === SYSTEM_ACCOUNT.customerDeposits ? null : last,
          },
  };
}

/**
 * Why a fix cannot be made on the servisan's money as it stands, null when it can. Money already
 * given back would be paid out twice if its payment were recorded again, and once the bill is
 * recorded (a handover taken back) a payment is put right in Kas, one at a time.
 */
export function downPaymentFixRefusal(
  fix: DownPaymentFix<LivePayment>,
  money: { readonly charged: number; readonly refunded: boolean },
): Extract<
  RepairRefusal,
  | 'downPaymentRefunded'
  | 'downPaymentMethodUnsaid'
  | 'downPaymentMethodShort'
  | 'downPaymentCharged'
> | null {
  if (money.refunded) return 'downPaymentRefunded';
  if (fix.kind === 'unsaid') return 'downPaymentMethodUnsaid';
  if (fix.kind === 'short') return 'downPaymentMethodShort';
  if (fix.kind === 'replace' && fix.paying?.replaces != null && money.charged > 0) {
    return 'downPaymentCharged';
  }
  return null;
}

/**
 * What a request to fix a down payment is worth (`ApprovalKind.amount`): every payment voided and
 * `amount` recorded in place of the largest one through the same account. Every version of the app
 * asks and checks a request against this same sum, so it stays; what an approver's limit counts is
 * the plan itself (`fixCounted`).
 */
export function fixAsAsked<Entry extends LivePayment>(
  live: readonly Entry[],
  to: { readonly amount: number; readonly account?: string | null | undefined },
): VoidsOfFix<Entry> {
  const account = to.account === undefined ? (live[0]?.account ?? null) : to.account;
  const replaced =
    to.amount === 0 || account === SYSTEM_ACCOUNT.customerDeposits
      ? undefined
      : live
          .filter((entry) => entry.account === account)
          .reduce<Entry | undefined>(
            (largest, entry) =>
              largest === undefined || entry.amount > largest.amount ? entry : largest,
            undefined,
          );
  return {
    voiding: live,
    ...(replaced === undefined ? {} : { paying: { replaces: replaced.id, amount: to.amount } }),
  };
}

/** A fix as money's `takenOffByVoids` counts it. */
export interface VoidsOfFix<Entry extends LivePayment> {
  readonly voiding: readonly Entry[];
  readonly paying?: { readonly replaces: string; readonly amount: number };
}

/**
 * What the approver's limit counts: the voids `fix` makes, less what is recorded in their place.
 * Null when it voids nothing: more paid takes nothing off.
 */
export function fixCounted<Entry extends LivePayment>(
  fix: DownPaymentFix<Entry>,
): VoidsOfFix<Entry> | null {
  if (fix.kind !== 'replace') return null;
  const { voiding, paying } = fix;
  return paying?.replaces == null
    ? { voiding }
    : { voiding, paying: { replaces: paying.replaces.id, amount: paying.amount } };
}

/** What the approver of a fix reads: the down payment as it was asked against, and the method. */
export function downPaymentSubject(
  before: readonly LivePayment[],
  input: { readonly amount: number; readonly account?: string | undefined },
  /** The name the store gave a method; null for the main drawer's cash. */
  nameOf: (account: string) => string | null,
): NonNullable<ApprovalSubject['downPayment']> {
  const account = input.account ?? before[0]?.account ?? CASH_ACCOUNT;
  return {
    paid: before.reduce((sum, { amount }) => sum + amount, 0),
    account,
    method: nameOf(account),
    moved: !before.some((entry) => (entry.account ?? CASH_ACCOUNT) === account),
  };
}

/** The payments a request was asked against, by its basis (`downPaymentBasis`). */
export function paymentsAskedOf(basis: string): readonly string[] {
  return basis.split('|').slice(TICKET_BASIS_PARTS);
}

export function downPaymentBasis(ticket: string, live: readonly LivePayment[]): string {
  return [ticket, ...live.map((entry) => entry.id)].join('|');
}

/** The parts of the servisan's own basis (`ticketApprovalBasis`), before the payments'. */
const TICKET_BASIS_PARTS = 5;
