// A sale's state machine: which step its stage allows. One table, read by the server's rules
// (rules.ts) and by the screens that offer a step (sale-cancel, sale-return, warranty-claim), so a
// button is offered exactly when the stage lets the rule take it.
//
// A sale is recorded unpaid, then settled once its charge and payments stand (Bayar nanti counts as
// paid for what is left on bon), and a settled one may be cancelled. Cancelled is final.

/** Where a sale stands. */
export type SaleStage = 'unpaid' | 'settled' | 'cancelled';

/** The steps a sale's stage decides. */
export type SaleStep = 'settle' | 'cancel' | 'return' | 'claimWarranty';

/** The one stage each step is taken from. */
const STEP_FROM: Readonly<Record<SaleStep, SaleStage>> = {
  settle: 'unpaid',
  cancel: 'settled',
  return: 'settled',
  claimWarranty: 'settled',
};

/** A sale's stage from what its record holds. */
export function saleStage(sale: {
  readonly settled: boolean;
  readonly cancelled: boolean;
}): SaleStage {
  if (sale.cancelled) return 'cancelled';
  return sale.settled ? 'settled' : 'unpaid';
}

/** Why a sale in `stage` cannot take `step`, in the person's words; null when it can. */
export function saleStepRefusal(
  stage: SaleStage,
  step: SaleStep,
): 'alreadySettled' | 'notSettled' | 'alreadyCancelled' | null {
  if (STEP_FROM[step] === stage) return null;
  if (stage === 'cancelled') return 'alreadyCancelled';
  return stage === 'settled' ? 'alreadySettled' : 'notSettled';
}

/** Whether a sale in `stage` can take `step`. */
export function saleAllows(stage: SaleStage, step: SaleStep): boolean {
  return saleStepRefusal(stage, step) === null;
}
