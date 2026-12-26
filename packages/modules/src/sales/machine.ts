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

// ── penawaran ────────────────────────────────────────────────────────────────────────────────
//
// A quote waits for the buyer (open), may be said yes to from their link (agreed), and ends sold,
// past its last day (expired) or withdrawn (cancelled). The cancel and agree rules and the screens
// that offer "Batalkan penawaran" read the same table.

/**
 * What became of a quote: still waiting for the buyer, said yes to from their link, made into a
 * sale, past its last day, or withdrawn.
 */
export type QuoteStatus = 'open' | 'agreed' | 'sold' | 'expired' | 'cancelled';

/** A sale made from it counts first: what the buyer took is what matters. */
export function quoteStatus(
  quote: {
    readonly validUntil: number;
    readonly agreedAt: number | null;
    readonly cancelledAt: number | null;
    readonly saleNumber: string | null;
  },
  now: number,
): QuoteStatus {
  if (quote.saleNumber !== null) return 'sold';
  if (quote.cancelledAt !== null) return 'cancelled';
  if (now > quote.validUntil) return 'expired';
  return quote.agreedAt !== null ? 'agreed' : 'open';
}

/** Still waiting for the buyer or agreed to: it may be sold from or withdrawn. */
export function quoteLive(status: QuoteStatus): boolean {
  return status === 'open' || status === 'agreed';
}

/** The steps a quote's status decides. */
export type QuoteStep = 'cancel' | 'agree';

/** Why a quote cannot take `step`; null when it can. */
export function quoteStepRefusal(
  step: QuoteStep,
  quote: { readonly status: QuoteStatus; readonly origin: 'store' | 'link' },
): 'quoteCancelled' | 'quoteClosed' | 'quoteNotAgreeable' | null {
  if (step === 'agree') {
    return quote.status === 'open' && quote.origin === 'store' ? null : 'quoteNotAgreeable';
  }
  // Past its last day it may still hold the buyer's DP, so it is withdrawn like one still waiting.
  if (quoteLive(quote.status) || quote.status === 'expired') return null;
  return quote.status === 'cancelled' ? 'quoteCancelled' : 'quoteClosed';
}

export function quoteAllows(
  step: QuoteStep,
  quote: { readonly status: QuoteStatus; readonly origin: 'store' | 'link' },
): boolean {
  return quoteStepRefusal(step, quote) === null;
}
