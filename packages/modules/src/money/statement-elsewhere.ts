import type { StatementElsewhereReq, StatementElsewhereRes } from '@bolusi/schemas';

export type StatementElsewhereOutcome =
  | { readonly kind: 'listed'; readonly res: StatementElsewhereRes }
  /** `denied`: they may not tick payments, or read Kas, at every store using the account. */
  | { readonly kind: 'offline' | 'denied' | 'unavailable' };

/** What the other stores recorded into an account they share with this one, read live. */
export type StatementElsewhere = (ask: StatementElsewhereReq) => Promise<StatementElsewhereOutcome>;
