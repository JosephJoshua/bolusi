// "Isi dari pesan": the words a buyer writes for an item ("tg a14", "case ip13"), kept in one form
// so "TG  A14" and "tg a14." are the same words, and the learned item each one points to.

/** A buyer's words as they are learned and looked up: lower case, single spaces, no punctuation. */
export function orderWordKey(said: string): string {
  return said
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** A learned match, as the `orderWords` query reads it. */
export interface LearnedWord {
  readonly said: string;
  readonly itemId: string;
  /** Learned from this cart's buyer, not someone else's order. */
  readonly ownBuyer: boolean;
}

/**
 * The item each of a buyer's words points to: this buyer's latest match, else anyone's latest.
 * `rows` come oldest first.
 */
export function learnedItems(
  rows: readonly {
    readonly said: string;
    readonly itemId: string;
    readonly customerId: string | null;
  }[],
  customerId: string | null,
): Map<string, LearnedWord> {
  const found = new Map<string, LearnedWord>();
  for (const row of rows) {
    const ownBuyer = customerId !== null && row.customerId === customerId;
    const was = found.get(row.said);
    // A later match replaces an earlier one, unless that one was this buyer's and this is not.
    if (was !== undefined && was.ownBuyer && !ownBuyer) continue;
    found.set(row.said, { said: row.said, itemId: row.itemId, ownBuyer });
  }
  return found;
}
