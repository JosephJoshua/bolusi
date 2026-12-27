// Two phones that each gave the same money back both stand (product-scope.md, "Kas, bank and
// reports: what was missing"): more went back than came in, and an owner is told.
import type { DocumentMoney } from '../../src/money/queries.js';
import type { RepairHarness } from './repair-harness.js';

/** Whether Perlu dicek can name a refund of this document as given back twice. */
export async function refundedTwice(
  h: RepairHarness,
  money: DocumentMoney | undefined,
): Promise<boolean> {
  const entryIds = (money?.entries ?? [])
    .filter((entry) => entry.kind === 'refund_paid')
    .map((entry) => entry.id);
  if (entryIds.length < 2) return false;
  return (await h.moneyQuery('paidTwice', { entryIds }, h.ownerId)).rows.length > 0;
}
