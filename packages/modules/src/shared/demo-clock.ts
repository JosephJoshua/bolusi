/**
 * The one clock of a made-up store. The time a preview shows stands still, so what a person does
 * there is told apart by a tick for each step: every record of every module is later than those
 * before it, and what a screen reads "now" is later than all of them.
 */
export interface DemoClock {
  /** Later than everything recorded so far. */
  readonly now: () => number;
  /** When a step made now happens. */
  readonly tick: () => number;
}

export function demoClock(start: number): DemoClock {
  let last = start;
  return { now: () => (last === start ? start : last + 1), tick: () => (last += 1) };
}
