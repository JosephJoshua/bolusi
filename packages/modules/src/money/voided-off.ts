// What a document's voided payments count as taken off it, for the limit on giving money back.

/** A payment recorded on a document, as far as its voids are counted. */
export interface PaymentRecorded {
  readonly id: string;
  readonly amount: string | number;
  readonly voidedBy: string | null;
  readonly voidedAt: string | number | null;
  readonly createdAt: string | number;
  readonly relatedEntryId: string | null;
}

/** The change judged with what was voided before. */
export interface VoidsJudged {
  /** The payments being voided now. */
  readonly voiding: readonly {
    readonly id: string;
    readonly amount: number;
    readonly at: number;
  }[];
  /** A payment about to be recorded in place of one (a down payment fix asked, not yet made). */
  readonly paying?: { readonly replaces: string; readonly amount: number; readonly at: number };
  readonly owed: number;
}

/**
 * The money voids took off a document, the void being judged (if any) included. Before the document
 * is charged, a payment voided after one was recorded in its place counts only beyond what that one
 * holds. Once charged, a void made since counts only beyond the live payments recorded after it (a
 * payment taken again, say through the right account), and never less than what the voids leave
 * the customer owing (`owed`, the document's balance after the change), so a payment that settles
 * the bill does not also excuse a void. Voids from before the charge count in full.
 */
export function voidedOff(
  recorded: readonly PaymentRecorded[],
  /** When the document was first charged; null before that. */
  billedAt: number | null,
  { voiding, paying, owed }: VoidsJudged,
): number {
  const payments = [
    ...recorded,
    ...(paying === undefined
      ? []
      : [
          {
            id: '',
            amount: paying.amount,
            voidedBy: null,
            voidedAt: null,
            createdAt: paying.at,
            relatedEntryId: paying.replaces,
          },
        ]),
  ];
  const voided = [
    ...payments
      .filter((row) => row.voidedBy !== null)
      .map((row) => ({ id: row.id, amount: Number(row.amount), at: Number(row.voidedAt) })),
    ...voiding,
  ];
  const total = voided.reduce((sum, { amount }) => sum + amount, 0);
  if (billedAt === null) {
    const credit = voided.reduce((sum, { id, amount }) => {
      const replacement = payments.find((row) => row.relatedEntryId === id);
      return sum + (replacement === undefined ? 0 : Math.min(amount, Number(replacement.amount)));
    }, 0);
    return total - credit;
  }
  // Latest first: each void since the charge takes what the live payments after it still hold.
  const events = [
    ...voided
      .filter(({ at }) => at >= billedAt)
      .map(({ amount, at }) => ({ at, voids: amount, pays: 0 })),
    ...payments
      .filter((row) => row.voidedBy === null)
      .map((row) => ({ at: Number(row.createdAt), voids: 0, pays: Number(row.amount) })),
  ].sort((a, b) => b.at - a.at || b.voids - a.voids);
  let after = 0;
  let credit = 0;
  for (const { voids, pays } of events) {
    after += pays;
    const taken = Math.min(voids, after);
    after -= taken;
    credit += taken;
  }
  return Math.max(total - credit, Math.min(total, Math.max(0, owed)));
}
