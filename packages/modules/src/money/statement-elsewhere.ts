import type { StatementElsewhereReq, StatementElsewhereRes } from '@bolusi/schemas';

type StoreHeard = StatementElsewhereRes['stores'][number];

/** What the server has heard of the money recorded into an account. */
export interface StatementHeard {
  /** The other stores using it. */
  readonly others: readonly StoreHeard[];
  /** This store: its other devices may have recorded money this one has not got yet. */
  readonly here: StoreHeard | null;
}

export type StatementElsewhereOutcome =
  | ({ readonly kind: 'listed' } & StatementHeard)
  /** `denied`: they may not match statements at every store using the account. */
  | { readonly kind: 'offline' | 'denied' | 'unavailable' };

/** What every device recorded into an account and the QRIS paid into it, read live. */
export type StatementElsewhere = (ask: StatementElsewhereReq) => Promise<StatementElsewhereOutcome>;

/** The same read as the server answers it, every store alike. */
export type StatementElsewhereRead = (
  ask: StatementElsewhereReq,
) => Promise<
  | { readonly kind: 'listed'; readonly res: StatementElsewhereRes }
  | Exclude<StatementElsewhereOutcome, { readonly kind: 'listed' }>
>;

/** The server's answer as this store reads it. */
export const heardAt = (
  { stores }: StatementElsewhereRes,
  storeId: string | null,
): StatementHeard => ({
  others: stores.filter(({ id }) => id !== storeId),
  here: stores.find(({ id }) => id === storeId) ?? null,
});
