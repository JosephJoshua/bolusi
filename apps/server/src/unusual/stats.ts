// The arithmetic of the weekly check: how far something is from usual, in spreads of what chance and
// ordinary variation do. Everything here is robust: one odd week never moves what is usual.

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return 0;
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The spread around `middle`, as a standard deviation would be of ordinary values. */
export const spread = (values: readonly number[], middle = median(values)): number =>
  median(values.map((value) => Math.abs(value - middle))) * 1.4826;

export const mean = (values: readonly number[]): number =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

/** Changes of one kind come in bunches, so chance alone moves a share more than coin tosses do. */
const BUNCHED = 1.5;

/** How surely `k` of `n` is a larger share than `usualK` of `usualN` (a signed root of G²). */
export function shareRise(k: number, n: number, usualK: number, usualN: number): number {
  if (n === 0 || usualN === 0) return 0;
  const share = k / n;
  const usual = usualK / usualN;
  const both = (k + usualK) / (n + usualN);
  const part = (seen: number, expected: number): number =>
    seen === 0 ? 0 : seen * Math.log(seen / expected);
  const g2 =
    2 *
    (part(k, n * both) +
      part(n - k, n * (1 - both)) +
      part(usualK, usualN * both) +
      part(usualN - usualK, usualN * (1 - both)));
  return (Math.sign(share - usual) * Math.sqrt(Math.max(0, g2))) / Math.sqrt(BUNCHED);
}

/** A share on the scale where 1% to 2% is as far as 98% to 99%. */
export const logit = (k: number, n: number): number => Math.log((k + 0.5) / (n - k + 0.5));

/** The variance of {@link logit} that chance gives it. */
export const logitNoise = (k: number, n: number): number =>
  BUNCHED * (1 / (k + 0.5) + 1 / (n - k + 0.5));

/** Counts on a scale where the spread chance gives them is 1, however many they are. */
export const steady = (count: number): number => 2 * Math.sqrt(count + 0.375);

export interface Trend {
  /** How surely it goes one way. */
  readonly z: number;
  /** The change over the whole stretch: -0.25 is a quarter less. */
  readonly change: number;
}

/**
 * Whether weekly counts drift one way: the middle of all slopes between two weeks, held against how
 * far weeks stray from it. Weeks that resemble the one before count for less.
 */
export function trendOf(weeks: readonly number[]): Trend {
  const y = weeks.map(steady);
  const slopes: number[] = [];
  for (let i = 0; i < y.length; i += 1) {
    for (let j = i + 1; j < y.length; j += 1) slopes.push((y[j]! - y[i]!) / (j - i));
  }
  const slope = median(slopes);
  const start = median(y.map((value, at) => value - slope * at));
  const strays = y.map((value, at) => value - start - slope * at);
  const stray = Math.max(1, spread(strays));
  const next = strays.slice(1).reduce((sum, value, at) => sum + value * strays[at]!, 0);
  const all = strays.reduce((sum, value) => sum + value * value, 0);
  const alike = all === 0 ? 0 : Math.min(0.7, Math.max(0, next / all));
  const n = y.length;
  const error = stray * Math.sqrt(12 / (n * (n * n - 1))) * Math.sqrt((1 + alike) / (1 - alike));
  const count = (value: number): number => Math.max(0, (value / 2) ** 2 - 0.375);
  const from = count(start);
  const to = count(start + slope * (n - 1));
  // The middle slope strays about 5% more than the mean one does.
  return { z: slope / (error * 1.05), change: from === 0 ? 0 : (to - from) / from };
}
