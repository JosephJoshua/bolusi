// What an owner can do about the cash forecast (forecast.ts): the few steps that bring the most, each
// with what it is worth. Pure and without a model, so Tanya AI and the page say the same.
//
// When the money will run short, a step's worth is what it adds to the lowest day, so a step that
// comes too late to help is not offered. When it will not, only money lying still is pointed out.
import {
  addDays,
  cashForecast,
  type Forecast,
  type ForecastInput,
  type KnownOut,
} from './forecast.js';

export const ADVICE_KINDS = ['pickup', 'owing', 'bill', 'owner', 'stock', 'idle'] as const;
export type AdviceKind = (typeof ADVICE_KINDS)[number];

export interface Advice {
  readonly kind: AdviceKind;
  /** What it can bring in, or keep until the lowest day has passed; `bill`: what the bill is. */
  readonly amount: number;
  /**
   * Alone it covers what is missing: down to nothing when the money runs out, else to "Batas aman".
   * False when nothing is missing.
   */
  readonly closes: boolean;
  /** Phones waiting, customers owing, or kinds of parts lying still. */
  readonly count?: number;
  /** `bill`: the one to ask more time for. */
  readonly billId?: string;
  /** The day to wait until: money kept in until the forecast rises again. */
  readonly until?: string;
}

export interface AdviceFacts {
  /** Finished servisan still in the shop and not paid in full. */
  readonly pickup: { readonly amount: number; readonly count: number };
  /** What customers still owe otherwise (Bayar nanti, bon). */
  readonly owing: { readonly amount: number; readonly count: number };
  /** Parts nothing happened to for 90 days, at what they cost. */
  readonly idle: { readonly amount: number; readonly count: number };
}

/** The most steps said at once: more is a list to work through. */
const ADVICE_MAX = 3;
/** Amounts smaller than this are not worth a step. */
const WORTH_SAYING = 100_000;
/** How much longer a supplier is asked to wait. */
export const BILL_MORE_DAYS = 14;

type Step = Omit<Advice, 'closes'>;

/** A step, and what it adds to the lowest day. */
interface Weighed {
  readonly step: Step;
  readonly adds: number;
}

/** The bill whose supplier, asked to wait, adds the most to the lowest day. */
function bestBill(input: ForecastInput, forecast: Forecast): Weighed | null {
  let best: { readonly bill: KnownOut; readonly adds: number } | null = null;
  for (const bill of input.known) {
    if (bill.kind !== 'bill' || bill.dueOn > forecast.lowest.day) continue;
    const from = bill.dueOn < input.today ? input.today : bill.dueOn;
    const later = cashForecast({
      ...input,
      known: input.known.map((one) =>
        one === bill ? { ...bill, dueOn: addDays(from, BILL_MORE_DAYS) } : one,
      ),
    });
    const adds = later.lowest.left - forecast.lowest.left;
    if (adds > (best?.adds ?? 0)) best = { bill, adds };
  }
  if (best === null) return null;
  const { bill, adds } = best;
  const from = bill.dueOn < input.today ? input.today : bill.dueOn;
  return {
    step: {
      kind: 'bill',
      amount: bill.amount,
      billId: bill.id,
      until: addDays(from, BILL_MORE_DAYS),
    },
    adds,
  };
}

/** What holding back `kind` until the money is lowest keeps in. */
function heldBack(forecast: Forecast, kind: 'owner' | 'stock'): Step {
  const amount = forecast.causes.find((one) => one.kind === kind)?.amount ?? 0;
  return { kind, amount, until: forecast.lowest.day };
}

/** The steps to offer, the most useful first. */
export function cashAdvice(
  input: ForecastInput,
  forecast: Forecast,
  facts: AdviceFacts,
): readonly Advice[] {
  const lying: readonly Step[] = [
    { kind: 'pickup', ...facts.pickup },
    { kind: 'owing', ...facts.owing },
    { kind: 'idle', ...facts.idle },
  ];
  const { short } = forecast;
  // Without an estimate, no money known to come in does not mean that none will.
  if (short === null || !forecast.ready) {
    return lying
      .filter((step) => step.amount >= WORTH_SAYING)
      .sort((a, b) => b.amount - a.amount)
      .slice(0, ADVICE_MAX)
      .map((step) => ({ ...step, closes: false }));
  }
  const bill = bestBill(input, forecast);
  const held = [...lying, heldBack(forecast, 'owner'), heldBack(forecast, 'stock')];
  const weighed: readonly Weighed[] = [
    ...held.map((step) => ({ step, adds: step.amount })),
    ...(bill === null ? [] : [bill]),
  ];
  // Past the gap a step brings no more, so of two that close it the easier comes first.
  const ease = ({ step }: Weighed): number => ADVICE_KINDS.indexOf(step.kind);
  // What the headline says is missing: with nothing left, "Batas aman" comes after.
  const { left } = forecast.lowest;
  const missing = left < 0 ? -left : short.gap;
  // Parts nobody bought for 90 days will not all be sold in time: last, and never enough alone.
  const slow = ({ step }: Weighed): number => (step.kind === 'idle' ? 1 : 0);
  const helps = ({ adds }: Weighed): number => Math.min(adds, short.gap);
  return weighed
    .filter(({ adds }) => adds >= WORTH_SAYING)
    .sort((a, b) => slow(a) - slow(b) || helps(b) - helps(a) || ease(a) - ease(b))
    .slice(0, ADVICE_MAX)
    .map(({ step, adds }) => ({ ...step, closes: step.kind !== 'idle' && adds >= missing }));
}
