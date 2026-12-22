// Work Tanya AI filled in, as every kind's card shares it.
/** A line of the card: plain words, or ones that stand back or want a look. */
export type DraftLine = string | { readonly said: string; readonly tone: 'muted' | 'warning' };

/** Where it stands in its conversation, the same for every kind that is saved. */
export interface DraftStanding {
  /** The answer that drafted it, and the id it is saved under; null for one the server did not keep. */
  readonly turnId: string | null;
  /** The store it was filled in for; absent on older drafts. */
  readonly store?: { readonly id: string; readonly name: string } | undefined;
  /** This device belongs to another store, so it is not saved here. */
  readonly elsewhere?: boolean | undefined;
  /** The answers whose drafts this one corrects: one of them already saved is cancelled first. */
  readonly replaces?: readonly string[] | undefined;
  /** A later answer corrected this one: only that one is saved. */
  readonly corrected?: boolean | undefined;
}
