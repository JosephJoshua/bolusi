// A supplier return's state machine: which step its stage allows. One table, read by the server's
// rules (returns/rules.ts, claims/operations.ts) and by the screens that offer a step, so a button
// is offered exactly when the stage lets the rule take it.
//
// A return leaves with its parts "at the supplier" and is settled once every part has an outcome
// (replaced, refused, credited or never billed). Voiding a settlement puts its parts back out, so a settled
// return can be out again: the stage is read from the parts, never stored.

/** Where a return stands. */
export type ReturnStage = 'out' | 'settled';

/** The steps a return's stage decides. */
export type ReturnStep = 'settle' | 'track' | 'payShipping' | 'message';

/** The stages each step may be taken from. */
const STEP_FROM: Readonly<Record<ReturnStep, readonly ReturnStage[]>> = {
  /** What came of parts still at the supplier. */
  settle: ['out'],
  /** Courier and resi, while the parts are on their way or at the supplier. */
  track: ['out'],
  /** Shipping is often paid after the supplier answered, so either stage takes it. */
  payShipping: ['out', 'settled'],
  /** The WhatsApp text that asks the supplier about the parts it still holds. */
  message: ['out'],
};

/** A return's stage from how many of its pieces are still at the supplier. */
export function returnStage(state: { readonly open: number }): ReturnStage {
  return state.open > 0 ? 'out' : 'settled';
}

/** Why a return in `stage` cannot take `step`; null when it can. */
export function returnStepRefusal(stage: ReturnStage, step: ReturnStep): 'returnSettled' | null {
  return STEP_FROM[step].includes(stage) ? null : 'returnSettled';
}

/** Whether a return in `stage` can take `step`. */
export function returnAllows(stage: ReturnStage, step: ReturnStep): boolean {
  return returnStepRefusal(stage, step) === null;
}
