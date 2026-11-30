// Changing many prices of the list at once: set them all to one amount, or raise or lower each by
// rupiah or by a percentage. Platform-free, so the PC's sheet and the phone read the same rule.
import { MAX_LINE_AMOUNT } from './constants.js';

export type PriceAdjustMode = 'set' | 'raise' | 'lower';
export type PriceAdjustUnit = 'rupiah' | 'percent';

export interface PriceAdjust {
  readonly mode: PriceAdjustMode;
  /** How `value` counts when raising or lowering; ignored when setting. */
  readonly unit: PriceAdjustUnit;
  /** Rupiah, or whole percent. */
  readonly value: number;
}

/** A percentage change lands on whole thousands, as shop prices are said ("Rp 385.000"). */
export const PERCENT_ROUNDING = 1_000;

/** The most a percentage may move a price in one go. */
export const MAX_PERCENT = 100;

/** Whether the change can be applied at all: a value, and a percentage within bounds. */
export function adjustReady(adjust: PriceAdjust): boolean {
  if (!Number.isInteger(adjust.value) || adjust.value <= 0) return false;
  if (adjust.mode !== 'set' && adjust.unit === 'percent') return adjust.value <= MAX_PERCENT;
  return adjust.value <= MAX_LINE_AMOUNT;
}

/** The price after the change; null when it would fall to nothing or past what a price may be. */
export function adjustAmount(amount: number, adjust: PriceAdjust): number | null {
  const { mode, unit, value } = adjust;
  const sign = mode === 'lower' ? -1 : 1;
  const next =
    mode === 'set'
      ? value
      : unit === 'rupiah'
        ? amount + sign * value
        : Math.round((amount * (100 + sign * value)) / 100 / PERCENT_ROUNDING) * PERCENT_ROUNDING;
  return next >= 1 && next <= MAX_LINE_AMOUNT ? next : null;
}

export interface AdjustOutcome<K> {
  /** Each row whose price changes, with its new price. */
  readonly changed: ReadonlyMap<K, number>;
  /** Rows left as they were because the change would take the price below Rp 1 or past the limit. */
  readonly outOfRange: number;
}

/** The change worked out over rows that have a price; a row already at its new price is left out. */
export function adjustPrices<K>(
  rows: Iterable<readonly [K, number]>,
  adjust: PriceAdjust,
): AdjustOutcome<K> {
  const changed = new Map<K, number>();
  let outOfRange = 0;
  for (const [key, amount] of rows) {
    if (amount <= 0) continue;
    const next = adjustAmount(amount, adjust);
    if (next === null) outOfRange += 1;
    else if (next !== amount) changed.set(key, next);
  }
  return { changed, outOfRange };
}
