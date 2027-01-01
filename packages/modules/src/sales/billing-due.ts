// "Perlu ditagih" (owner decision 2027-01-01, product-scope.md "Customers to bill"): which customers
// who owe are to be billed today, and in what order. One rule for the query, the made-up store and
// the screens. Days are the store's (WIT).
import { dayClock, storeDay } from '../repair/reminders.js';

import { DAY_MS } from './constants.js';

/** A debt is billed from this many days before it falls due. */
const BILL_BEFORE_DUE_DAYS = 3;
/** One with no due date, from this many days after it was made. */
const BILL_NO_DUE_AFTER_DAYS = 7;
/** A customer billed who still owes comes back after this many days, unless they named a day. */
const BILL_AGAIN_DAYS = 7;
/** The furthest off a customer may promise to pay. */
export const MAX_PROMISE_DAYS = 60;

export type BillingKind = 'sent' | 'promised';

/** One thing a customer owes, as the bill lists it (`customerBill`). */
export interface BilledDebt {
  readonly documentId: string;
  readonly documentKind: string;
  readonly documentLabel: string;
  readonly balance: number;
  /** When it was made. */
  readonly since: number;
  /** Null for what has no due date. */
  readonly dueOn: number | null;
}

/** A bill sent or a promise, as kept (`SalesBillingsTable`). */
export interface BillingEntry {
  readonly kind: BillingKind;
  readonly promisedOn: number | null;
  readonly madeBy: string;
  readonly madeAt: number;
}

export interface BillingStanding {
  /** What the list goes by and says first: of the debts to bill today, the one to bill longest. */
  readonly oldest: BilledDebt;
  /** The last bill sent for what they owe now; null when none was. */
  readonly sent: BillingEntry | null;
  /** When they promised to pay what they owe now, and who noted it; null when they named no day. */
  readonly promise: BillingPromise | null;
  /** The promised day has passed and a debt it was made for is still to be billed. */
  readonly broken: boolean;
  /** To be billed today. */
  readonly due: boolean;
}

/** A promise that names a day. */
export interface BillingPromise extends BillingEntry {
  readonly promisedOn: number;
}

const dayOf = (at: number): number => storeDay(at, dayClock(at).offsetMs);

/** The first day a debt is billed. */
const billedFrom = (debt: BilledDebt): number =>
  debt.dueOn === null
    ? dayOf(debt.since) + BILL_NO_DUE_AFTER_DAYS
    : dayOf(debt.dueOn) - BILL_BEFORE_DUE_DAYS;

/** The last of one kind, in the order given: the query reads them oldest first. */
function last(history: readonly BillingEntry[], kind: BillingKind): BillingEntry | null {
  return history.filter((entry) => entry.kind === kind).at(-1) ?? null;
}

const namesDay = (entry: BillingEntry | null): entry is BillingPromise =>
  entry !== null && entry.promisedOn !== null;

/**
 * Where one customer stands; null when they owe nothing. Bills and promises from before the oldest
 * debt still open were about debts paid since, so they say nothing of it. A promise is for what was
 * owed when it was made: it holds back no later debt, and is broken only by one that is to be billed.
 */
export function billingStanding(
  debts: readonly BilledDebt[],
  history: readonly BillingEntry[],
  now: number,
): BillingStanding | null {
  const ordered = [...debts].sort((a, b) => billedFrom(a) - billedFrom(b));
  const first = ordered[0];
  if (first === undefined) return null;
  const since = Math.min(...debts.map((debt) => debt.since));
  const current = history.filter((entry) => entry.madeAt >= since);
  const sent = last(current, 'sent');
  const lastPromise = last(current, 'promised');
  const promise = namesDay(lastPromise) ? lastPromise : null;
  const today = dayOf(now);
  // A bill sent after the promise, on its day or later, has answered it: the days count again.
  const waiting =
    promise !== null &&
    (sent === null ||
      current.indexOf(sent) < current.indexOf(promise) ||
      dayOf(sent.madeAt) < dayOf(promise.promisedOn));
  const promisedFor = (debt: BilledDebt): boolean =>
    promise !== null && debt.since <= promise.madeAt;
  const backOn = (debt: BilledDebt): number =>
    Math.max(
      billedFrom(debt),
      waiting && promisedFor(debt)
        ? dayOf(promise.promisedOn)
        : sent === null
          ? 0
          : dayOf(sent.madeAt) + BILL_AGAIN_DAYS,
    );
  const toBill = ordered.filter((debt) => backOn(debt) <= today);
  return {
    oldest: toBill[0] ?? first,
    sent,
    promise,
    broken:
      promise !== null &&
      dayOf(promise.promisedOn) < today &&
      ordered.some((debt) => promisedFor(debt) && billedFrom(debt) <= today),
    due: toBill.length > 0,
  };
}

/** Broken promises first, then the debt to bill longest. */
export function billingOrder(
  a: Pick<BillingStanding, 'broken' | 'oldest'>,
  b: Pick<BillingStanding, 'broken' | 'oldest'>,
): number {
  return (
    Number(b.broken) - Number(a.broken) ||
    billedFrom(a.oldest) - billedFrom(b.oldest) ||
    a.oldest.since - b.oldest.since
  );
}

/** Whether a customer may promise `promisedOn` at `now`: from today, at most `MAX_PROMISE_DAYS` off. */
export function promiseDayOk(promisedOn: number, now: number): boolean {
  const ahead = dayOf(promisedOn) - dayOf(now);
  return ahead >= 0 && ahead <= MAX_PROMISE_DAYS;
}

/** The last day that can be promised. */
export function lastPromiseDay(now: number): number {
  return now + MAX_PROMISE_DAYS * DAY_MS;
}
